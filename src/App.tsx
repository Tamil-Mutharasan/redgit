import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

/* ============================================================================
   Types & Constants
   ============================================================================ */

type DetailMode = "minimal" | "medium" | "detailed";
type PresetKey = "none" | "resume" | "interview" | "roast" | "audit";
type RabbitState = "idle" | "happy" | "processing" | "done" | "exhausted";
type DockPhase = "hero" | "jumping-out" | "corner" | "jumping-back";

interface GhRepo {
  name: string;
  full_name: string;
  html_url: string;
  description: string | null;
  homepage: string | null;
  language: string | null;
  default_branch: string;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  size: number;
  fork: boolean;
  archived: boolean;
  topics?: string[];
  license?: { spdx_id?: string | null } | null;
  owner?: { login?: string; html_url?: string } | null;
}

interface GhProfile {
  login: string;
  name: string | null;
  bio: string | null;
  location: string | null;
  blog: string | null;
  company: string | null;
  twitter_username: string | null;
  html_url: string;
  public_repos: number;
  public_gists: number;
  followers: number;
  following: number;
}

interface GitTreeItem {
  path: string;
  type: string;
  size?: number;
}

interface ProcessedRepo {
  meta: GhRepo;
  treeAscii: string | null;
  totalFiles: number;
  totalBytes: number;
  extensions: Record<string, { count: number; bytes: number }>;
  flags: {
    hasTests: boolean;
    hasCi: boolean;
    hasDocker: boolean;
    hasDocs: boolean;
    hasDemo: boolean;
  };
  tools: string[];
  dependencies: Record<string, string[]>;
  skeletons: Record<string, string[]>;
  readme: string | null;
  secretsRedacted: number;
}

interface LogEntry {
  id: number;
  kind: "info" | "ok" | "warn" | "err";
  text: string;
}

interface BundleStats {
  repoCount: number;
  estimatedTokens: number;
  charCount: number;
  secretsRedacted: number;
}

interface QuotaState {
  rem: number;
  lim: number;
  resetMs: number;
}

interface CachedEtagEntry<T> {
  ts: number;
  etag: string | null;
  data: T;
}

const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";
const CONCURRENCY = 5;
const FRESH_TTL_MS = 5 * 60 * 1000;
const PREVIEW_MAX_CHARS = 250_000;
const QUOTA_STORAGE_KEY = "redgit_quota_v1";
const ETAG_PREFIX = "redgit_etag_v1:";

const RESERVED_PATH_SEGMENTS = new Set([
  "api",
  "assets",
  "pkg",
  "wasm",
  "static",
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
  "index.html",
]);

/** Parse GitHub URL-swap deep links like /:user, /:user/:repo, or /:user/:repo/tree/main/... */
function extractDeepLinkTarget(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) return null;

  const decode = (seg: string): string => {
    try {
      return decodeURIComponent(seg).trim();
    } catch {
      return seg.trim();
    }
  };

  const user = decode(segments[0]);
  if (!user || RESERVED_PATH_SEGMENTS.has(user.toLowerCase())) return null;

  if (segments.length === 1) return user;

  const repo = decode(segments[1]).replace(/\.git$/i, "");
  if (!repo) return user;

  return `${user}/${repo}`;
}

const MANIFEST_NAMES = new Set([
  "Cargo.toml",
  "pyproject.toml",
  "requirements.txt",
  "package.json",
  "go.mod",
  "CMakeLists.txt",
  "Makefile",
  "Dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "vercel.json",
  "netlify.toml",
  "pom.xml",
  "build.gradle",
]);

const SOURCE_EXTS = [".rs", ".py", ".ts", ".tsx", ".js", ".jsx", ".go"];
const README_NAMES = ["README.md", "readme.md", "Readme.md", "README.rst", "README.txt"];
const IGNORED_DIRS = [
  ".git/",
  "node_modules/",
  "target/",
  "dist/",
  "build/",
  "__pycache__/",
  ".venv/",
  "venv/",
  ".next/",
  "vendor/",
];
const IGNORED_EXTS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".svg",
  ".mp4",
  ".mov",
  ".zip",
  ".tar",
  ".gz",
  ".pdf",
  ".dll",
  ".exe",
  ".wasm",
  ".lock",
];
const ALLOWED_HTML_TAGS = new Set<string>([]);

/* ============================================================================
   Realistic Demo Profile Data (Staged 2.4s Demo Run)
   ============================================================================ */

const DEMO_PROFILE: GhProfile = {
  login: "Tamil-Mutharasan",
  name: "Tamil Mutharasan D",
  bio: "PEC'28 · Systems, Rust WASM & Autonomous Procurement Tooling",
  location: "India",
  blog: null,
  company: null,
  twitter_username: null,
  html_url: "https://github.com/Tamil-Mutharasan",
  public_repos: 3,
  public_gists: 0,
  followers: 3,
  following: 3,
};

const DEMO_REPOS: GhRepo[] = [
  {
    name: "Kryon",
    full_name: "Tamil-Mutharasan/Kryon",
    html_url: "https://github.com/Tamil-Mutharasan/Kryon",
    description:
      "Autonomous PC hardware & silicon procurement command console with React 19, Robyn, encrypted redb, and zero-dependency native Rust ML inference DLLs.",
    homepage: null,
    language: "TypeScript",
    default_branch: "main",
    stargazers_count: 1,
    forks_count: 0,
    open_issues_count: 0,
    size: 759,
    fork: false,
    archived: false,
    topics: ["react-19", "robyn", "rust-ml", "redb"],
    license: { spdx_id: null },
  },
];

const DEMO_PROCESSED: Record<string, ProcessedRepo> = {
  Kryon: {
    meta: DEMO_REPOS[0],
    totalFiles: 76,
    totalBytes: 776900,
    extensions: {
      ".tsx": { count: 17, bytes: 354918 },
      ".py": { count: 6, bytes: 168140 },
      ".md": { count: 31, bytes: 159334 },
      ".ts": { count: 8, bytes: 72192 },
    },
    flags: { hasTests: true, hasCi: false, hasDocker: false, hasDocs: true, hasDemo: false },
    tools: ["Vite", "Native Rust DLLs"],
    dependencies: {
      "backend/requirements.txt": ["cryptography", "msgspec", "redb", "robyn"],
      "package.json": [
        "framer-motion",
        "lucide-react",
        "react",
        "react-router-dom",
        "tailwindcss",
        "typescript",
        "vite",
      ],
    },
    treeAscii:
      "Kryon/ (758.7 KB total across 76 files)\n" +
      "├── backend/ (136.7 KB)\n" +
      "│   ├── app.py (27.1 KB)\n" +
      "│   ├── engine.py (23.4 KB)\n" +
      "│   ├── models.py (3.9 KB)\n" +
      "│   ├── requirements.txt (158 B)\n" +
      "│   └── storage.py (82.2 KB)\n" +
      "├── src/ (422.2 KB)\n" +
      "│   ├── components/ (154.4 KB)\n" +
      "│   ├── pages/ (146.2 KB)\n" +
      "│   └── App.tsx (3.0 KB)\n" +
      "├── tests/ (16.3 KB)\n" +
      "│   └── e2e_test.py (16.3 KB)\n" +
      "└── package.json (618 B)\n",
    skeletons: {
      "backend/app.py": [
        "def auth_login(request: Request) -> Response:",
        "def get_ledger(request: Request) -> Response:",
        "def engine_simulate(request: Request) -> Response:",
        "async def ws_telemetry(websocket) -> None:",
      ],
      "backend/engine.py": [
        "class KryonInferenceEngine:",
        "def score_features(self, feats: dict[str, Any]) -> dict[str, Any]:",
        "def simulate_sku_disruption(...):",
      ],
    },
    readme:
      "KRYON is a full-stack autonomous command console built for Procurement Operators (L2-OPERATOR) and Supply Chain Directors (L4-COMMAND) with 3 portable -O2 Rust ML DLLs (4.29 MB) and AES-256-GCM encrypted redb persistence.",
    secretsRedacted: 1,
  },
};

/* ============================================================================
   Client-Side Extractor Core (TTL Cache Helpers, Secret Scrubber, Trees)
   ============================================================================ */

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_048_576).toFixed(2)} MB`;
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/** Reliable clipboard copy preferring modern async Clipboard API for full untruncated payloads */
async function copyTextToClipboard(
  text: string,
  fallbackTextarea?: HTMLTextAreaElement | null
): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to synchronous execCommand fallback (e.g., sandboxed iframes / older browsers)
    }
  }

  if (typeof document !== "undefined") {
    let temp: HTMLTextAreaElement | null = null;
    const prevActive = document.activeElement as HTMLElement | null;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    try {
      temp = document.createElement("textarea");
      temp.value = text;
      temp.setAttribute("readonly", "");
      temp.setAttribute("aria-hidden", "true");
      temp.style.position = "fixed";
      temp.style.top = "0";
      temp.style.left = "-9999px";
      temp.style.width = "2em";
      temp.style.height = "2em";
      temp.style.padding = "0";
      temp.style.border = "none";
      temp.style.outline = "none";
      temp.style.boxShadow = "none";
      temp.style.background = "transparent";
      temp.style.fontSize = "16px";
      temp.style.opacity = "0";
      document.body.appendChild(temp);
      temp.focus({ preventScroll: true });
      temp.select();
      temp.setSelectionRange(0, text.length);
      if (document.execCommand("copy")) {
        return true;
      }
    } catch {
      // fall through to manual selection fallback
    } finally {
      if (temp && temp.parentNode) temp.parentNode.removeChild(temp);
      try {
        prevActive?.focus({ preventScroll: true });
      } catch {
        // ignore focus restore errors
      }
      if (window.scrollX !== scrollX || window.scrollY !== scrollY) {
        window.scrollTo(scrollX, scrollY);
      }
    }
  }

  if (fallbackTextarea) {
    try {
      fallbackTextarea.focus({ preventScroll: true });
      fallbackTextarea.select();
      fallbackTextarea.setSelectionRange(0, fallbackTextarea.value.length);
    } catch {
      // ignore selection errors
    }
  }
  return false;
}

function getTreeUrl(owner: string, repo: GhRepo): string {
  const branch = repo.default_branch || "main";
  return `${API}/repos/${owner}/${repo.name}/git/trees/${branch}?recursive=1`;
}

/** O(1) in-memory cache mirror backed by localStorage to avoid repeated JSON.parse on render */
const MEM_CACHE = new Map<string, CachedEtagEntry<unknown>>();

function readCacheEntry<T>(url: string): CachedEtagEntry<T> | null {
  const hit = MEM_CACHE.get(url);
  if (hit) return hit as CachedEtagEntry<T>;
  try {
    const raw = localStorage.getItem(`${ETAG_PREFIX}${url}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedEtagEntry<T>;
    if (parsed && typeof parsed.ts === "number") {
      MEM_CACHE.set(url, parsed);
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCacheEntry<T>(url: string, entry: CachedEtagEntry<T>): void {
  MEM_CACHE.set(url, entry);
  const cacheKey = `${ETAG_PREFIX}${url}`;
  try {
    localStorage.setItem(cacheKey, JSON.stringify(entry));
  } catch {
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(ETAG_PREFIX)) localStorage.removeItem(k);
      }
      localStorage.setItem(cacheKey, JSON.stringify(entry));
    } catch {
      // ignore storage quota errors
    }
  }
}

function isUrlFreshCached(url: string): boolean {
  const cached = readCacheEntry<unknown>(url);
  return Boolean(cached && Date.now() - cached.ts < FRESH_TTL_MS);
}

function getRepoRequestCost(
  owner: string,
  repo: GhRepo,
  mode: DetailMode,
  isDemo: boolean
): { cost: number; label: string } {
  if (isDemo || mode === "minimal" || (repo.size ?? 1) <= 0) {
    return { cost: 0, label: "0 req" };
  }
  if (isUrlFreshCached(getTreeUrl(owner, repo))) {
    return { cost: 0, label: "cached" };
  }
  return { cost: 1, label: "+1 req" };
}

/* Pre-compiled module-level regexes (zero per-call regex compilation overhead) */
const SECRET_PATTERNS: RegExp[] = [
  /ghp_[A-Za-z0-9]{36}/g,
  /github_pat_[A-Za-z0-9_]{22,}/g,
  /sk-[A-Za-z0-9_-]{20,}/g,
  /AIza[0-9A-Za-z\-_]{35}/g,
  /AKIA[0-9A-Z]{16}/g,
  /xox[baprs]-[A-Za-z0-9\-]{10,}/g,
  /(api[_-]?key|secret|access[_-]?token|password)\s*[:=]\s*['"][^'"]{12,}['"]/gi,
];
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const IMG_TAG_RE = /<img\b[^>]*>/gi;
const SHIELD_IMG_RE =
  /!\[[^\]]*\]\(https?:\/\/(?:img\.shields\.io|readme-typing-svg\.demolab\.com)[^)]*\)/g;
const HTML_TAG_RE = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^>]*)?\/?>/g;
const SKEL_RE_RS =
  /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(fn|struct|enum|trait|impl)\s+[A-Za-z0-9_<>: ]+/;
const SKEL_RE_PY = /^\s*(?:async\s+)?(def|class)\s+[A-Za-z0-9_]+\s*[(:]/;
const SKEL_RE_JS =
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s+[A-Za-z0-9_$]+|class\s+[A-Za-z0-9_$]+|(?:const|let)\s+[A-Za-z0-9_$]+\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)/;
const SKEL_RE_GO = /^\s*(?:func\s+|type\s+[A-Za-z0-9_]+\s+(?:struct|interface))/;
const REQ_NAME_RE = /^([A-Za-z0-9_.-]+)/;
const CARGO_DEP_RE = /^([A-Za-z0-9_-]+)\s*=/;

function redactSecrets(text: string): { clean: string; count: number } {
  let clean = text;
  let count = 0;
  for (const re of SECRET_PATTERNS) {
    re.lastIndex = 0;
    clean = clean.replace(re, () => {
      count++;
      return "[REDACTED_SECRET]";
    });
  }
  return { clean, count };
}

function cleanReadmeAllowlist(raw: string): string {
  const noComments = raw
    .replace(HTML_COMMENT_RE, "")
    .replace(IMG_TAG_RE, "")
    .replace(SHIELD_IMG_RE, "");

  const lines = noComments.split("\n");
  let inFence = false;
  const processed = lines.map((line) => {
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;
    return line.replace(HTML_TAG_RE, (full, tag: string) =>
      ALLOWED_HTML_TAGS.has(tag.toLowerCase()) ? full : ""
    );
  });

  return processed
    .join("\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractSkeletonLines(path: string, content: string, maxLines: number): string[] {
  const lower = path.toLowerCase();
  let re: RegExp | null = null;
  if (lower.endsWith(".rs")) {
    re = SKEL_RE_RS;
  } else if (lower.endsWith(".py")) {
    re = SKEL_RE_PY;
  } else if (
    lower.endsWith(".js") ||
    lower.endsWith(".jsx") ||
    lower.endsWith(".ts") ||
    lower.endsWith(".tsx")
  ) {
    re = SKEL_RE_JS;
  } else if (lower.endsWith(".go")) {
    re = SKEL_RE_GO;
  }
  if (!re) return [];
  const out: string[] = [];
  for (const line of content.split("\n")) {
    if (re.test(line)) {
      const t = line.trim();
      out.push(t.length > 130 ? `${t.slice(0, 130)}...` : t);
      if (out.length >= maxLines) break;
    }
  }
  return out;
}

function parseManifestDeps(manifests: Record<string, string>): {
  tools: string[];
  dependencies: Record<string, string[]>;
} {
  const tools = new Set<string>();
  const dependencies: Record<string, string[]> = {};

  for (const [path, content] of Object.entries(manifests)) {
    const lower = path.toLowerCase();
    const fname = lower.split("/").pop() || lower;
    if (lower.startsWith(".github/workflows/")) {
      tools.add("GitHub Actions");
      continue;
    }
    if (fname === "dockerfile") {
      tools.add("Docker");
      continue;
    }
    if (fname === "vercel.json") {
      tools.add("Vercel");
      continue;
    }
    if (fname === "package.json") {
      try {
        const parsed = JSON.parse(content) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        const keys = new Set([
          ...Object.keys(parsed.dependencies || {}),
          ...Object.keys(parsed.devDependencies || {}),
        ]);
        if (keys.size > 0) dependencies[path] = Array.from(keys).sort().slice(0, 32);
      } catch {
        // ignore invalid JSON
      }
    } else if (fname === "requirements.txt") {
      const deps = new Set<string>();
      for (const line of content.split("\n")) {
        const t = line.trim();
        if (!t || t.startsWith("#") || t.startsWith("-")) continue;
        const m = t.match(REQ_NAME_RE);
        if (m) deps.add(m[1]);
      }
      if (deps.size > 0) dependencies[path] = Array.from(deps).sort().slice(0, 32);
    } else if (fname === "cargo.toml") {
      tools.add("Cargo");
      const deps = new Set<string>();
      let inDeps = false;
      for (const line of content.split("\n")) {
        const t = line.trim();
        if (t.startsWith("[")) {
          inDeps = t.endsWith("dependencies]") || t.includes("dependencies.");
          continue;
        }
        if (inDeps && t && !t.startsWith("#")) {
          const m = t.match(CARGO_DEP_RE);
          if (m) deps.add(m[1]);
        }
      }
      if (deps.size > 0) dependencies[path] = Array.from(deps).sort().slice(0, 32);
    }
  }
  return { tools: Array.from(tools).sort(), dependencies };
}

function buildPresetHeader(preset: PresetKey): string {
  switch (preset) {
    case "resume":
      return "Using ONLY the verified GitHub data below, write concise, ATS-friendly resume bullet points for my strongest projects. Highlight real tech stacks, architecture, and concrete engineering work without inventing metrics.";
    case "interview":
      return "Based on the actual repositories, dependencies, and code skeletons below, ask me 10 challenging technical interview questions focused on architecture, trade-offs, performance, and design decisions.";
    case "roast":
      return "Give me a brutally honest, constructive engineering critique of this GitHub profile. Call out missing tests/CI/docs, weak repos, bloated assets, and what would make it stand out to senior engineers.";
    case "audit":
      return "Act as a senior technical recruiter and staff engineer. Produce a structured audit of this GitHub profile covering core strengths, verified tech stack depth, standout projects, maturity signals, and red flags.";
    default:
      return "";
  }
}

function buildMarkdownBundle(
  profile: GhProfile,
  repos: ProcessedRepo[],
  preset: PresetKey
): { markdown: string; stats: BundleStats } {
  const lines: string[] = [];
  const header = buildPresetHeader(preset);
  if (header) lines.push(header, "", "---", "");

  const displayName = profile.name || profile.login;
  lines.push(`# GitHub Profile: ${displayName} (@${profile.login})`);
  lines.push(`- **Profile:** ${profile.html_url}`);
  if (profile.bio) lines.push(`- **Bio:** ${profile.bio}`);
  lines.push(
    `- **Followers:** ${profile.followers} | **Following:** ${profile.following} | **Public Repos Included:** ${repos.length} / ${profile.public_repos}`
  );

  const stackCounts = new Map<string, number>();
  let totalRedacted = 0;
  for (const r of repos) {
    totalRedacted += r.secretsRedacted;
    for (const t of r.tools) stackCounts.set(t, (stackCounts.get(t) || 0) + 1);
    for (const deps of Object.values(r.dependencies)) {
      for (const d of deps) stackCounts.set(d, (stackCounts.get(d) || 0) + 1);
    }
  }
  if (stackCounts.size > 0) {
    const sorted = Array.from(stackCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 20)
      .map(([k, v]) => (v > 1 ? `${k} (${v} repos)` : k));
    lines.push(`- **Cross-Repo Modules & Tools:** ${sorted.join(", ")}`);
  }

  lines.push("", "---", "", "## Repository Index");
  repos.forEach((r, i) => {
    lines.push(
      `${i + 1}. **${r.meta.name}** — ${r.meta.language || "Unknown"} | ★ ${r.meta.stargazers_count} | ${formatBytes(r.totalBytes || r.meta.size * 1024)} | ${r.meta.description || "No description"}`
    );
  });

  repos.forEach((r, i) => {
    lines.push("", "---", "", `## ${i + 1}. ${r.meta.name}`);
    lines.push(`- **URL:** ${r.meta.html_url}`);
    lines.push(
      `- **Meta:** Lang: \`${r.meta.language || "Unknown"}\` | Branch: \`${r.meta.default_branch}\` | License: \`${r.meta.license?.spdx_id || "None"}\` | ★ ${r.meta.stargazers_count} | Forks: ${r.meta.forks_count}`
    );
    if (r.meta.description) lines.push(`- **Description:** ${r.meta.description}`);
    if (r.treeAscii) {
      const m = (b: boolean) => (b ? "yes" : "no");
      lines.push(
        `- **Signals:** Tests: ${m(r.flags.hasTests)} | CI: ${m(r.flags.hasCi)} | Docker: ${m(r.flags.hasDocker)} | Docs: ${m(r.flags.hasDocs)} | Demo: ${m(r.flags.hasDemo)}`
      );
      const extList = Object.entries(r.extensions)
        .sort((a, b) => b[1].bytes - a[1].bytes)
        .slice(0, 6)
        .map(([ext, v]) => `\`${ext}\`: ${v.count} (${formatBytes(v.bytes)})`);
      if (extList.length > 0) lines.push(`- **Extensions:** ${extList.join(", ")}`);
      lines.push("", "### File Structure", "```text", r.treeAscii.trimEnd(), "```");
    }
    if (r.tools.length > 0 || Object.keys(r.dependencies).length > 0) {
      lines.push("", "### Detected Stack & Modules");
      if (r.tools.length > 0) lines.push(`- **Tools / Infra:** ${r.tools.join(", ")}`);
      for (const [src, deps] of Object.entries(r.dependencies)) {
        lines.push(`- **From \`${src}\`:** ${deps.map((d) => `\`${d}\``).join(", ")}`);
      }
    }
    const skelEntries = Object.entries(r.skeletons);
    if (skelEntries.length > 0) {
      lines.push("", "### Code Skeleton (Signatures)");
      for (const [file, sigs] of skelEntries) {
        lines.push(`#### \`${file}\``, "```", sigs.join("\n"), "```");
      }
    }
    if (r.readme) {
      lines.push("", "### README", r.readme);
    }
  });

  const markdown = lines.join("\n");
  const charCount = markdown.length;
  return {
    markdown,
    stats: {
      repoCount: repos.length,
      estimatedTokens: Math.ceil(charCount / 4),
      charCount,
      secretsRedacted: totalRedacted,
    },
  };
}

/* ============================================================================
   RoyalAudioEngine — 100% Pure Web Audio API Studio Synthesizer (0 KB Assets)
   - Singing hum/melody loop during extraction + TA-DA! fanfare + Rage growl
   - Springy jump SFX + tactile UI clicks
   - Full timer cleanup & node disconnection onended (zero memory leaks)
   ============================================================================ */

class RoyalAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGainNode: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private singTimer: number | null = null;
  private singStep = 0;
  private lastPetAudioMs = 0;
  private stopActiveRage: (() => void) | null = null;
  public muted = false;

  private getOutputNode(ctx: AudioContext): AudioNode {
    if (!this.masterGainNode || !this.limiterNode) {
      const gain = ctx.createGain();
      gain.gain.value = 3.2;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.12;
      gain.connect(limiter);
      limiter.connect(ctx.destination);
      this.masterGainNode = gain;
      this.limiterNode = limiter;
    }
    return this.masterGainNode;
  }

  public unlock(): void {
    this.ensureContext();
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === "undefined") return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 0.25);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.95 * b2 + w * 0.048;
      data[i] = (b0 + b1 + b2 + w * 0.015) * 0.5;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  public suspend(): void {
    this.stopSinging();
    this.stopActiveRage?.();
    if (this.ctx && this.ctx.state === "running") {
      this.ctx.suspend().catch(() => {});
    }
  }

  public dispose(): void {
    this.stopSinging();
    this.stopActiveRage?.();
    if (this.masterGainNode) {
      this.masterGainNode.disconnect();
      this.masterGainNode = null;
    }
    if (this.limiterNode) {
      this.limiterNode.disconnect();
      this.limiterNode = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.noiseBuffer = null;
    }
  }

  /** Playful melodic singing vocal/marimba loop while rabbit holds mic */
  public startSinging(): void {
    this.stopSinging();
    if (this.muted || typeof window === "undefined") return;
    const melody = [
      392.0, 440.0, 493.88, 587.33,
      523.25, 493.88, 440.0, 392.0,
      440.0, 493.88, 587.33, 659.25,
      587.33, 523.25, 493.88, 440.0,
    ];
    this.singStep = 0;

    const singNote = () => {
      if (this.muted || (typeof document !== "undefined" && document.hidden)) {
        this.stopSinging();
        return;
      }
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const freq = melody[this.singStep % melody.length];
      this.singStep++;

      // Warm formant-like singing voice (triangle + gentle bandpass + vibrato)
      const osc = ctx.createOscillator();
      const vib = ctx.createOscillator();
      const vibGain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.015, now + 0.05);
      osc.frequency.exponentialRampToValueAtTime(freq, now + 0.16);

      vib.type = "sine";
      vib.frequency.setValueAtTime(5.6, now);
      vibGain.gain.setValueAtTime(3.2, now);
      vib.connect(vibGain);
      vibGain.connect(osc.frequency);

      filter.type = "bandpass";
      filter.frequency.setValueAtTime(freq * 2.1, now);
      filter.Q.setValueAtTime(1.8, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.044, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.getOutputNode(ctx));

      osc.start(now);
      vib.start(now);
      osc.stop(now + 0.23);
      vib.stop(now + 0.23);
      osc.onended = () => {
        osc.disconnect();
        vib.disconnect();
        vibGain.disconnect();
        filter.disconnect();
        gain.disconnect();
      };
    };

    singNote();
    this.singTimer = window.setInterval(singNote, 240);
  }

  public stopSinging(): void {
    if (this.singTimer !== null) {
      window.clearInterval(this.singTimer);
      this.singTimer = null;
    }
  }

  /** Crisp tactile mechanical switch detent + warm low-end thock */
  public playButtonClick(pitch = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const top = ctx.createOscillator();
    const topGain = ctx.createGain();
    top.type = "triangle";
    top.frequency.setValueAtTime(640 * pitch, now);
    top.frequency.exponentialRampToValueAtTime(170 * pitch, now + 0.028);
    topGain.gain.setValueAtTime(0.0001, now);
    topGain.gain.linearRampToValueAtTime(0.052, now + 0.002);
    topGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
    top.connect(topGain);
    topGain.connect(this.getOutputNode(ctx));
    top.start(now);
    top.stop(now + 0.035);
    top.onended = () => {
      top.disconnect();
      topGain.disconnect();
    };

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(145 * pitch, now);
    sub.frequency.exponentialRampToValueAtTime(58, now + 0.055);
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.06, now + 0.004);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    sub.connect(subGain);
    subGain.connect(this.getOutputNode(ctx));
    sub.start(now);
    sub.stop(now + 0.064);
    sub.onended = () => {
      sub.disconnect();
      subGain.disconnect();
    };
  }

  /** Ultra-soft velvet brush tick on hover */
  public playHover(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(500, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.024);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.015, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.026);
    osc.connect(gain);
    gain.connect(this.getOutputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.03);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  /** Pitched resonant click for Minimal / Medium / Detailed */
  public playModeTick(mode: DetailMode): void {
    const pitch = mode === "minimal" ? 0.82 : mode === "medium" ? 1.05 : 1.32;
    this.playButtonClick(pitch);
  }

  /** Clean subtle pop/snap for checkboxes and repo tiles */
  public playToggle(isOn: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(isOn ? 310 : 480, now);
    osc.frequency.exponentialRampToValueAtTime(isOn ? 580 : 260, now + 0.044);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.04, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);
    osc.connect(gain);
    gain.connect(this.getOutputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.052);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  /** Faint damped mechanical keystroke click */
  public playKeyTick(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const j = 0.92 + Math.random() * 0.16;
    osc.type = "triangle";
    osc.frequency.setValueAtTime(340 * j, now);
    osc.frequency.exponentialRampToValueAtTime(115 * j, now + 0.018);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.02, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);
    osc.connect(gain);
    gain.connect(this.getOutputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.026);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  /** Sleek rising crimson radar sweep on Scan / Demo start */
  public playScanStart(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(98, now);
    sub.frequency.exponentialRampToValueAtTime(58, now + 0.24);
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.068, now + 0.018);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    sub.connect(subGain);
    subGain.connect(this.getOutputNode(ctx));
    sub.start(now);
    sub.stop(now + 0.28);
    sub.onended = () => {
      sub.disconnect();
      subGain.disconnect();
    };

    const sweep = ctx.createOscillator();
    const sweepGain = ctx.createGain();
    sweep.type = "sine";
    sweep.frequency.setValueAtTime(240, now + 0.02);
    sweep.frequency.exponentialRampToValueAtTime(620, now + 0.24);
    sweepGain.gain.setValueAtTime(0.0001, now + 0.02);
    sweepGain.gain.linearRampToValueAtTime(0.028, now + 0.07);
    sweepGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    sweep.connect(sweepGain);
    sweepGain.connect(this.getOutputNode(ctx));
    sweep.start(now + 0.02);
    sweep.stop(now + 0.28);
    sweep.onended = () => {
      sweep.disconnect();
      sweepGain.disconnect();
    };
  }

  /** Ascending pentatonic glass-marimba chime + subtle telemetry pulse */
  public playRepoStep(step: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const scale = [392.0, 440.0, 493.88, 587.33, 659.25, 783.99];
    const freq = scale[step % scale.length];
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.036, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    osc.connect(gain);
    gain.connect(this.getOutputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.2);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  /** Punchy "TA-DA!" brass/chime flourish synced with victory pop */
  public playTaDa(): void {
    this.stopSinging();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // "TA-" short upbeat pickup (G4)
    const ta = ctx.createOscillator();
    const taGain = ctx.createGain();
    ta.type = "triangle";
    ta.frequency.setValueAtTime(392.0, now);
    taGain.gain.setValueAtTime(0.0001, now);
    taGain.gain.linearRampToValueAtTime(0.055, now + 0.012);
    taGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    ta.connect(taGain);
    taGain.connect(this.getOutputNode(ctx));
    ta.start(now);
    ta.stop(now + 0.13);
    ta.onended = () => {
      ta.disconnect();
      taGain.disconnect();
    };

    // "-DA!" rich major-9th brassy shimmer chord
    const daTime = now + 0.135;
    const chord = [523.25, 659.25, 783.99, 987.77, 1174.66];
    chord.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = daTime + idx * 0.022;
      osc.type = idx < 2 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(idx === 0 ? 0.048 : 0.032, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.56);
      osc.connect(gain);
      gain.connect(this.getOutputNode(ctx));
      osc.start(t);
      osc.stop(t + 0.58);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
    });
  }

  /** Springy bunny boing/whoosh when jumping out to corner or hopping back */
  public playJump(up = true): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(up ? 190 : 380, now);
    osc.frequency.exponentialRampToValueAtTime(up ? 460 : 210, now + 0.16);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.048, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    osc.connect(gain);
    gain.connect(this.getOutputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.2);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  /** Deep demonic sub-bass growl, dissonant horror tritone & smooth eerie fade tail for 0/60 Rage */
  public playRage(): void {
    this.stopSinging();
    this.stopActiveRage?.();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Sub-bass horror rumble + detuned sawtooth snarl with LFO grit & smooth decay tail
    const sub = ctx.createOscillator();
    const growlA = ctx.createOscillator();
    const growlB = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const masterGain = ctx.createGain();

    sub.type = "sine";
    sub.frequency.setValueAtTime(64, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 1.05);

    growlA.type = "sawtooth";
    growlA.frequency.setValueAtTime(84, now);
    growlA.frequency.linearRampToValueAtTime(48, now + 1.0);

    // Dissonant tritone clash for unsettling horror edge
    growlB.type = "sawtooth";
    growlB.frequency.setValueAtTime(118.8, now);
    growlB.frequency.linearRampToValueAtTime(68.0, now + 1.0);

    lfo.type = "square";
    lfo.frequency.setValueAtTime(24, now);
    lfoGain.gain.setValueAtTime(16, now);
    lfo.connect(lfoGain);
    lfoGain.connect(growlA.frequency);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(820, now);
    filter.frequency.exponentialRampToValueAtTime(110, now + 1.05);
    filter.Q.setValueAtTime(6.0, now);

    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.linearRampToValueAtTime(0.095, now + 0.03);
    masterGain.gain.setValueAtTime(0.082, now + 0.42);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.08);

    sub.connect(masterGain);
    growlA.connect(filter);
    growlB.connect(filter);
    filter.connect(masterGain);
    masterGain.connect(this.getOutputNode(ctx));

    sub.start(now);
    growlA.start(now);
    growlB.start(now);
    lfo.start(now);
    sub.stop(now + 1.12);
    growlA.stop(now + 1.12);
    growlB.stop(now + 1.12);
    lfo.stop(now + 1.12);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      try {
        sub.stop();
        growlA.stop();
        growlB.stop();
        lfo.stop();
      } catch {
        // already stopped
      }
      sub.disconnect();
      growlA.disconnect();
      growlB.disconnect();
      lfo.disconnect();
      lfoGain.disconnect();
      filter.disconnect();
      masterGain.disconnect();
      if (this.stopActiveRage === cleanup) this.stopActiveRage = null;
    };
    this.stopActiveRage = cleanup;
    sub.onended = cleanup;

    // 2. Sharp metallic horror sting + heavy heartbeat slams
    const sting = ctx.createOscillator();
    const stingGain = ctx.createGain();
    sting.type = "sawtooth";
    sting.frequency.setValueAtTime(622.25, now);
    sting.frequency.exponentialRampToValueAtTime(554.37, now + 0.34);
    stingGain.gain.setValueAtTime(0.0001, now);
    stingGain.gain.linearRampToValueAtTime(0.03, now + 0.012);
    stingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    sting.connect(stingGain);
    stingGain.connect(this.getOutputNode(ctx));
    sting.start(now);
    sting.stop(now + 0.4);
    sting.onended = () => {
      sting.disconnect();
      stingGain.disconnect();
    };

    [0, 0.14, 0.32].forEach((offset, idx) => {
      const thud = ctx.createOscillator();
      const tGain = ctx.createGain();
      thud.type = "sine";
      thud.frequency.setValueAtTime(160 - idx * 18, now + offset);
      thud.frequency.exponentialRampToValueAtTime(36, now + offset + 0.14);
      tGain.gain.setValueAtTime(0.0001, now + offset);
      tGain.gain.linearRampToValueAtTime(0.09, now + offset + 0.008);
      tGain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.16);
      thud.connect(tGain);
      tGain.connect(this.getOutputNode(ctx));
      thud.start(now + offset);
      thud.stop(now + offset + 0.18);
      thud.onended = () => {
        thud.disconnect();
        tGain.disconnect();
      };
    });
  }

  /** Whisper-soft filtered noise fur rustle on rabbit hover */
  public playFurBrush(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1400, now);
    filter.Q.setValueAtTime(1.5, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.036, now + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.getOutputNode(ctx));
    src.start(now);
    src.stop(now + 0.18);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }

  /** Warm organic purr-chirp + delicate sparkling harmonic on rabbit click */
  public playHareHappy(combo = 0): void {
    const perfNow = performance.now();
    if (perfNow - this.lastPetAudioMs < 80) return;
    this.lastPetAudioMs = perfNow;

    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    [0, 0.068].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(148 + i * 26, now + offset);
      osc.frequency.exponentialRampToValueAtTime(92, now + offset + 0.055);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.05, now + offset + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.062);
      osc.connect(gain);
      gain.connect(this.getOutputNode(ctx));
      osc.start(now + offset);
      osc.stop(now + offset + 0.066);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
    });

    const scale = [392.0, 440.0, 493.88, 587.33, 659.25, 783.99];
    const base = scale[combo % scale.length];
    [base, base * 1.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = now + 0.03 + i * 0.05;
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.034 - i * 0.01, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      osc.connect(gain);
      gain.connect(this.getOutputNode(ctx));
      osc.start(t);
      osc.stop(t + 0.3);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
    });
  }

  /** Satisfying crisp double-chime for Copy / Download */
  public playConfirm(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [587.33, 880.0].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = now + i * 0.055;
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.038, t + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      osc.connect(gain);
      gain.connect(this.getOutputNode(ctx));
      osc.start(t);
      osc.stop(t + 0.17);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
    });
  }

  /** Soft muted low double-thud on error */
  public playError(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [0, 0.09].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(128, now + offset);
      osc.frequency.exponentialRampToValueAtTime(52, now + offset + 0.09);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.072, now + offset + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.1);
      osc.connect(gain);
      gain.connect(this.getOutputNode(ctx));
      osc.start(now + offset);
      osc.stop(now + offset + 0.11);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
    });
  }
}

/* ============================================================================
   HYPER-REALISTIC PROCEDURAL WILD AGOUTI EUROPEAN RABBIT ENGINE
   - 30,000+ curved directional agouti hairs baked ONCE onto 4 offscreen layers
   - Tightly framed 680x680 canvas so the rabbit fills ~96% of the stage height
     while preserving full whisker, ear & mic headroom with zero clipping
   - Live screen-space bottom alpha feather so lower fur melts seamlessly into dark
   - Frame-rate-independent damped blend weights + spring pet bounce (ZERO cuts)
   ============================================================================ */

const BAKE_W = 680;
const BAKE_H = 680;
const STAGE_W = 680;
const STAGE_H = 680;
const RABBIT_SHIFT_X = 52;
const RABBIT_SHIFT_Y = 18;

/* Hoisted static geometry/particle tables (zero per-frame heap allocations in 60fps loop) */
const LEFT_WHISKERS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [148, 358, -104, -24, 1.0],
  [150, 362, -120, -10, 1.1],
  [152, 366, -125, 4, 1.1],
  [154, 370, -114, 18, 1.0],
  [156, 374, -100, 30, 0.9],
  [160, 378, -86, 40, 0.8],
  [164, 364, -96, -16, 0.8],
  [166, 372, -92, 14, 0.78],
  [170, 378, -78, 34, 0.65],
];

const RIGHT_WHISKERS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [194, 368, 86, 26, 1.0],
  [198, 372, 98, 38, 1.05],
  [190, 374, 78, 46, 0.9],
  [186, 376, 64, 54, 0.85],
  [202, 366, 94, 14, 0.9],
  [204, 374, 84, 48, 0.8],
  [180, 378, 52, 58, 0.65],
];

const BROW_WHISKERS: ReadonlyArray<readonly [number, number, number, number]> = [
  [246, 268, -42, -22],
  [252, 266, -34, -28],
  [258, 268, -26, -30],
];

const SING_NOTES = ["♪", "♫", "♬", "♪"] as const;
const SING_COLORS = ["#FDE68A", "#F6EFE4", "#FCA5A5", "#F5C86E"] as const;
const PET_CHARS = ["◆", "♥", "◈", "●"] as const;
const PET_COLORS = ["#FDE68A", "#FCA5A5", "#F6EFE4", "#F5C86E"] as const;

function createPrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface PetSparkle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  char: string;
  color: string;
  size: number;
}

interface BakedRabbitLayers {
  backEar: HTMLCanvasElement;
  body: HTMLCanvasElement;
  head: HTMLCanvasElement;
  frontEar: HTMLCanvasElement;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawCurvedStrand(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  len: number,
  curve: number
): void {
  const ex = x + Math.cos(angle) * len;
  const ey = y + Math.sin(angle) * len;
  const mx = (x + ex) * 0.5 - Math.sin(angle) * curve;
  const my = (y + ey) * 0.5 + Math.cos(angle) * curve;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(mx, my, ex, ey);
  ctx.stroke();
}

/** Sample a cubic bezier point + outward unit normal for unclipped fur fringe */
function sampleCubic(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  t: number
): { x: number; y: number; tx: number; ty: number } {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const x = mt2 * mt * p0[0] + 3 * mt2 * t * p1[0] + 3 * mt * t2 * p2[0] + t2 * t * p3[0];
  const y = mt2 * mt * p0[1] + 3 * mt2 * t * p1[1] + 3 * mt * t2 * p2[1] + t2 * t * p3[1];
  const dx =
    3 * mt2 * (p1[0] - p0[0]) + 6 * mt * t * (p2[0] - p1[0]) + 3 * t2 * (p3[0] - p2[0]);
  const dy =
    3 * mt2 * (p1[1] - p0[1]) + 6 * mt * t * (p2[1] - p1[1]) + 3 * t2 * (p3[1] - p2[1]);
  const mag = Math.hypot(dx, dy) || 1;
  return { x, y, tx: dx / mag, ty: dy / mag };
}

function paintEdgeFringe(
  ctx: CanvasRenderingContext2D,
  segments: Array<[[number, number], [number, number], [number, number], [number, number]]>,
  count: number,
  rand: () => number,
  normalSign: number,
  colorFn: (x: number, y: number, r: number) => string,
  lenMin: number,
  lenMax: number
): void {
  ctx.lineCap = "round";
  for (let i = 0; i < count; i++) {
    const seg = segments[Math.floor(rand() * segments.length)];
    const t = rand();
    const pt = sampleCubic(seg[0], seg[1], seg[2], seg[3], t);
    const nx = -pt.ty * normalSign;
    const ny = pt.tx * normalSign;
    const outAng = Math.atan2(ny, nx);
    const tangAng = Math.atan2(pt.ty, pt.tx);
    const ang = outAng * 0.52 + tangAng * 0.48 + (rand() - 0.5) * 0.45;
    const inset = -2.5 + rand() * 3.5;
    const sx = pt.x - nx * inset;
    const sy = pt.y - ny * inset;
    const len = lenMin + rand() * (lenMax - lenMin);
    ctx.strokeStyle = colorFn(sx, sy, rand());
    ctx.lineWidth = 0.55 + rand() * 0.95;
    drawCurvedStrand(ctx, sx, sy, ang, len, (rand() - 0.5) * 3.0);
  }
}

/** Draw handheld vintage/studio condenser microphone gripped by rabbit paw */
function drawStudioMicAndPaw(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  glow: number
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  // Subtle crimson-gold glow behind grille while singing
  const aura = ctx.createRadialGradient(0, -34, 4, 0, -34, 46);
  aura.addColorStop(0, `rgba(255, 210, 140, ${(0.24 * glow).toFixed(3)})`);
  aura.addColorStop(0.6, `rgba(239, 68, 68, ${(0.12 * glow).toFixed(3)})`);
  aura.addColorStop(1, "rgba(239, 68, 68, 0)");
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(0, -34, 46, 0, Math.PI * 2);
  ctx.fill();

  // Matte obsidian tapered mic handle
  const bodyGrad = ctx.createLinearGradient(-10, 0, 10, 0);
  bodyGrad.addColorStop(0, "#171416");
  bodyGrad.addColorStop(0.42, "#352F33");
  bodyGrad.addColorStop(1, "#0B0809");
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(-9, -10);
  ctx.lineTo(9, -10);
  ctx.lineTo(6.5, 62);
  ctx.lineTo(-6.5, 62);
  ctx.closePath();
  ctx.fill();

  // Signature redgit crimson collar band
  ctx.fillStyle = "#EF4444";
  ctx.fillRect(-9.2, -13, 18.4, 5.5);

  // Brushed metallic capsule grille sphere
  const headGrad = ctx.createRadialGradient(-6, -40, 3, 0, -33, 24);
  headGrad.addColorStop(0, "#F3F4F6");
  headGrad.addColorStop(0.45, "#9CA3AF");
  headGrad.addColorStop(0.85, "#4B5563");
  headGrad.addColorStop(1, "#1F2937");
  ctx.fillStyle = headGrad;
  ctx.beginPath();
  ctx.arc(0, -33, 21.5, 0, Math.PI * 2);
  ctx.fill();

  // Mesh crosshatch lines clipped to grille
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, -33, 21, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = "rgba(17, 24, 39, 0.34)";
  ctx.lineWidth = 1.1;
  for (let i = -24; i <= 24; i += 6) {
    ctx.beginPath();
    ctx.moveTo(i, -56);
    ctx.lineTo(i + 14, -10);
    ctx.moveTo(i + 14, -56);
    ctx.lineTo(i, -10);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(-22, -33);
  ctx.lineTo(22, -33);
  ctx.stroke();
  ctx.restore();

  // Soft furry agouti rabbit paw wrapping around mic handle
  const pawGrad = ctx.createRadialGradient(4, 24, 3, 2, 26, 20);
  pawGrad.addColorStop(0, "#D8C5AF");
  pawGrad.addColorStop(0.65, "#9C846E");
  pawGrad.addColorStop(1, "#5C493A");
  ctx.fillStyle = pawGrad;
  ctx.beginPath();
  ctx.ellipse(2, 26, 17, 13.5, 0.12, 0, Math.PI * 2);
  ctx.fill();

  // Delicate toe separation creases
  ctx.strokeStyle = "rgba(48, 34, 26, 0.58)";
  ctx.lineWidth = 1.3;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-12, 22);
  ctx.quadraticCurveTo(-4, 21, 3, 23);
  ctx.moveTo(-13, 27);
  ctx.quadraticCurveTo(-4, 27, 4, 28);
  ctx.moveTo(-11, 32);
  ctx.quadraticCurveTo(-4, 32, 2, 33);
  ctx.stroke();

  ctx.restore();
}

function bakeWildAgoutiRabbit(): BakedRabbitLayers {
  const makeLayer = () => {
    const c = document.createElement("canvas");
    c.width = BAKE_W;
    c.height = BAKE_H;
    return c;
  };
  const rand = createPrng(202612271);

  /* ==========================================================================
     1. BACK EAR (Left upright V-angled wild rabbit ear — charcoal tip, fuzzy rim)
     ========================================================================== */
  const backEar = makeLayer();
  {
    const ctx = backEar.getContext("2d")!;
    ctx.save();
    ctx.translate(RABBIT_SHIFT_X, RABBIT_SHIFT_Y);
    const segs: Array<[[number, number], [number, number], [number, number], [number, number]]> = [
      [[294, 244], [274, 178], [244, 108], [228, 64]],
      [[228, 64], [220, 40], [242, 30], [262, 48]],
      [[262, 48], [292, 86], [318, 152], [334, 232]],
      [[334, 232], [322, 246], [306, 250], [294, 244]],
    ];
    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(294, 244);
      for (const s of segs) ctx.bezierCurveTo(s[1][0], s[1][1], s[2][0], s[2][1], s[3][0], s[3][1]);
      ctx.closePath();
    };

    const base = ctx.createLinearGradient(232, 40, 326, 244);
    base.addColorStop(0, "#241D1A");
    base.addColorStop(0.18, "#6E5D4E");
    base.addColorStop(0.62, "#877461");
    base.addColorStop(1, "#5C4B3D");
    trace();
    ctx.fillStyle = base;
    ctx.fill();

    ctx.save();
    trace();
    ctx.clip();

    const rim = ctx.createLinearGradient(224, 140, 278, 130);
    rim.addColorStop(0, "rgba(235, 224, 206, 0.78)");
    rim.addColorStop(0.45, "rgba(196, 178, 154, 0.3)");
    rim.addColorStop(1, "rgba(196, 178, 154, 0)");
    ctx.fillStyle = rim;
    ctx.fillRect(210, 28, 135, 230);

    const tip = ctx.createRadialGradient(240, 44, 4, 244, 54, 48);
    tip.addColorStop(0, "rgba(22, 16, 14, 0.94)");
    tip.addColorStop(0.6, "rgba(42, 32, 27, 0.55)");
    tip.addColorStop(1, "rgba(42, 32, 27, 0)");
    ctx.fillStyle = tip;
    ctx.fillRect(205, 20, 95, 95);

    ctx.lineCap = "round";
    for (let i = 0; i < 2200; i++) {
      const t = rand();
      const ex = 224 + (1 - t) * 76 + (rand() - 0.5) * 44;
      const ey = 38 + t * 206 + (rand() - 0.5) * 24;
      const ang = -1.92 + (rand() - 0.5) * 0.28;
      const len = 4 + rand() * 9.5;
      const nearTip = ey < 78;
      if (nearTip && rand() > 0.34) {
        ctx.strokeStyle = `rgba(26, 20, 17, ${(0.38 + rand() * 0.45).toFixed(2)})`;
      } else {
        const pick = rand();
        ctx.strokeStyle =
          pick > 0.72
            ? `rgba(218, 204, 184, ${(0.28 + rand() * 0.34).toFixed(2)})`
            : pick > 0.35
            ? `rgba(148, 124, 100, ${(0.28 + rand() * 0.32).toFixed(2)})`
            : `rgba(68, 54, 44, ${(0.28 + rand() * 0.32).toFixed(2)})`;
      }
      ctx.lineWidth = 0.55 + rand() * 0.75;
      drawCurvedStrand(ctx, ex, ey, ang, len, (rand() - 0.5) * 1.8);
    }
    ctx.restore();

    paintEdgeFringe(
      ctx,
      segs.slice(0, 3),
      420,
      rand,
      1,
      (x, y, r) =>
        y < 72
          ? `rgba(34, 26, 22, ${(0.45 + r * 0.38).toFixed(2)})`
          : x < 268
          ? `rgba(232, 220, 202, ${(0.38 + r * 0.36).toFixed(2)})`
          : `rgba(156, 134, 112, ${(0.34 + r * 0.34).toFixed(2)})`,
      4,
      10
    );
    ctx.restore();
  }

  /* ==========================================================================
     2. BODY — Plump Sitting Wild Agouti Torso + Seamless Bottom Alpha Feather
     ========================================================================== */
  const body = makeLayer();
  {
    const ctx = body.getContext("2d")!;
    ctx.save();
    ctx.translate(RABBIT_SHIFT_X, RABBIT_SHIFT_Y);
    const segs: Array<[[number, number], [number, number], [number, number], [number, number]]> = [
      [[206, 396], [168, 454], [156, 544], [186, 652]],
      [[186, 652], [236, 706], [392, 714], [526, 678]],
      [[526, 678], [592, 646], [608, 548], [568, 456]],
      [[568, 456], [524, 376], [446, 336], [362, 330]],
      [[362, 330], [292, 334], [242, 356], [206, 396]],
    ];
    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(206, 396);
      for (const s of segs) ctx.bezierCurveTo(s[1][0], s[1][1], s[2][0], s[2][1], s[3][0], s[3][1]);
      ctx.closePath();
    };

    const bodyGrad = ctx.createRadialGradient(340, 440, 34, 376, 520, 275);
    bodyGrad.addColorStop(0, "#9E8770");
    bodyGrad.addColorStop(0.38, "#7B6653");
    bodyGrad.addColorStop(0.72, "#544336");
    bodyGrad.addColorStop(1, "#2A1E18");
    trace();
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    ctx.save();
    trace();
    ctx.clip();

    const napeGrad = ctx.createRadialGradient(418, 368, 12, 422, 378, 92);
    napeGrad.addColorStop(0, "rgba(180, 134, 88, 0.78)");
    napeGrad.addColorStop(0.6, "rgba(148, 106, 68, 0.35)");
    napeGrad.addColorStop(1, "rgba(148, 106, 68, 0)");
    ctx.fillStyle = napeGrad;
    ctx.fillRect(320, 310, 210, 170);

    const bellyGrad = ctx.createRadialGradient(268, 560, 18, 286, 595, 165);
    bellyGrad.addColorStop(0, "rgba(232, 222, 208, 0.72)");
    bellyGrad.addColorStop(0.55, "rgba(196, 182, 164, 0.35)");
    bellyGrad.addColorStop(1, "rgba(196, 182, 164, 0)");
    ctx.fillStyle = bellyGrad;
    ctx.fillRect(140, 410, 320, 310);

    const chinAO = ctx.createRadialGradient(264, 414, 10, 278, 424, 104);
    chinAO.addColorStop(0, "rgba(22, 14, 11, 0.82)");
    chinAO.addColorStop(0.58, "rgba(38, 25, 19, 0.36)");
    chinAO.addColorStop(1, "rgba(38, 25, 19, 0)");
    ctx.fillStyle = chinAO;
    ctx.fillRect(160, 330, 240, 190);

    const legShadow = ctx.createLinearGradient(268, 560, 342, 695);
    legShadow.addColorStop(0, "rgba(28, 19, 14, 0.45)");
    legShadow.addColorStop(1, "rgba(16, 10, 8, 0.72)");
    ctx.fillStyle = legShadow;
    ctx.beginPath();
    ctx.ellipse(298, 636, 26, 72, 0.14, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineCap = "round";
    for (let i = 0; i < 5600; i++) {
      const fx = 156 + rand() * 452;
      const fy = 330 + rand() * 384;
      const isChest = fx < 318;
      const isBelly = fx < 340 && fy > 565;
      const clump =
        Math.sin(fx * 0.036 + fy * 0.028) * 0.18 + Math.cos(fx * 0.022 - fy * 0.04) * 0.12;
      const angle = isChest
        ? 1.56 + (fx - 230) * 0.0028 + clump + (rand() - 0.5) * 0.28
        : 0.72 + (fy - 340) * 0.0022 + clump + (rand() - 0.5) * 0.28;
      const len = 8 + rand() * 14;
      if (isBelly) {
        ctx.strokeStyle = `rgba(218, 206, 190, ${(0.22 + rand() * 0.26).toFixed(2)})`;
      } else {
        const shade = 78 + Math.floor(rand() * 54);
        ctx.strokeStyle = `rgba(${shade + 22}, ${shade + 8}, ${shade - 4}, ${(0.24 + rand() * 0.28).toFixed(2)})`;
      }
      ctx.lineWidth = 1.0 + rand() * 1.1;
      drawCurvedStrand(ctx, fx, fy, angle, len, (rand() - 0.5) * 3.8);
    }

    for (let i = 0; i < 6200; i++) {
      const fx = 156 + rand() * 452;
      const fy = 330 + rand() * 384;
      const isChest = fx < 318;
      const isBelly = fx < 330 && fy > 575;
      const isNape = fx > 360 && fx < 495 && fy < 430;
      const clumpVal = Math.sin(fx * 0.045 + fy * 0.035) * Math.cos(fx * 0.028 - fy * 0.032);
      const angle = isChest
        ? 1.54 + (fx - 235) * 0.0026 + clumpVal * 0.22 + (rand() - 0.5) * 0.24
        : 0.7 + (fy - 340) * 0.002 + clumpVal * 0.24 + (rand() - 0.5) * 0.24;
      const len = 11 + rand() * 20;

      if (isBelly) {
        ctx.strokeStyle = `rgba(238, 229, 216, ${(0.28 + rand() * 0.34).toFixed(2)})`;
      } else if (isNape && rand() > 0.35) {
        ctx.strokeStyle = `rgba(176, 132, 92, ${(0.28 + rand() * 0.34).toFixed(2)})`;
      } else if (clumpVal > 0.2) {
        ctx.strokeStyle = `rgba(196, 174, 148, ${(0.28 + rand() * 0.34).toFixed(2)})`;
      } else if (clumpVal < -0.22) {
        ctx.strokeStyle = `rgba(92, 78, 68, ${(0.28 + rand() * 0.32).toFixed(2)})`;
      } else {
        ctx.strokeStyle = `rgba(141, 107, 79, ${(0.28 + rand() * 0.32).toFixed(2)})`;
      }
      ctx.lineWidth = 0.72 + rand() * 0.95;
      drawCurvedStrand(ctx, fx, fy, angle, len, (rand() - 0.5) * 4.4);
    }

    for (let i = 0; i < 3200; i++) {
      const fx = 156 + rand() * 452;
      const fy = 330 + rand() * 384;
      const isChest = fx < 318;
      const isRightRim = fx > 505;
      const angle = isChest
        ? 1.56 + (fx - 235) * 0.0025 + (rand() - 0.5) * 0.22
        : 0.72 + (fy - 340) * 0.002 + (rand() - 0.5) * 0.22;
      const len = 10 + rand() * 22;
      const pick = rand();

      if (isRightRim && pick > 0.52) {
        ctx.strokeStyle = `rgba(225, 92, 84, ${(0.24 + rand() * 0.28).toFixed(2)})`;
      } else if (pick > 0.58) {
        ctx.strokeStyle = `rgba(28, 20, 16, ${(0.32 + rand() * 0.36).toFixed(2)})`;
      } else {
        ctx.strokeStyle = `rgba(244, 236, 224, ${(0.24 + rand() * 0.32).toFixed(2)})`;
      }
      ctx.lineWidth = 0.52 + rand() * 0.65;
      drawCurvedStrand(ctx, fx, fy, angle, len, (rand() - 0.5) * 4.2);
    }

    ctx.restore();

    paintEdgeFringe(
      ctx,
      segs.slice(0, 4),
      1200,
      rand,
      1,
      (x, y, r) => {
        if (x > 520) return `rgba(225, 88, 82, ${(0.26 + r * 0.32).toFixed(2)})`;
        if (x < 220 && y > 470) return `rgba(236, 226, 212, ${(0.32 + r * 0.36).toFixed(2)})`;
        return r > 0.55
          ? `rgba(202, 182, 158, ${(0.32 + r * 0.36).toFixed(2)})`
          : `rgba(56, 44, 36, ${(0.34 + r * 0.34).toFixed(2)})`;
      },
      5,
      14
    );
    ctx.restore();

    // Smooth bottom alpha feather mask on baked body layer
    ctx.save();
    ctx.globalCompositeOperation = "destination-in";
    const alphaFeather = ctx.createLinearGradient(0, 540, 0, 678);
    alphaFeather.addColorStop(0, "rgba(0, 0, 0, 1)");
    alphaFeather.addColorStop(0.6, "rgba(0, 0, 0, 0.72)");
    alphaFeather.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = alphaFeather;
    ctx.fillRect(0, 0, BAKE_W, BAKE_H);
    ctx.restore();
  }

  /* ==========================================================================
     3. HEAD — Authentic 3/4 Sitting Wild Rabbit Skull, Plump Cheeks & Ruff
     ========================================================================== */
  const head = makeLayer();
  {
    const ctx = head.getContext("2d")!;
    ctx.save();
    ctx.translate(RABBIT_SHIFT_X, RABBIT_SHIFT_Y);
    const segs: Array<[[number, number], [number, number], [number, number], [number, number]]> = [
      [[356, 224], [300, 212], [244, 230], [202, 266]],
      [[202, 266], [164, 298], [134, 330], [132, 358]],
      [[132, 358], [132, 386], [164, 408], [214, 412]],
      [[214, 412], [294, 420], [368, 392], [396, 330]],
      [[396, 330], [412, 282], [394, 238], [356, 224]],
    ];
    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(356, 224);
      for (const s of segs) ctx.bezierCurveTo(s[1][0], s[1][1], s[2][0], s[2][1], s[3][0], s[3][1]);
      ctx.closePath();
    };

    const skullGrad = ctx.createRadialGradient(246, 286, 18, 272, 326, 158);
    skullGrad.addColorStop(0, "#A98E72");
    skullGrad.addColorStop(0.45, "#836E5A");
    skullGrad.addColorStop(0.78, "#5A493C");
    skullGrad.addColorStop(1, "#2E221B");
    trace();
    ctx.fillStyle = skullGrad;
    ctx.fill();

    ctx.save();
    trace();
    ctx.clip();

    const bridgeGrad = ctx.createRadialGradient(188, 314, 8, 202, 316, 78);
    bridgeGrad.addColorStop(0, "rgba(186, 144, 102, 0.88)");
    bridgeGrad.addColorStop(0.55, "rgba(154, 114, 78, 0.45)");
    bridgeGrad.addColorStop(1, "rgba(154, 114, 78, 0)");
    ctx.fillStyle = bridgeGrad;
    ctx.fillRect(120, 235, 175, 165);

    const chinGrad = ctx.createRadialGradient(212, 398, 8, 226, 392, 92);
    chinGrad.addColorStop(0, "rgba(240, 232, 220, 0.92)");
    chinGrad.addColorStop(0.55, "rgba(214, 202, 186, 0.48)");
    chinGrad.addColorStop(1, "rgba(214, 202, 186, 0)");
    ctx.fillStyle = chinGrad;
    ctx.fillRect(125, 335, 220, 95);

    const eyeRing = ctx.createRadialGradient(256, 298, 16, 256, 298, 42);
    eyeRing.addColorStop(0, "rgba(42, 28, 22, 0.45)");
    eyeRing.addColorStop(0.58, "rgba(228, 214, 194, 0.68)");
    eyeRing.addColorStop(1, "rgba(228, 214, 194, 0)");
    ctx.fillStyle = eyeRing;
    ctx.fillRect(205, 248, 105, 105);

    const cheekAO = ctx.createRadialGradient(342, 376, 10, 342, 376, 76);
    cheekAO.addColorStop(0, "rgba(26, 17, 13, 0.56)");
    cheekAO.addColorStop(1, "rgba(26, 17, 13, 0)");
    ctx.fillStyle = cheekAO;
    ctx.fillRect(260, 305, 160, 125);

    ctx.lineCap = "round";
    for (let i = 0; i < 4000; i++) {
      const hx = 130 + rand() * 282;
      const hy = 216 + rand() * 204;
      const distEye = Math.hypot(hx - 256, hy - 298);
      const isMuzzle = hx < 208 && hy > 282;
      const isChin = hy > 372 && hx < 285;
      let ang = Math.atan2(hy - 352, hx - 126) * 0.55;
      if (distEye < 42) {
        ang = Math.atan2(hy - 298, hx - 256) + Math.PI * 0.5;
      } else if (hx > 260 && hy > 325) {
        ang += 0.32;
      }
      ang += (rand() - 0.5) * 0.24;
      const len = isMuzzle ? 3.0 + rand() * 4.8 : 5.5 + rand() * 11.5;

      if (isChin) {
        ctx.strokeStyle = `rgba(234, 224, 210, ${(0.28 + rand() * 0.34).toFixed(2)})`;
      } else if (distEye > 20 && distEye < 38) {
        ctx.strokeStyle = `rgba(226, 212, 192, ${(0.28 + rand() * 0.32).toFixed(2)})`;
      } else if (isMuzzle) {
        ctx.strokeStyle = `rgba(172, 134, 98, ${(0.26 + rand() * 0.3).toFixed(2)})`;
      } else {
        const s = 92 + Math.floor(rand() * 56);
        ctx.strokeStyle = `rgba(${s + 22}, ${s + 10}, ${s - 2}, ${(0.24 + rand() * 0.28).toFixed(2)})`;
      }
      ctx.lineWidth = isMuzzle ? 0.55 + rand() * 0.45 : 0.72 + rand() * 0.75;
      drawCurvedStrand(ctx, hx, hy, ang, len, (rand() - 0.5) * 2.0);
    }

    for (let i = 0; i < 4800; i++) {
      const hx = 130 + rand() * 282;
      const hy = 216 + rand() * 204;
      const distEye = Math.hypot(hx - 256, hy - 298);
      if (distEye < 20) continue;
      const isMuzzle = hx < 205 && hy > 286;
      const isChin = hy > 376 && hx < 292;
      const isRightRim = hx > 368;

      let ang = Math.atan2(hy - 352, hx - 126) * 0.52;
      if (distEye < 42) ang = Math.atan2(hy - 298, hx - 256) + Math.PI * 0.5;
      else if (hx > 265 && hy > 328) ang += 0.36;
      ang += (rand() - 0.5) * 0.22;

      const len = isMuzzle ? 3.2 + rand() * 5.2 : 6.5 + rand() * 13.5;
      const pick = rand();

      if (isRightRim && pick > 0.55) {
        ctx.strokeStyle = `rgba(225, 92, 84, ${(0.22 + rand() * 0.26).toFixed(2)})`;
      } else if (isChin) {
        ctx.strokeStyle = `rgba(244, 236, 224, ${(0.32 + rand() * 0.36).toFixed(2)})`;
      } else if (distEye < 38) {
        ctx.strokeStyle =
          pick > 0.35
            ? `rgba(232, 220, 202, ${(0.32 + rand() * 0.36).toFixed(2)})`
            : `rgba(148, 122, 98, ${(0.24 + rand() * 0.28).toFixed(2)})`;
      } else if (pick > 0.72) {
        ctx.strokeStyle = `rgba(28, 20, 16, ${(0.3 + rand() * 0.36).toFixed(2)})`;
      } else if (pick > 0.42) {
        ctx.strokeStyle = `rgba(202, 182, 156, ${(0.28 + rand() * 0.34).toFixed(2)})`;
      } else {
        ctx.strokeStyle = `rgba(148, 112, 82, ${(0.26 + rand() * 0.32).toFixed(2)})`;
      }
      ctx.lineWidth = isMuzzle ? 0.5 + rand() * 0.42 : 0.56 + rand() * 0.72;
      drawCurvedStrand(ctx, hx, hy, ang, len, (rand() - 0.5) * 2.2);
    }

    ctx.restore();

    paintEdgeFringe(
      ctx,
      segs,
      680,
      rand,
      1,
      (x, y, r) => {
        if (y > 372 && x < 270) return `rgba(240, 232, 220, ${(0.36 + r * 0.36).toFixed(2)})`;
        if (x > 375) return `rgba(225, 92, 84, ${(0.24 + r * 0.28).toFixed(2)})`;
        return r > 0.5
          ? `rgba(206, 186, 162, ${(0.34 + r * 0.34).toFixed(2)})`
          : `rgba(68, 54, 44, ${(0.32 + r * 0.34).toFixed(2)})`;
      },
      3.5,
      9.5
    );
    ctx.restore();
  }

  /* ==========================================================================
     4. FRONT EAR (Right upright V-angled wild rabbit ear — peach inner, black tip)
     ========================================================================== */
  const frontEar = makeLayer();
  {
    const ctx = frontEar.getContext("2d")!;
    ctx.save();
    ctx.translate(RABBIT_SHIFT_X, RABBIT_SHIFT_Y);
    const segs: Array<[[number, number], [number, number], [number, number], [number, number]]> = [
      [[346, 256], [362, 186], [398, 108], [434, 58]],
      [[434, 58], [456, 30], [486, 36], [486, 68]],
      [[486, 68], [478, 138], [442, 214], [390, 276]],
      [[390, 276], [372, 280], [354, 272], [346, 256]],
    ];
    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(346, 256);
      for (const s of segs) ctx.bezierCurveTo(s[1][0], s[1][1], s[2][0], s[2][1], s[3][0], s[3][1]);
      ctx.closePath();
    };

    const earGrad = ctx.createLinearGradient(352, 266, 478, 46);
    earGrad.addColorStop(0, "#756150");
    earGrad.addColorStop(0.42, "#9B8672");
    earGrad.addColorStop(0.84, "#B9A590");
    earGrad.addColorStop(1, "#241D1A");
    trace();
    ctx.fillStyle = earGrad;
    ctx.fill();

    ctx.save();
    trace();
    ctx.clip();

    const inner = ctx.createLinearGradient(372, 254, 466, 64);
    inner.addColorStop(0, "rgba(122, 62, 58, 0.92)");
    inner.addColorStop(0.45, "rgba(196, 134, 122, 0.86)");
    inner.addColorStop(0.82, "rgba(218, 162, 146, 0.72)");
    inner.addColorStop(1, "rgba(136, 86, 78, 0.45)");
    ctx.beginPath();
    ctx.moveTo(366, 254);
    ctx.bezierCurveTo(384, 190, 418, 118, 462, 66);
    ctx.bezierCurveTo(462, 132, 430, 202, 386, 264);
    ctx.closePath();
    ctx.fillStyle = inner;
    ctx.fill();

    ctx.strokeStyle = "rgba(225, 96, 92, 0.24)";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(384, 240);
    ctx.bezierCurveTo(408, 182, 434, 126, 456, 80);
    ctx.stroke();

    ctx.strokeStyle = "rgba(236, 226, 210, 0.78)";
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(352, 246);
    ctx.bezierCurveTo(368, 182, 402, 108, 438, 60);
    ctx.stroke();

    const tip = ctx.createRadialGradient(468, 48, 5, 464, 58, 52);
    tip.addColorStop(0, "rgba(20, 15, 13, 0.94)");
    tip.addColorStop(0.55, "rgba(42, 32, 27, 0.56)");
    tip.addColorStop(1, "rgba(42, 32, 27, 0)");
    ctx.fillStyle = tip;
    ctx.fillRect(410, 20, 95, 95);

    ctx.lineCap = "round";
    for (let i = 0; i < 2400; i++) {
      const t = rand();
      const ex = 352 + t * 132 + (rand() - 0.5) * 38;
      const ey = 264 - t * 218 + (rand() - 0.5) * 28;
      const ang = -1.08 + (rand() - 0.5) * 0.28;
      const len = 4 + rand() * 10;
      if (ey < 76 && rand() > 0.34) {
        ctx.strokeStyle = `rgba(26, 20, 17, ${(0.38 + rand() * 0.44).toFixed(2)})`;
      } else {
        const pick = rand();
        ctx.strokeStyle =
          pick > 0.64
            ? `rgba(232, 220, 204, ${(0.28 + rand() * 0.34).toFixed(2)})`
            : pick > 0.28
            ? `rgba(154, 128, 104, ${(0.26 + rand() * 0.32).toFixed(2)})`
            : `rgba(82, 64, 52, ${(0.24 + rand() * 0.3).toFixed(2)})`;
      }
      ctx.lineWidth = 0.55 + rand() * 0.78;
      drawCurvedStrand(ctx, ex, ey, ang, len, (rand() - 0.5) * 2.0);
    }

    ctx.restore();

    paintEdgeFringe(
      ctx,
      segs.slice(0, 3),
      440,
      rand,
      1,
      (x, y, r) => {
        if (y < 76) return `rgba(32, 24, 20, ${(0.45 + r * 0.38).toFixed(2)})`;
        if (x > 452) return `rgba(225, 92, 84, ${(0.26 + r * 0.3).toFixed(2)})`;
        return `rgba(232, 220, 204, ${(0.36 + r * 0.36).toFixed(2)})`;
      },
      4,
      10
    );
    ctx.restore();
  }

  return { backEar, body, head, frontEar };
}

interface WildAgoutiRabbitProps {
  rabbitState: RabbitState;
  dockPhase: DockPhase;
  actionNonce: number;
  petNonce: number;
  onPet: () => void;
  onFurHover: () => void;
  watermarkRef: React.RefObject<HTMLDivElement | null>;
}

const WildAgoutiRabbit: React.FC<WildAgoutiRabbitProps> = React.memo(
  ({ rabbitState, dockPhase, actionNonce, petNonce, onPet, onFurHover, watermarkRef }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const layersRef = useRef<BakedRabbitLayers | null>(null);
    const hoveredRef = useRef(false);
    const cachedCenterRef = useRef({ cx: 0, cy: 0, dirty: true });

    const animRef = useRef({
      tx: 0,
      ty: 0,
      cx: 0,
      cy: 0,
      earLagX: 0,
      earLagY: 0,
      blink: 0,
      blinkTarget: 0,
      // Continuous damped blend channels (0..1) so transitions NEVER snap or cut
      rageW: 0,
      singW: 0,
      micW: 0,
      doneW: 0,
      happyW: 0,
      jumpW: 0,
      // Damped spring oscillator + bounded particle pool for spam-proof pet clicks
      petPos: 0,
      petVel: 0,
      petWiggle: 0,
      earTwitch: 0,
      earTwitchTarget: 0,
      sparkles: [] as PetSparkle[],
      lastTime: 0,
      state: "idle" as RabbitState,
      dock: "hero" as DockPhase,
      stateStart: 0,
      rafId: null as number | null,
      wakeFn: null as (() => void) | null,
    });

    // Reset stateStart whenever state changes OR an explicit actionNonce re-triggers it
    useEffect(() => {
      const st = animRef.current;
      st.state = rabbitState;
      st.stateStart = performance.now();
      st.wakeFn?.();
    }, [rabbitState, actionNonce]);

    // Every click on the rabbit injects a clamped spring bounce & floating sparkles
    useEffect(() => {
      if (petNonce <= 0) return;
      const st = animRef.current;
      st.petVel = Math.max(-340, st.petVel - 240);
      st.petWiggle = Math.min(1, st.petWiggle + 0.85);
      for (let i = 0; i < 4; i++) {
        const ang = -Math.PI * 0.85 + Math.random() * Math.PI * 0.7;
        const spd = 48 + Math.random() * 68;
        st.sparkles.push({
          x: RABBIT_SHIFT_X + 245 + (Math.random() - 0.5) * 110,
          y: RABBIT_SHIFT_Y + 255 + (Math.random() - 0.5) * 65,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 45,
          age: 0,
          life: 0.65 + Math.random() * 0.35,
          char: PET_CHARS[(petNonce + i) % PET_CHARS.length],
          color: PET_COLORS[(petNonce + i) % PET_COLORS.length],
          size: 16 + Math.random() * 11,
        });
      }
      if (st.sparkles.length > 24) {
        st.sparkles.splice(0, st.sparkles.length - 24);
      }
      st.wakeFn?.();
    }, [petNonce]);

    useEffect(() => {
      const st = animRef.current;
      st.dock = dockPhase;
      cachedCenterRef.current.dirty = true;
      st.wakeFn?.();
    }, [dockPhase]);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = STAGE_W * dpr;
      canvas.height = STAGE_H * dpr;
      ctx.scale(dpr, dpr);

      const layers = bakeWildAgoutiRabbit();
      layersRef.current = layers;
      const st = animRef.current;
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      const drawFrame = (now: number) => {
        ctx.clearRect(0, 0, STAGE_W, STAGE_H);
        const elapsed = now - st.stateStart;

        const rageW = st.rageW;
        const singW = st.singW;
        const micW = st.micW;
        const doneW = st.doneW;
        const happyW = st.happyW;
        const jumpW = st.jumpW;
        const petBounce = Math.max(-28, Math.min(10, st.petPos));
        const petWig = st.petWiggle;

        const doneNod = doneW > 0.004 ? Math.sin(now * 0.012) * 0.055 * doneW : 0;
        const doneEarFlare =
          doneW > 0.004 ? (-0.14 + Math.sin(now * 0.022) * 0.04) * doneW : 0;

        // Rage: intense trembling scaled smoothly by rageW^2 so peak is violent & exit is silky
        const rageShakeIntensity = rageW * rageW;
        const exhShakeX =
          rageW > 0.004 && !reducedMotion
            ? (Math.sin(now * 0.115) * 9.0 + Math.cos(now * 0.23) * 3.8) * rageShakeIntensity
            : 0;
        const exhShakeY =
          rageW > 0.004 && !reducedMotion
            ? (Math.cos(now * 0.095) * 4.8 + Math.sin(now * 0.19) * 2.2) * rageShakeIntensity
            : 0;
        const exhEarPin = 0.36 * rageW;

        // Processing (Singing): rhythmic musical sway & playful ear bobbing blended by singW
        const beatPhase = now * 0.007;
        const procLeanX = (-12 + Math.sin(beatPhase) * 8) * singW;
        const procBobY = Math.abs(Math.sin(beatPhase * 2)) * -7.5 * singW;
        const procSwayRot = Math.sin(beatPhase) * 0.055 * singW;
        const procEarBobL = (-0.1 + Math.sin(beatPhase * 2) * 0.14) * singW;
        const procEarBobR = (-0.08 + Math.cos(beatPhase * 2) * 0.12) * singW;
        const jumpEarTrail = 0.22 * jumpW;

        const breathe = reducedMotion ? 0 : Math.sin(now * 0.002) * 2.4;

        ctx.save();
        // Full-frame zoom anchored near head so rabbit towers edge-to-edge & lunges during Rage
        const stageZoom =
          1.05 +
          rageW * 0.1 +
          Math.sin(now * 0.024) * 0.014 * rageShakeIntensity +
          Math.max(0, -petBounce) * 0.0012;
        ctx.translate(370, 390);
        ctx.scale(stageZoom, stageZoom);
        ctx.translate(-370, -390);

        // --- STUDIO BACKGROUND TELEMETRY / CELEBRATION / HORROR RAGE HALOS ---
        if (singW > 0.008) {
          for (let r = 0; r < 3; r++) {
            const phase = (now * 0.0012 + r * 0.33) % 1;
            const radius = 135 + phase * 220;
            const alpha = (1 - phase) * 0.3 * singW;
            ctx.strokeStyle = `rgba(239, 68, 68, ${alpha.toFixed(3)})`;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(
              340 + RABBIT_SHIFT_X,
              360 + RABBIT_SHIFT_Y,
              radius,
              Math.PI * 0.65,
              Math.PI * 1.95
            );
            ctx.stroke();
          }
        }

        if (rageW > 0.008) {
          const pulse = 0.65 + 0.35 * Math.sin(now * 0.022);
          ctx.save();
          ctx.globalAlpha = rageW;

          // Dark ominous shadow shroud behind furious rabbit
          const darkShroud = ctx.createRadialGradient(
            310 + RABBIT_SHIFT_X,
            340 + RABBIT_SHIFT_Y,
            40,
            310 + RABBIT_SHIFT_X,
            340 + RABBIT_SHIFT_Y,
            320
          );
          darkShroud.addColorStop(0, "rgba(8, 0, 2, 0.85)");
          darkShroud.addColorStop(0.55, `rgba(140, 8, 18, ${(0.42 * pulse).toFixed(3)})`);
          darkShroud.addColorStop(1, "rgba(10, 0, 2, 0)");
          ctx.fillStyle = darkShroud;
          ctx.fillRect(0, 0, BAKE_W, BAKE_H);

          // Jagged crimson rage cracks / lightning arcs behind head
          ctx.strokeStyle = `rgba(255, 28, 46, ${(0.55 * pulse).toFixed(2)})`;
          ctx.lineWidth = 1.8;
          for (let k = 0; k < 5; k++) {
            const baseAng = -2.6 + k * 0.62 + Math.sin(now * 0.015 + k) * 0.08;
            const r0 = 120;
            const r1 = 175 + (k % 2) * 35;
            const r2 = 245 + (k % 3) * 28;
            const cx0 = 290 + RABBIT_SHIFT_X;
            const cy0 = 310 + RABBIT_SHIFT_Y;
            ctx.beginPath();
            ctx.moveTo(cx0 + Math.cos(baseAng) * r0, cy0 + Math.sin(baseAng) * r0);
            ctx.lineTo(
              cx0 + Math.cos(baseAng + 0.12) * r1,
              cy0 + Math.sin(baseAng + 0.12) * r1
            );
            ctx.lineTo(
              cx0 + Math.cos(baseAng - 0.08) * r2,
              cy0 + Math.sin(baseAng - 0.08) * r2
            );
            ctx.stroke();
          }
          ctx.restore();
        }

        if (doneW > 0.008) {
          const haloR = 165 + (1 - doneW) * 180;
          const halo = ctx.createRadialGradient(
            340 + RABBIT_SHIFT_X,
            355 + RABBIT_SHIFT_Y,
            24,
            340 + RABBIT_SHIFT_X,
            355 + RABBIT_SHIFT_Y,
            haloR
          );
          halo.addColorStop(0, `rgba(245, 200, 110, ${(0.28 * doneW).toFixed(3)})`);
          halo.addColorStop(0.55, `rgba(220, 38, 38, ${(0.16 * doneW).toFixed(3)})`);
          halo.addColorStop(1, "rgba(220, 38, 38, 0)");
          ctx.fillStyle = halo;
          ctx.fillRect(0, 0, BAKE_W, BAKE_H);
        }

        const happyGlowWeight = Math.max(happyW, petWig * 0.8);
        if (happyGlowWeight > 0.008) {
          const glow = ctx.createRadialGradient(
            300 + RABBIT_SHIFT_X,
            345 + RABBIT_SHIFT_Y,
            28,
            300 + RABBIT_SHIFT_X,
            345 + RABBIT_SHIFT_Y,
            240
          );
          glow.addColorStop(0, `rgba(250, 212, 145, ${(0.24 * happyGlowWeight).toFixed(3)})`);
          glow.addColorStop(1, "rgba(250, 212, 145, 0)");
          ctx.fillStyle = glow;
          ctx.fillRect(0, 0, BAKE_W, BAKE_H);
        }

        // Grounded studio cast shadow
        const shadow = ctx.createRadialGradient(
          392 + RABBIT_SHIFT_X,
          470 + RABBIT_SHIFT_Y,
          36,
          392 + RABBIT_SHIFT_X,
          470 + RABBIT_SHIFT_Y,
          250
        );
        shadow.addColorStop(0, "rgba(12, 1, 2, 0.56)");
        shadow.addColorStop(0.65, "rgba(24, 2, 4, 0.2)");
        shadow.addColorStop(1, "rgba(24, 2, 4, 0)");
        ctx.fillStyle = shadow;
        ctx.fillRect(0, 0, BAKE_W, BAKE_H);

        // Smooth motion offsets (all driven by continuous blend weights + spring pet bounce)
        const hopY = happyW * 9 + doneW * 16 - petBounce;
        const hx = st.cx * 8.2 + procLeanX + exhShakeX - 18 * rageW;
        const hy = st.cy * 5.2 - breathe * 0.7 - hopY + procBobY + exhShakeY;
        const hRot =
          st.cx * 0.048 -
          happyW * 0.025 +
          Math.sin(now * 0.028) * 0.045 * petWig +
          doneNod +
          procSwayRot -
          0.092 * rageW;
        const happyEarBounce =
          (happyW > 0.004 ? Math.sin(elapsed * 0.022) * 0.07 * happyW : 0) +
          (petWig > 0.004 ? Math.sin(now * 0.036) * 0.14 * petWig : 0);

        // 1. BACK EAR (Left upright wild ear)
        ctx.save();
        ctx.translate(312 + RABBIT_SHIFT_X + hx * 0.75, 238 + RABBIT_SHIFT_Y + hy * 0.75);
        ctx.rotate(
          st.earLagX * 0.085 -
            st.earLagY * 0.04 +
            st.earTwitch * 0.09 +
            happyEarBounce * 0.85 +
            procEarBobL +
            doneEarFlare +
            exhEarPin +
            jumpEarTrail
        );
        ctx.translate(-(312 + RABBIT_SHIFT_X), -(238 + RABBIT_SHIFT_Y));
        ctx.drawImage(layers.backEar, 0, 0);
        ctx.restore();

        // 2. BODY (Plump sitting wild agouti torso)
        ctx.save();
        ctx.translate(
          procLeanX * 0.45 + exhShakeX * 0.35,
          -breathe - hopY * 0.72 + procBobY * 0.55
        );
        ctx.drawImage(layers.body, 0, 0);
        ctx.restore();

        // 3. HEAD + LIVE GLOSSY LAGOMORPH EYE, VELVETY NOSE & 18+ WHISKERS
        ctx.save();
        ctx.translate(296 + RABBIT_SHIFT_X + hx, 326 + RABBIT_SHIFT_Y + hy);
        ctx.rotate(hRot);
        ctx.translate(-(296 + RABBIT_SHIFT_X), -(326 + RABBIT_SHIFT_Y));

        ctx.drawImage(layers.head, 0, 0);

        ctx.save();
        ctx.translate(RABBIT_SHIFT_X, RABBIT_SHIFT_Y);

        // --- PROTRUDING GLOSSY RABBIT EYE (SMOOTH MORPH INTO DEMONIC LASER RED EYE) ---
        const eyeX = 256;
        const eyeY = 298;
        const happySquint = Math.max(st.blink, happyW * 0.52, petWig * 0.45, doneW * 0.44);
        const openH = 19.5 * (1 - happySquint * 0.86);

        // Predator glare lid geometry: rabbit faces LEFT (nose at x=143), so angry inner brow
        // presses LOW on the left (nose side) and angles HIGH on the right (ear side)
        const lidLeftY = eyeY + 2.5 - rageW * 1.5;
        const lidRightY = eyeY - 1.0 - rageW * 2.5;
        const upperCtrlLeftY = eyeY - openH + rageW * 13.5;
        const upperCtrlRightY = eyeY - openH + rageW * 2.5;
        const lowerCtrlY = eyeY + openH * (0.94 - rageW * 0.14);

        if (rageW > 0.008) {
          const ragePulse = 0.78 + 0.22 * Math.sin(now * 0.028);
          ctx.save();
          ctx.globalAlpha = rageW;

          // Subtle feathered inner socket shadow (no harsh ring against periocular fur)
          const socketDark = ctx.createRadialGradient(eyeX, eyeY + 1, 13, eyeX, eyeY + 1, 27);
          socketDark.addColorStop(0, "rgba(18, 2, 4, 0.78)");
          socketDark.addColorStop(0.55, "rgba(28, 4, 6, 0.34)");
          socketDark.addColorStop(1, "rgba(28, 4, 6, 0)");
          ctx.fillStyle = socketDark;
          ctx.beginPath();
          ctx.arc(eyeX, eyeY + 1, 27, 0, Math.PI * 2);
          ctx.fill();

          // Soft atmospheric crimson glow bleeding seamlessly from the glowing iris
          const eyeAura = ctx.createRadialGradient(eyeX - 1, eyeY, 5, eyeX - 1, eyeY, 44);
          eyeAura.addColorStop(0, `rgba(255, 24, 42, ${(0.72 * ragePulse).toFixed(2)})`);
          eyeAura.addColorStop(0.45, `rgba(210, 12, 26, ${(0.3 * ragePulse).toFixed(2)})`);
          eyeAura.addColorStop(1, "rgba(180, 8, 18, 0)");
          ctx.fillStyle = eyeAura;
          ctx.beginPath();
          ctx.arc(eyeX - 1, eyeY, 44, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(eyeX - 21.5, lidLeftY);
        ctx.bezierCurveTo(
          eyeX - 10,
          upperCtrlLeftY,
          eyeX + 10,
          upperCtrlRightY,
          eyeX + 21.5,
          lidRightY
        );
        ctx.bezierCurveTo(
          eyeX + 10,
          lowerCtrlY,
          eyeX - 10,
          lowerCtrlY,
          eyeX - 21.5,
          lidLeftY
        );
        ctx.closePath();

        ctx.fillStyle = "#0C0706";
        ctx.fill();
        ctx.clip();

        const gazeX = st.cx * (4.8 - 2.6 * rageW) - 4.2 * rageW;
        const gazeY = st.cy * (3.4 - 1.8 * rageW) + 0.8 * rageW;

        // Normal natural lagomorph iris & pupil (always rendered underneath)
        const normalIris = ctx.createRadialGradient(
          eyeX + gazeX,
          eyeY + gazeY,
          4,
          eyeX + gazeX,
          eyeY + gazeY,
          18
        );
        normalIris.addColorStop(0, "#040202");
        normalIris.addColorStop(0.58, "#140A08");
        normalIris.addColorStop(0.84, "#5E361E");
        normalIris.addColorStop(0.95, "#2C160C");
        normalIris.addColorStop(1, "#0B0504");
        ctx.fillStyle = normalIris;
        ctx.beginPath();
        ctx.arc(eyeX + gazeX, eyeY + gazeY, 17.8, 0, Math.PI * 2);
        ctx.fill();

        const pupilR = 9.6 - 0.8 * singW + 1.0 * Math.max(happyW, doneW);
        ctx.fillStyle = "#030101";
        ctx.beginPath();
        ctx.arc(eyeX + gazeX, eyeY + gazeY, pupilR, 0, Math.PI * 2);
        ctx.fill();

        // Smooth cross-faded terrifying glowing blood-crimson iris & razor slit pupil during Rage
        if (rageW > 0.008) {
          ctx.save();
          ctx.globalAlpha = rageW;
          const ix = eyeX + gazeX;
          const iy = eyeY + gazeY;

          // Dark blood-crimson sclera fill
          ctx.fillStyle = "#190104";
          ctx.fillRect(eyeX - 24, eyeY - 24, 48, 48);

          // Glowing fiery crimson iris ring (clean high-contrast gradient, no muddy white blob)
          const rageIris = ctx.createRadialGradient(ix, iy, 3, ix, iy, 16.5);
          rageIris.addColorStop(0, "#FF6A3D");
          rageIris.addColorStop(0.32, "#FF1E2D");
          rageIris.addColorStop(0.68, "#C80416");
          rageIris.addColorStop(0.92, "#4F0108");
          rageIris.addColorStop(1, "#160002");
          ctx.fillStyle = rageIris;
          ctx.beginPath();
          ctx.arc(ix, iy, 16.5, 0, Math.PI * 2);
          ctx.fill();

          // Subtle radial iris fibers for photorealistic menace
          ctx.strokeStyle = "rgba(42, 0, 4, 0.42)";
          ctx.lineWidth = 0.85;
          for (let f = 0; f < 12; f++) {
            const fa = (f / 12) * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(ix + Math.cos(fa) * 5.2, iy + Math.sin(fa) * 5.2);
            ctx.lineTo(ix + Math.cos(fa) * 15.2, iy + Math.sin(fa) * 15.2);
            ctx.stroke();
          }

          // Sharp pitch-black predator slit pupil with subtle inner ember rim
          ctx.strokeStyle = "rgba(255, 180, 120, 0.72)";
          ctx.lineWidth = 1.1;
          ctx.fillStyle = "#060001";
          ctx.beginPath();
          ctx.ellipse(ix, iy, 2.5, 11.4, -0.04, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }

        // Curved studio softbox catchlight (subtly dimmed & rose-tinted in Rage so iris stays fierce)
        ctx.fillStyle =
          rageW > 0.3
            ? `rgba(255, 224, 228, ${(0.92 - rageW * 0.48).toFixed(2)})`
            : "rgba(248, 245, 255, 0.93)";
        ctx.beginPath();
        ctx.moveTo(eyeX - 10 + gazeX * 0.42, eyeY - 7.5 + gazeY * 0.42);
        ctx.quadraticCurveTo(
          eyeX - 4.5 + gazeX * 0.42,
          eyeY - 12.2 + gazeY * 0.42,
          eyeX + 1.5 + gazeX * 0.42,
          eyeY - 8.2 + gazeY * 0.42
        );
        ctx.quadraticCurveTo(
          eyeX - 3.2 + gazeX * 0.42,
          eyeY - 5.2 + gazeY * 0.42,
          eyeX - 10 + gazeX * 0.42,
          eyeY - 7.5 + gazeY * 0.42
        );
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = "rgba(255, 248, 240, 0.58)";
        ctx.beginPath();
        ctx.arc(eyeX + 6.4 + gazeX * 0.35, eyeY - 2.6 + gazeY * 0.35, 1.4, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle =
          rageW > 0.4 ? "rgba(255, 80, 95, 0.65)" : "rgba(255, 232, 224, 0.46)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(eyeX - 14, eyeY + openH * 0.58);
        ctx.quadraticCurveTo(eyeX, eyeY + openH * 0.85, eyeX + 14, eyeY + openH * 0.54);
        ctx.stroke();

        ctx.restore();

        // Subtle crimson anamorphic lens glare centered cleanly on the glowing pupil
        if (rageW > 0.008) {
          ctx.save();
          ctx.globalAlpha = rageW * 0.88;
          const streakW = (76 + Math.sin(now * 0.036) * 14) * (0.45 + 0.55 * rageW);
          const gx = eyeX + gazeX;
          const gy = eyeY + gazeY;
          const flare = ctx.createLinearGradient(gx - streakW, gy, gx + streakW, gy);
          flare.addColorStop(0, "rgba(255, 20, 40, 0)");
          flare.addColorStop(0.4, "rgba(255, 26, 46, 0.55)");
          flare.addColorStop(0.5, "rgba(255, 196, 204, 0.82)");
          flare.addColorStop(0.6, "rgba(255, 26, 46, 0.55)");
          flare.addColorStop(1, "rgba(255, 20, 40, 0)");
          ctx.fillStyle = flare;
          ctx.beginPath();
          ctx.ellipse(gx, gy, streakW, 2.2, 0.04, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // Upper eyelash hugs the morphed upper lid (never slashes across the eyeball!)
        ctx.strokeStyle = "rgba(18, 10, 8, 0.94)";
        ctx.lineWidth = 2.2 + rageW * 1.4;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(eyeX - 21.5, lidLeftY);
        ctx.bezierCurveTo(
          eyeX - 10,
          upperCtrlLeftY,
          eyeX + 10,
          upperCtrlRightY,
          eyeX + 21.5,
          lidRightY
        );
        ctx.stroke();

        // Anatomical furrowed brow ridge ABOVE the eye: drops low on LEFT (nose side), rises RIGHT (ear side)
        if (rageW > 0.008) {
          ctx.save();
          ctx.globalAlpha = rageW * 0.92;
          ctx.strokeStyle = "rgba(14, 4, 4, 0.95)";
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(eyeX - 24, eyeY - 3.5);
          ctx.quadraticCurveTo(eyeX - 3, eyeY - 12.5, eyeX + 22, eyeY - 17.5);
          ctx.stroke();
          ctx.restore();
        }

        // --- VELVETY SNOUT & TWITCHING Y-CLEFT NOSE ---
        const sniff = reducedMotion
          ? 0
          : Math.sin(now * 0.0055) * 0.9 * (1 - Math.max(singW, rageW, happyW)) +
            Math.sin(now * 0.038) * 2.5 * singW +
            Math.sin(now * 0.085) * 3.4 * rageW +
            Math.sin(now * 0.042) * 2.6 * happyW;
        const noseX = 143;
        const noseY = 358 + sniff;

        // Subtle dusty-rose / brown nose leather (darkens smoothly in Rage)
        ctx.fillStyle = "#8C5A52";
        ctx.beginPath();
        ctx.moveTo(noseX - 7, noseY - 4);
        ctx.quadraticCurveTo(noseX + 4, noseY - 7, noseX + 13, noseY - 2);
        ctx.quadraticCurveTo(noseX + 6, noseY + 6, noseX - 5, noseY + 3);
        ctx.closePath();
        ctx.fill();

        if (rageW > 0.008) {
          ctx.save();
          ctx.globalAlpha = rageW * 0.7;
          ctx.fillStyle = "#521218";
          ctx.fill();
          ctx.restore();
        }

        // Singing open mouth smoothly fades in/out with singW
        if (singW > 0.01) {
          ctx.save();
          ctx.globalAlpha = singW;
          const singOpen = (4.5 + Math.abs(Math.sin(now * 0.015)) * 5.2) * singW;
          ctx.fillStyle = "#2A080D";
          ctx.beginPath();
          ctx.ellipse(noseX + 6, noseY + 17, 7.5 * singW, singOpen, 0.08, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#D46A74";
          ctx.beginPath();
          ctx.ellipse(
            noseX + 6,
            noseY + 18.5 + singOpen * 0.2,
            4.6 * singW,
            Math.max(1.5, singOpen * 0.48),
            0,
            0,
            Math.PI * 2
          );
          ctx.fill();
          ctx.restore();
        }

        // Exhausted: snarling maw & sharp bared fangs smoothly open & close with rageW
        if (rageW > 0.01) {
          ctx.save();
          ctx.globalAlpha = rageW;
          const jawOpen = 0.2 + 0.8 * rageW;
          const jawJitter = reducedMotion ? 0 : Math.sin(now * 0.065) * 2.2 * rageShakeIntensity;

          // Snarl wrinkle creases on bridge of muzzle
          ctx.strokeStyle = "rgba(32, 12, 12, 0.72)";
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(noseX + 12, noseY - 10);
          ctx.quadraticCurveTo(noseX + 24, noseY - 14, noseX + 34, noseY - 7);
          ctx.moveTo(noseX + 16, noseY - 4);
          ctx.quadraticCurveTo(noseX + 28, noseY - 8, noseX + 38, noseY - 1);
          ctx.stroke();

          // Scale jaw vertically around upper lip so mouth opens/closes seamlessly
          ctx.translate(noseX + 12, noseY + 11);
          ctx.scale(0.85 + 0.15 * rageW, jawOpen);
          ctx.translate(-(noseX + 12), -(noseY + 11));

          // Wide gaping dark-blood snarling mouth cavity
          ctx.fillStyle = "#120103";
          ctx.beginPath();
          ctx.ellipse(
            noseX + 12,
            noseY + 22 + jawJitter * 0.4,
            21,
            14.5 + jawJitter * 0.4,
            0.1,
            0,
            Math.PI * 2
          );
          ctx.fill();

          // Crimson inner gums & snarling tongue
          ctx.fillStyle = "#7F0B19";
          ctx.beginPath();
          ctx.ellipse(noseX + 13, noseY + 25 + jawJitter * 0.4, 15.5, 8.2, 0.1, 0, Math.PI * 2);
          ctx.fill();

          // Long sharp gleaming twin rabbit incisors
          ctx.fillStyle = "#FFFDF8";
          ctx.strokeStyle = "rgba(28, 6, 8, 0.85)";
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          drawRoundedRectPath(ctx, noseX + 0.5, noseY + 10.5, 6.8, 14.5, 1.6);
          drawRoundedRectPath(ctx, noseX + 8.0, noseY + 10.5, 6.8, 14.5, 1.6);
          ctx.fill();
          ctx.stroke();

          // Sharp menacing curved side fangs flanking the incisors
          ctx.fillStyle = "#FFF8F0";
          ctx.beginPath();
          ctx.moveTo(noseX - 4.5, noseY + 13);
          ctx.lineTo(noseX - 1.5, noseY + 23.5);
          ctx.lineTo(noseX + 1.2, noseY + 13.5);
          ctx.closePath();
          ctx.moveTo(noseX + 14.8, noseY + 12.5);
          ctx.lineTo(noseX + 19.2, noseY + 24.5);
          ctx.lineTo(noseX + 22.8, noseY + 14.5);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Jagged lower fangs jutting up from bottom jaw
          ctx.fillStyle = "#F5ECE2";
          ctx.beginPath();
          ctx.moveTo(noseX + 1.5, noseY + 34 + jawJitter * 0.6);
          ctx.lineTo(noseX + 4.8, noseY + 25.5 + jawJitter * 0.4);
          ctx.lineTo(noseX + 8.0, noseY + 34 + jawJitter * 0.6);
          ctx.closePath();
          ctx.moveTo(noseX + 9.0, noseY + 34 + jawJitter * 0.6);
          ctx.lineTo(noseX + 13.2, noseY + 25.2 + jawJitter * 0.4);
          ctx.lineTo(noseX + 17.5, noseY + 33.5 + jawJitter * 0.6);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.restore();
        }

        // Dark Y-cleft nostril slit & upper lip crease
        ctx.strokeStyle = "rgba(42, 20, 18, 0.88)";
        ctx.lineWidth = 1.7;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(noseX - 4, noseY - 1);
        ctx.quadraticCurveTo(noseX + 2, noseY + 3, noseX + 10, noseY - 1);
        ctx.moveTo(noseX + 2, noseY + 2.5);
        ctx.lineTo(noseX + 4, noseY + 14);
        ctx.quadraticCurveTo(noseX + 12, noseY + 19, noseX + 22, noseY + 16);
        ctx.stroke();

        // --- 18+ ULTRA-FINE TAPERED TRANSLUCENT WHISKERS (ZERO CLIPPING) ---
        const wVib =
          Math.sin(now * 0.052) * 2.2 * singW +
          Math.sin(now * 0.095) * 4.2 * rageShakeIntensity;
        const wFlex = st.cx * 4.4 + sniff * 1.6 + wVib;

        const drawWhiskerSet = (
          set: ReadonlyArray<readonly [number, number, number, number, number]>
        ) => {
          for (let i = 0; i < set.length; i++) {
            const [wx, wy, dx, dy, lw] = set[i];
            ctx.fillStyle = "rgba(38, 24, 18, 0.5)";
            ctx.beginPath();
            ctx.arc(wx, wy, 1.05, 0, Math.PI * 2);
            ctx.fill();

            const wg = ctx.createLinearGradient(wx, wy, wx + dx, wy + dy + wFlex);
            wg.addColorStop(0, "rgba(250, 244, 236, 0.84)");
            wg.addColorStop(0.55, "rgba(250, 244, 236, 0.48)");
            wg.addColorStop(0.92, "rgba(250, 244, 236, 0)");
            wg.addColorStop(1, "rgba(250, 244, 236, 0)");
            ctx.strokeStyle = wg;
            ctx.lineWidth = lw;
            ctx.beginPath();
            ctx.moveTo(wx, wy);
            ctx.quadraticCurveTo(
              wx + dx * 0.55,
              wy + dy * 0.45 + wFlex * 0.45,
              wx + dx,
              wy + dy + wFlex
            );
            ctx.stroke();
          }
        };

        drawWhiskerSet(LEFT_WHISKERS);
        drawWhiskerSet(RIGHT_WHISKERS);

        ctx.strokeStyle = "rgba(248, 242, 234, 0.48)";
        ctx.lineWidth = 0.75;
        for (let i = 0; i < BROW_WHISKERS.length; i++) {
          const [bx, by, dx, dy] = BROW_WHISKERS[i];
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.quadraticCurveTo(bx + dx * 0.5, by + dy * 0.5, bx + dx, by + dy + wFlex * 0.3);
          ctx.stroke();
        }

        ctx.restore();
        ctx.restore();

        // 4. FRONT EAR
        ctx.save();
        ctx.translate(366 + RABBIT_SHIFT_X + hx * 0.82, 264 + RABBIT_SHIFT_Y + hy * 0.82);
        ctx.rotate(
          st.earLagX * 0.075 +
            st.earLagY * 0.035 -
            st.earTwitch * 0.055 -
            happyEarBounce +
            procEarBobR -
            doneEarFlare * 0.8 +
            exhEarPin * 0.85 +
            jumpEarTrail * 0.85
        );
        ctx.translate(-(366 + RABBIT_SHIFT_X), -(264 + RABBIT_SHIFT_Y));
        ctx.drawImage(layers.frontEar, 0, 0);
        ctx.restore();

        // 5. HANDHELD STUDIO MICROPHONE + PAW (Glides smoothly up/down via micW)
        if (micW > 0.01) {
          ctx.save();
          ctx.globalAlpha = micW;
          const slideDown = (1 - micW) * 76;
          const micX = RABBIT_SHIFT_X + 148 + hx * 0.65 - doneW * 12;
          const micY =
            RABBIT_SHIFT_Y +
            426 +
            hy * 0.65 +
            Math.sin(beatPhase * 2) * 4 * singW -
            doneW * 32 +
            slideDown;
          const micAng = -0.42 + Math.sin(beatPhase) * 0.14 * singW - doneW * 0.3;
          drawStudioMicAndPaw(ctx, micX, micY, micAng, (0.5 + 0.5 * Math.sin(now * 0.015)) * micW);
          ctx.restore();
        }

        // 6. FLOATING MUSICAL NOTES DURING SINGING (Smoothly fade in/out via singW)
        if (singW > 0.01 && !reducedMotion) {
          ctx.font = "700 30px Georgia, serif";
          for (let i = 0; i < 4; i++) {
            const p = (now * 0.00055 + i * 0.25) % 1;
            const nx = RABBIT_SHIFT_X + 112 + Math.sin(p * Math.PI * 2 + i) * 26 - p * 22;
            const ny = RABBIT_SHIFT_Y + 335 - p * 180;
            const alpha = Math.sin(p * Math.PI) * 0.94 * singW;
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.fillStyle = SING_COLORS[i];
            ctx.fillText(SING_NOTES[i], nx, ny);
            ctx.restore();
          }
        }

        // 7. FLOATING GOLDEN SPARKLES & HEARTS ON PET CLICKS (Spam-safe ring pool)
        if (st.sparkles.length > 0) {
          for (const sp of st.sparkles) {
            const p = sp.age / sp.life;
            const alpha = Math.sin(Math.min(1, p) * Math.PI);
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.fillStyle = sp.color;
            ctx.font = `700 ${Math.round(sp.size)}px Georgia, serif`;
            ctx.fillText(sp.char, sp.x, sp.y);
            ctx.restore();
          }
        }

        ctx.restore();

        // Screen-space bottom alpha feather so lower body ALWAYS melts cleanly with zero cut
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        const edgeFade = ctx.createLinearGradient(0, STAGE_H - 96, 0, STAGE_H);
        edgeFade.addColorStop(0, "rgba(0, 0, 0, 0)");
        edgeFade.addColorStop(0.65, "rgba(0, 0, 0, 0.58)");
        edgeFade.addColorStop(1, "rgba(0, 0, 0, 1)");
        ctx.fillStyle = edgeFade;
        ctx.fillRect(0, STAGE_H - 96, STAGE_W, 96);
        ctx.restore();
      };

      const tick = (now: number) => {
        if (document.hidden) {
          st.rafId = null;
          st.lastTime = 0;
          return;
        }

        const dt = st.lastTime ? Math.min(0.05, (now - st.lastTime) / 1000) : 1 / 60;
        st.lastTime = now;
        const damp = (curr: number, target: number, speed: number) =>
          curr + (target - curr) * (1 - Math.exp(-dt * speed));

        const elapsed = now - st.stateStart;

        if (st.state === "processing") {
          st.tx = Math.sin(now * 0.0052) * 0.55;
          st.ty = Math.cos(now * 0.0036) * 0.2;
        }

        st.cx = damp(st.cx, st.tx, 7.2);
        st.cy = damp(st.cy, st.ty, 7.2);
        st.earLagX = damp(st.earLagX, st.cx, 5.0);
        st.earLagY = damp(st.earLagY, st.cy, 5.0);

        st.blink = damp(st.blink, st.blinkTarget, 22);
        if (st.blinkTarget === 1 && st.blink > 0.94) st.blinkTarget = 0;

        st.earTwitch = damp(st.earTwitch, st.earTwitchTarget, 14);
        if (st.earTwitchTarget !== 0 && Math.abs(st.earTwitch - st.earTwitchTarget) < 0.08) {
          st.earTwitchTarget = 0;
        }

        // Smooth damped spring physics for pet click bounce (never breaks under click spam)
        const springK = 220;
        const springD = 17;
        const acc = -springK * st.petPos - springD * st.petVel;
        st.petVel += acc * dt;
        st.petPos += st.petVel * dt;
        if (st.petPos < -28) {
          st.petPos = -28;
          if (st.petVel < 0) st.petVel *= -0.25;
        }
        st.petWiggle = damp(st.petWiggle, 0, 3.8);

        // Advance & prune pet sparkles
        for (let i = st.sparkles.length - 1; i >= 0; i--) {
          const sp = st.sparkles[i];
          sp.age += dt;
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          sp.vy += 40 * dt;
          if (sp.age >= sp.life) {
            st.sparkles.splice(i, 1);
          }
        }

        // Smooth blend targets: Rage attacks fast, holds, and gently cools down before idle
        const rageTarget = st.state === "exhausted" && elapsed < 2400 ? 1 : 0;
        const singTarget = st.state === "processing" ? 1 : 0;
        const micTarget = st.state === "processing" || st.state === "done" ? 1 : 0;
        const doneTarget = st.state === "done" && elapsed < 1400 ? 1 : 0;
        const happyTarget = st.state === "happy" && elapsed < 900 ? 1 : 0;
        const jumpTarget = st.dock === "jumping-out" || st.dock === "jumping-back" ? 1 : 0;

        if (reducedMotion) {
          st.rageW = rageTarget;
          st.singW = singTarget;
          st.micW = micTarget;
          st.doneW = doneTarget;
          st.happyW = happyTarget;
          st.jumpW = jumpTarget;
          st.petPos = 0;
          st.petVel = 0;
        } else {
          st.rageW = damp(st.rageW, rageTarget, rageTarget > st.rageW ? 12.5 : 3.4);
          st.singW = damp(st.singW, singTarget, singTarget > st.singW ? 7.5 : 5.2);
          st.micW = damp(st.micW, micTarget, micTarget > st.micW ? 8.5 : 4.8);
          st.doneW = damp(st.doneW, doneTarget, doneTarget > st.doneW ? 10 : 4.2);
          st.happyW = damp(st.happyW, happyTarget, happyTarget > st.happyW ? 11 : 4.5);
          st.jumpW = damp(st.jumpW, jumpTarget, 9);
        }

        if (watermarkRef.current) {
          watermarkRef.current.style.transform = `translate3d(${(-st.cx * 20).toFixed(2)}px, ${(-st.cy * 10).toFixed(2)}px, 0)`;
        }

        drawFrame(now);

        const petActive =
          Math.abs(st.petPos) > 0.15 ||
          Math.abs(st.petVel) > 0.5 ||
          st.petWiggle > 0.005 ||
          st.sparkles.length > 0;

        const blending =
          st.rageW > 0.004 ||
          st.singW > 0.004 ||
          st.micW > 0.004 ||
          st.doneW > 0.004 ||
          st.happyW > 0.004 ||
          st.jumpW > 0.004 ||
          petActive;

        const activeState =
          st.state === "processing" ||
          st.state === "exhausted" ||
          st.dock === "jumping-out" ||
          st.dock === "jumping-back" ||
          blending;

        const settled =
          !activeState &&
          Math.abs(st.tx - st.cx) < 0.002 &&
          Math.abs(st.ty - st.cy) < 0.002 &&
          Math.abs(st.cx - st.earLagX) < 0.002 &&
          Math.abs(st.cy - st.earLagY) < 0.002 &&
          st.blink < 0.01 &&
          st.blinkTarget === 0 &&
          Math.abs(st.earTwitch) < 0.005 &&
          st.earTwitchTarget === 0 &&
          !hoveredRef.current;

        if (!settled && !reducedMotion) {
          st.rafId = requestAnimationFrame(tick);
        } else {
          st.rafId = null;
          st.lastTime = 0;
        }
      };

      const wake = () => {
        if (st.rafId === null && !document.hidden) {
          st.lastTime = 0;
          st.rafId = requestAnimationFrame(tick);
        }
      };
      st.wakeFn = wake;

      drawFrame(performance.now());

      const blinkTimer = window.setInterval(() => {
        if (!document.hidden && !reducedMotion) {
          st.blinkTarget = 1;
          wake();
        }
      }, 4200);

      const earFlickTimer = window.setInterval(() => {
        if (!document.hidden && !reducedMotion && st.state === "idle") {
          st.earTwitchTarget = Math.random() > 0.5 ? 1 : -0.8;
          wake();
        }
      }, 5600);

      const markCenterDirty = () => {
        cachedCenterRef.current.dirty = true;
      };

      const onPointerMove = (e: PointerEvent) => {
        if (st.state === "processing") return;
        const center = cachedCenterRef.current;
        if (center.dirty) {
          const rect = canvas.getBoundingClientRect();
          center.cx = rect.left + rect.width * 0.45;
          center.cy = rect.top + rect.height * 0.46;
          center.dirty = false;
        }
        st.tx = Math.max(-1, Math.min(1, (e.clientX - center.cx) / (window.innerWidth * 0.45)));
        st.ty = Math.max(-1, Math.min(1, (e.clientY - center.cy) / (window.innerHeight * 0.45)));
        wake();
      };

      const onPointerLeave = () => {
        st.tx = 0;
        st.ty = 0;
        wake();
      };

      const onVisibility = () => {
        if (document.hidden && st.rafId !== null) {
          cancelAnimationFrame(st.rafId);
          st.rafId = null;
        } else if (!document.hidden) {
          wake();
        }
      };

      window.addEventListener("pointermove", onPointerMove, { passive: true });
      window.addEventListener("resize", markCenterDirty, { passive: true });
      window.addEventListener("scroll", markCenterDirty, { passive: true });
      document.addEventListener("pointerleave", onPointerLeave, { passive: true });
      document.addEventListener("visibilitychange", onVisibility);

      return () => {
        st.wakeFn = null;
        window.clearInterval(blinkTimer);
        window.clearInterval(earFlickTimer);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("resize", markCenterDirty);
        window.removeEventListener("scroll", markCenterDirty);
        document.removeEventListener("pointerleave", onPointerLeave);
        document.removeEventListener("visibilitychange", onVisibility);
        if (st.rafId !== null) cancelAnimationFrame(st.rafId);
        if (layersRef.current) {
          layersRef.current.backEar.width = 0;
          layersRef.current.body.width = 0;
          layersRef.current.head.width = 0;
          layersRef.current.frontEar.width = 0;
          layersRef.current = null;
        }
      };
    }, [watermarkRef]);

    const stateLabel =
      rabbitState === "processing"
        ? "♪ SINGING · EXTRACTING"
        : rabbitState === "done"
        ? "◆ TA-DA! · READY"
        : rabbitState === "exhausted"
        ? "QUOTA EXHAUSTED · 0/60"
        : rabbitState === "happy"
        ? "DELIGHTED"
        : "ALERT · TRACKING";

    return (
      <div
        className="hare-stage"
        onClick={onPet}
        onMouseEnter={() => {
          hoveredRef.current = true;
          onFurHover();
        }}
        onMouseLeave={() => {
          hoveredRef.current = false;
        }}
        role="button"
        tabIndex={0}
        aria-label="Photorealistic wild agouti European rabbit. Click to pet."
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onPet();
          }
        }}
      >
        <div className={`hare-status-pill state-${rabbitState}`}>
          <span className="hare-status-dot" />
          {stateLabel}
        </div>
        {rabbitState === "done" && (
          <div className="hare-tada-pop" aria-hidden="true">
            TA-DA! ◆
          </div>
        )}
        <canvas ref={canvasRef} className="hare-canvas" />
      </div>
    );
  }
);

WildAgoutiRabbit.displayName = "WildAgoutiRabbit";

/* ============================================================================
   Memoized Workspace Sub-Components (Isolate Log / Grid / Bundle Re-Renders)
   ============================================================================ */

interface RepoPickerPanelProps {
  profileLogin: string;
  filteredRepos: GhRepo[];
  selectedNames: Set<string>;
  extracting: boolean;
  mode: DetailMode;
  usingDemo: boolean;
  costEstimate: {
    extraCalls: number;
    cachedCount: number;
    remainingAfter: number;
    status: "ok" | "tight" | "over";
  };
  onSelectAll: () => void;
  onClearAll: () => void;
  onExtractSelected: () => void;
  onTrimToFit: () => void;
  onSwitchMinimal: () => void;
  onToggleRepo: (name: string) => void;
  onHover: () => void;
}

const RepoPickerPanel: React.FC<RepoPickerPanelProps> = React.memo(
  ({
    profileLogin,
    filteredRepos,
    selectedNames,
    extracting,
    mode,
    usingDemo,
    costEstimate,
    onSelectAll,
    onClearAll,
    onExtractSelected,
    onTrimToFit,
    onSwitchMinimal,
    onToggleRepo,
    onHover,
  }) => (
    <section className="rg-panel rg-reveal">
      <div className="rg-panel-head">
        <div>
          <span className="rg-eyebrow">ARCHIVE INDEX</span>
          <h2>
            {profileLogin} <span className="rg-count">({filteredRepos.length})</span>
          </h2>
        </div>
        <div className="rg-btn-row">
          <button
            type="button"
            className="rg-btn-ghost"
            onClick={onSelectAll}
            onMouseEnter={onHover}
          >
            Select All
          </button>
          <button
            type="button"
            className="rg-btn-ghost"
            onClick={onClearAll}
            onMouseEnter={onHover}
          >
            Clear
          </button>
          <button
            type="button"
            className="rg-btn-red"
            disabled={extracting || !profileLogin}
            onClick={onExtractSelected}
            onMouseEnter={onHover}
          >
            {extracting ? "EXTRACTING…" : `EXTRACT SELECTED (${selectedNames.size})`}
          </button>
        </div>
      </div>

      <div className={`rg-cost-strip status-${costEstimate.status}`}>
        <span className="rg-cost-summary">
          Pre-flight cost: <strong>{costEstimate.extraCalls}</strong> GitHub API req(s)
          {costEstimate.cachedCount > 0 ? ` · ${costEstimate.cachedCount} TTL-cached` : ""}
          {" · "}
          {costEstimate.remainingAfter >= 0
            ? `${costEstimate.remainingAfter} remaining after batch`
            : `exceeds quota by ${Math.abs(costEstimate.remainingAfter)}`}
        </span>
        {costEstimate.status === "over" && (
          <div className="rg-cost-actions">
            <button
              type="button"
              className="rg-cost-btn"
              onClick={onTrimToFit}
              onMouseEnter={onHover}
            >
              Trim to fit
            </button>
            <button
              type="button"
              className="rg-cost-btn"
              onClick={onSwitchMinimal}
              onMouseEnter={onHover}
            >
              Switch to Minimal (0 req)
            </button>
          </div>
        )}
      </div>

      <div className="rg-repo-grid">
        {filteredRepos.map((repo, idx) => {
          const checked = selectedNames.has(repo.name);
          const reqBadge = getRepoRequestCost(profileLogin, repo, mode, usingDemo);
          return (
            <label
              key={repo.name}
              className={`rg-repo-tile ${checked ? "selected" : ""}`}
              style={{ animationDelay: `${Math.min(idx * 22, 260)}ms` }}
              onMouseEnter={onHover}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onToggleRepo(repo.name)}
              />
              <div className="rg-repo-meta">
                <div className="rg-repo-title-row">
                  <strong>{repo.name}</strong>
                  <span className={`rg-req-tag ${reqBadge.cost === 0 ? "free" : "paid"}`}>
                    {reqBadge.label}
                  </span>
                </div>
                <span>
                  {repo.language || "Unknown"} · ★ {repo.stargazers_count}
                </span>
              </div>
            </label>
          );
        })}
      </div>
    </section>
  )
);
const LogTerminalPanel: React.FC<{ logs: LogEntry[]; mode: DetailMode; isLive: boolean }> =
  React.memo(({ logs, mode, isLive }) => {
    const bodyRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      if (bodyRef.current) {
        bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
      }
    }, [logs]);

    return (
      <section className={`rg-panel rg-terminal rg-reveal ${isLive ? "is-live" : ""}`}>
        <div className="rg-terminal-bar">
          <span className="rg-terminal-title">
            <span className={`rg-term-dot ${isLive ? "live" : ""}`} />
            LIVE EXTRACTION LOG
          </span>
          <span>{mode.toUpperCase()}</span>
        </div>
        <div ref={bodyRef} className="rg-terminal-body">
          {logs.map((entry) => (
            <div key={entry.id} className={`rg-log-line ${entry.kind}`}>
              {entry.text}
            </div>
          ))}
        </div>
      </section>
    );
  });
LogTerminalPanel.displayName = "LogTerminalPanel";

interface OutputBundlePanelProps {
  previewText: string;
  isPreviewTruncated: boolean;
  stats: BundleStats | null;
  preset: PresetKey;
  copied: boolean;
  outputRef: React.RefObject<HTMLTextAreaElement | null>;
  onPresetChange: (next: PresetKey) => void;
  onCopy: () => void;
  onDownload: (ext: "md" | "txt") => void;
  onHover: () => void;
}

const OutputBundlePanel: React.FC<OutputBundlePanelProps> = React.memo(
  ({
    previewText,
    isPreviewTruncated,
    stats,
    preset,
    copied,
    outputRef,
    onPresetChange,
    onCopy,
    onDownload,
    onHover,
  }) => (
    <section className="rg-panel rg-reveal">
      <div className="rg-panel-head">
        <div>
          <span className="rg-eyebrow">DISTILLED CONTEXT</span>
          {stats && (
            <p className="rg-stats">
              {stats.repoCount} repo(s) · ~{stats.estimatedTokens.toLocaleString()} tokens ·{" "}
              {stats.charCount.toLocaleString()} chars
              {stats.secretsRedacted > 0
                ? ` · ${stats.secretsRedacted} secret(s) redacted`
                : ""}
              {isPreviewTruncated
                ? ` · preview capped at ${PREVIEW_MAX_CHARS.toLocaleString()} chars (COPY / .MD / .TXT include full payload)`
                : ""}
            </p>
          )}
        </div>

        <div className="rg-btn-row">
          <select
            className="rg-select"
            value={preset}
            onChange={(e) => onPresetChange(e.target.value as PresetKey)}
            aria-label="Prompt preset"
          >
            <option value="none">Plain Context</option>
            <option value="resume">Preset: Resume Bullets</option>
            <option value="interview">Preset: Interview Prep</option>
            <option value="roast">Preset: Brutal Roast</option>
            <option value="audit">Preset: Recruiter Audit</option>
          </select>
          <button type="button" className="rg-btn-red" onClick={onCopy} onMouseEnter={onHover}>
            {copied ? "COPIED ✓" : "COPY"}
          </button>
          <button
            type="button"
            className="rg-btn-ghost"
            onClick={() => onDownload("md")}
            onMouseEnter={onHover}
          >
            .MD
          </button>
          <button
            type="button"
            className="rg-btn-ghost"
            onClick={() => onDownload("txt")}
            onMouseEnter={onHover}
          >
            .TXT
          </button>
        </div>
      </div>

      <textarea
        ref={outputRef}
        className="rg-output"
        value={previewText}
        readOnly
        spellCheck={false}
        aria-label="Extracted Markdown context"
      />
    </section>
  )
);
OutputBundlePanel.displayName = "OutputBundlePanel";

/* ============================================================================
   Main Application Component (Zero-Credential v1.0.0 · 60 req/hr Baseline)
   ============================================================================ */

export default function App() {
  const [targetInput, setTargetInput] = useState(() => {
    if (typeof window === "undefined") return "Tamil-Mutharasan";
    return extractDeepLinkTarget(window.location.pathname) ?? "Tamil-Mutharasan";
  });
  const [mode, setMode] = useState<DetailMode>("medium");
  const [includeForks, setIncludeForks] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);

  // Live Quota + Countdown State
  const [quota, setQuota] = useState<QuotaState | null>(() => {
    try {
      const raw = localStorage.getItem(QUOTA_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as QuotaState;
        if (typeof parsed.rem === "number" && typeof parsed.lim === "number") return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  });
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [profile, setProfile] = useState<GhProfile | null>(null);
  const [discoveredRepos, setDiscoveredRepos] = useState<GhRepo[]>([]);
  const [selectedNames, setSelectedNames] = useState<Set<string>>(new Set());
  const [processedRepos, setProcessedRepos] = useState<ProcessedRepo[]>([]);
  const [lastSingleRepo, setLastSingleRepo] = useState<string | null>(null);
  const [usingDemo, setUsingDemo] = useState(false);

  const [preset, setPreset] = useState<PresetKey>("none");
  const [fullDistilledContext, setFullDistilledContext] = useState("");
  const [stats, setStats] = useState<BundleStats | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [scanning, setScanning] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [copied, setCopied] = useState(false);

  const [muted, setMuted] = useState(false);
  const [rabbitState, setRabbitState] = useState<RabbitState>("idle");
  const [actionNonce, setActionNonce] = useState(0);
  const [petNonce, setPetNonce] = useState(0);
  const [rageShakeKey, setRageShakeKey] = useState(0);
  const [rageShakeActive, setRageShakeActive] = useState(false);
  const [dockPhase, setDockPhase] = useState<DockPhase>("hero");

  const audioRef = useRef<RoyalAudioEngine | null>(null);
  const logIdRef = useRef(0);
  const outputRef = useRef<HTMLTextAreaElement | null>(null);
  const heroSlotRef = useRef<HTMLDivElement | null>(null);
  const dockWrapperRef = useRef<HTMLDivElement | null>(null);
  const dockPhaseRef = useRef<DockPhase>("hero");
  const stateTimerRef = useRef<number | null>(null);
  const shakeTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const jumpBackTimerRef = useRef<number | null>(null);
  const jumpRafRef = useRef<number | null>(null);
  const petComboRef = useRef(0);
  const watermarkRef = useRef<HTMLDivElement | null>(null);
  const seenRepoNamesRef = useRef<Set<string>>(new Set());
  const selectedNamesRef = useRef<Set<string>>(selectedNames);
  selectedNamesRef.current = selectedNames;

  const updateDockPhase = useCallback((next: DockPhase) => {
    dockPhaseRef.current = next;
    setDockPhase(next);
  }, []);

  // Live 1-second countdown ticker whenever a real GitHub reset timestamp is active
  useEffect(() => {
    const hasReal = Boolean(quota && quota.resetMs && quota.resetMs > Date.now());
    if (!hasReal) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [quota]);

  const activeResetMs = useMemo(() => {
    if (quota && quota.resetMs && quota.resetMs > nowMs) return quota.resetMs;
    return 0;
  }, [quota, nowMs]);

  const resetCountdownText = useMemo(() => {
    if (!activeResetMs) return "--:--";
    return formatCountdown(activeResetMs - nowMs);
  }, [activeResetMs, nowMs]);

  const effectiveRemaining = useMemo(() => {
    if (!quota) return 60;
    if (quota.resetMs && quota.resetMs <= nowMs) return quota.lim;
    return quota.rem;
  }, [quota, nowMs]);

  const isQuotaExhausted = useMemo(() => {
    if (!quota) return false;
    if (quota.resetMs && quota.resetMs <= nowMs) return false;
    return quota.rem <= 0;
  }, [quota, nowMs]);

  const quotaDisplay = useMemo(() => {
    if (!quota) return { text: "Quota: 60/60", tone: "normal" as const };
    const msLeft = quota.resetMs ? quota.resetMs - nowMs : 0;
    if (quota.resetMs && msLeft <= 0) {
      return { text: `Quota: ${quota.lim}/${quota.lim} · ready`, tone: "ready" as const };
    }
    const timerPart = quota.resetMs ? ` · resets in ${formatCountdown(msLeft)}` : "";
    const text = `Quota: ${quota.rem}/${quota.lim}${timerPart}`;
    if (quota.rem <= 0) return { text, tone: "empty" as const };
    if (quota.rem <= Math.max(5, Math.floor(quota.lim * 0.15))) {
      return { text, tone: "low" as const };
    }
    return { text, tone: "normal" as const };
  }, [quota, nowMs]);

  const updateQuotaFromResponse = useCallback((resp: Response) => {
    const remRaw = resp.headers.get("X-RateLimit-Remaining");
    const limRaw = resp.headers.get("X-RateLimit-Limit");
    const resetRaw = resp.headers.get("X-RateLimit-Reset");
    if (remRaw === null || limRaw === null) return;
    const next: QuotaState = {
      rem: Number(remRaw),
      lim: Number(limRaw),
      resetMs: resetRaw ? Number(resetRaw) * 1000 : 0,
    };
    setQuota(next);
    setNowMs(Date.now());
    try {
      localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }, []);

  const getAudio = useCallback(() => {
    if (!audioRef.current) audioRef.current = new RoyalAudioEngine();
    audioRef.current.muted = muted;
    return audioRef.current;
  }, [muted]);

  // Unlock Web Audio on first user interaction & clean up timers on unmount
  useEffect(() => {
    const unlock = () => audioRef.current?.unlock();
    const onVisibility = () => {
      if (document.hidden) audioRef.current?.suspend();
    };
    window.addEventListener("pointerdown", unlock, { passive: true, once: true });
    window.addEventListener("keydown", unlock, { passive: true, once: true });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (stateTimerRef.current !== null) window.clearTimeout(stateTimerRef.current);
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      if (jumpBackTimerRef.current !== null) window.clearTimeout(jumpBackTimerRef.current);
      if (jumpRafRef.current !== null) cancelAnimationFrame(jumpRafRef.current);
      audioRef.current?.dispose();
    };
  }, []);

  const getCornerRect = useCallback(() => {
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const isNarrow = vw < 720;
    const availH = Math.max(240, vh - 58);
    const size = isNarrow
      ? Math.round(Math.min(availH * 0.68, vw * 0.78, 440))
      : Math.round(Math.min(availH * 0.8, vw * 0.46, 760));
    const rightPad = 0;
    const bottomPad = isNarrow ? -6 : -12;
    return {
      left: vw - size - rightPad,
      top: vh - size - bottomPad,
      width: size,
      height: size,
      rightPad,
      bottomPad,
    };
  }, []);

  /** Zero-React-re-render direct style helpers for 60fps parabolic flight */
  const applyCornerDomStyle = useCallback(
    (target: { rightPad: number; bottomPad: number; width: number; height: number }) => {
      const el = dockWrapperRef.current;
      if (!el) return;
      el.style.position = "fixed";
      el.style.left = "";
      el.style.top = "";
      el.style.right = `${target.rightPad}px`;
      el.style.bottom = `${target.bottomPad}px`;
      el.style.width = `${target.width}px`;
      el.style.height = `${target.height}px`;
      el.style.transform = "";
      el.style.transformOrigin = "";
      el.style.zIndex = "60";
    },
    []
  );

  const clearDockDomStyle = useCallback(() => {
    const el = dockWrapperRef.current;
    if (!el) return;
    el.style.position = "";
    el.style.left = "";
    el.style.top = "";
    el.style.right = "";
    el.style.bottom = "";
    el.style.width = "";
    el.style.height = "";
    el.style.transform = "";
    el.style.transformOrigin = "";
    el.style.zIndex = "";
  }, []);

  // Keep corner-docked rabbit smoothly sized if window resizes while singing
  useEffect(() => {
    const onResize = () => {
      if (dockPhaseRef.current === "corner") {
        applyCornerDomStyle(getCornerRect());
      }
    };
    window.addEventListener("resize", onResize, { passive: true });
    return () => window.removeEventListener("resize", onResize);
  }, [getCornerRect, applyCornerDomStyle]);

  const launchJumpOut = useCallback(() => {
    if (jumpBackTimerRef.current !== null) {
      window.clearTimeout(jumpBackTimerRef.current);
      jumpBackTimerRef.current = null;
    }
    if (dockPhaseRef.current === "corner" || dockPhaseRef.current === "jumping-out") {
      return;
    }
    if (jumpRafRef.current !== null) {
      cancelAnimationFrame(jumpRafRef.current);
      jumpRafRef.current = null;
    }

    const el = dockWrapperRef.current;
    const startRect =
      dockPhaseRef.current === "jumping-back"
        ? el?.getBoundingClientRect() || heroSlotRef.current?.getBoundingClientRect()
        : heroSlotRef.current?.getBoundingClientRect();
    const target = getCornerRect();
    getAudio().playJump(true);

    if (!el || !startRect || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      updateDockPhase("corner");
      applyCornerDomStyle(target);
      return;
    }

    updateDockPhase("jumping-out");
    el.style.position = "fixed";
    el.style.right = "";
    el.style.bottom = "";
    el.style.transformOrigin = "center bottom";
    el.style.zIndex = "60";

    const t0 = performance.now();
    const duration = 680;

    const step = (now: number) => {
      const rawT = Math.min(1, (now - t0) / duration);
      // 0..10% gentle takeoff anticipation crouch, 10..85% parabolic flight, 85..100% soft settle
      let flightT = 0;
      let sx = 1;
      let sy = 1;

      if (rawT < 0.1) {
        const crouchP = rawT / 0.1;
        const crouch = Math.sin(crouchP * Math.PI) * 0.055;
        sx = 1 + crouch;
        sy = 1 - crouch;
        flightT = 0;
      } else if (rawT <= 0.85) {
        flightT = (rawT - 0.1) / 0.75;
        const stretch = Math.sin(flightT * Math.PI) * 0.035;
        sx = 1 - stretch * 0.6;
        sy = 1 + stretch;
      } else {
        flightT = 1;
        const landP = (rawT - 0.85) / 0.15;
        const squash = Math.sin(landP * Math.PI) * 0.05;
        sx = 1 + squash;
        sy = 1 - squash;
      }

      const ease =
        flightT < 0.5
          ? 4 * flightT * flightT * flightT
          : 1 - Math.pow(-2 * flightT + 2, 3) / 2;

      const arcY = -128 * Math.sin(flightT * Math.PI);
      const tilt = Math.sin(flightT * Math.PI) * 7.5;

      const left = startRect.left + (target.left - startRect.left) * ease;
      const top = startRect.top + (target.top - startRect.top) * ease + arcY;
      const width = startRect.width + (target.width - startRect.width) * ease;
      const height = startRect.height + (target.height - startRect.height) * ease;

      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
      el.style.transform = `rotate(${tilt.toFixed(2)}deg) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;

      if (rawT < 1) {
        jumpRafRef.current = requestAnimationFrame(step);
      } else {
        jumpRafRef.current = null;
        updateDockPhase("corner");
        applyCornerDomStyle(target);
      }
    };
    jumpRafRef.current = requestAnimationFrame(step);
  }, [getCornerRect, getAudio, updateDockPhase, applyCornerDomStyle]);

  const launchJumpBack = useCallback((preserveState = false) => {
    if (dockPhaseRef.current === "hero") {
      if (!preserveState) setRabbitState("idle");
      return;
    }
    if (jumpRafRef.current !== null) {
      cancelAnimationFrame(jumpRafRef.current);
      jumpRafRef.current = null;
    }

    const el = dockWrapperRef.current;
    const startRect = el?.getBoundingClientRect() || getCornerRect();
    const initialEnd = heroSlotRef.current?.getBoundingClientRect();
    getAudio().playJump(false);

    if (!el || !initialEnd || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      updateDockPhase("hero");
      clearDockDomStyle();
      if (!preserveState) setRabbitState("idle");
      return;
    }

    updateDockPhase("jumping-back");
    el.style.position = "fixed";
    el.style.right = "";
    el.style.bottom = "";
    el.style.transformOrigin = "center bottom";
    el.style.zIndex = "60";

    const t0 = performance.now();
    const duration = 700;

    const step = (now: number) => {
      const endRect = heroSlotRef.current?.getBoundingClientRect() || initialEnd;
      const rawT = Math.min(1, (now - t0) / duration);
      let flightT = 0;
      let sx = 1;
      let sy = 1;

      if (rawT < 0.1) {
        const crouchP = rawT / 0.1;
        const crouch = Math.sin(crouchP * Math.PI) * 0.05;
        sx = 1 + crouch;
        sy = 1 - crouch;
        flightT = 0;
      } else if (rawT <= 0.86) {
        flightT = (rawT - 0.1) / 0.76;
        const stretch = Math.sin(flightT * Math.PI) * 0.035;
        sx = 1 - stretch * 0.6;
        sy = 1 + stretch;
      } else {
        flightT = 1;
        const landP = (rawT - 0.86) / 0.14;
        const squash = Math.sin(landP * Math.PI) * 0.04;
        sx = 1 + squash;
        sy = 1 - squash;
      }

      const ease =
        flightT < 0.5
          ? 4 * flightT * flightT * flightT
          : 1 - Math.pow(-2 * flightT + 2, 3) / 2;

      const arcY = -132 * Math.sin(flightT * Math.PI);
      const tilt = -Math.sin(flightT * Math.PI) * 7.5;

      const left = startRect.left + (endRect.left - startRect.left) * ease;
      const top = startRect.top + (endRect.top - startRect.top) * ease + arcY;
      const width = startRect.width + (endRect.width - startRect.width) * ease;
      const height = startRect.height + (endRect.height - startRect.height) * ease;

      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
      el.style.transform = `rotate(${tilt.toFixed(2)}deg) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;

      if (rawT < 1) {
        jumpRafRef.current = requestAnimationFrame(step);
      } else {
        jumpRafRef.current = null;
        updateDockPhase("hero");
        clearDockDomStyle();
        if (!preserveState) setRabbitState("idle");
      }
    };
    jumpRafRef.current = requestAnimationFrame(step);
  }, [getCornerRect, getAudio, updateDockPhase, clearDockDomStyle]);

  const setTransientRabbitState = useCallback((next: RabbitState, durationMs: number) => {
    if (stateTimerRef.current !== null) window.clearTimeout(stateTimerRef.current);
    setRabbitState(next);
    setActionNonce((n) => n + 1);
    stateTimerRef.current = window.setTimeout(() => {
      setRabbitState((curr) => (curr === next ? "idle" : curr));
    }, durationMs);
  }, []);

  const pushLog = useCallback((kind: LogEntry["kind"], text: string) => {
    setLogs((prev) => {
      const next = [...prev, { id: ++logIdRef.current, kind, text }];
      return next.length > 140 ? next.slice(next.length - 140) : next;
    });
  }, []);

  const triggerExhaustedGag = useCallback(() => {
    setNowMs(Date.now());
    getAudio().playRage();
    setTransientRabbitState("exhausted", 3300);
    // Replay crisp screen-shake on non-fixed containers without breaking position: fixed
    if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    setRageShakeActive(true);
    setRageShakeKey((k) => k + 1);
    shakeTimerRef.current = window.setTimeout(() => {
      setRageShakeActive(false);
    }, 520);
  }, [getAudio, setTransientRabbitState]);

  const handlePetRabbit = useCallback(() => {
    setPetNonce((n) => n + 1);
    getAudio().playHareHappy(petComboRef.current++);
    if (rabbitState === "processing" || rabbitState === "done") return;
    setTransientRabbitState("happy", 1150);
  }, [rabbitState, getAudio, setTransientRabbitState]);

  const handleHoverAudio = useCallback(() => {
    getAudio().playHover();
  }, [getAudio]);

  const handleFurHover = useCallback(() => {
    getAudio().playFurBrush();
  }, [getAudio]);

  const parseTarget = (raw: string): { user: string; repo: string | null } | null => {
    const cleaned = raw
      .trim()
      .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
      .replace(/^\/+|\/+$/g, "");
    const parts = cleaned.split("/").filter(Boolean);
    if (parts.length === 0) return null;
    const repo = parts[1] ? parts[1].replace(/\.git$/i, "") : null;
    return { user: parts[0], repo: repo || null };
  };

  /** Upfront zero-request Quota Predictor shown inside the command bar before clicking SCAN */
  const scanPredictor = useMemo(() => {
    const target = parseTarget(targetInput);
    const lim = quota?.lim ?? 60;
    if (isQuotaExhausted) {
      return {
        tone: "over" as const,
        headline: `0/${lim} left · QUOTA EXHAUSTED`,
        detail: `resets in ${resetCountdownText} · use ◆ Demo Run (0 req)`,
      };
    }
    if (!target) {
      return {
        tone: "ok" as const,
        headline: `Enter a GitHub handle or user/repo`,
        detail: `${effectiveRemaining}/${lim} req available`,
      };
    }

    if (target.repo) {
      const repoUrl = `${API}/repos/${target.user}/${target.repo}`;
      const cachedRepo = readCacheEntry<GhRepo>(repoUrl);
      const repoCached = Boolean(cachedRepo && Date.now() - cachedRepo.ts < FRESH_TTL_MS);
      const branch = cachedRepo?.data?.default_branch || "main";
      const treeCached =
        mode === "minimal" ||
        isUrlFreshCached(`${API}/repos/${target.user}/${target.repo}/git/trees/${branch}?recursive=1`);
      const treeExtra = mode === "minimal" || treeCached ? 0 : 1;
      const predicted = (repoCached ? 0 : 1) + treeExtra;
      const after = effectiveRemaining - predicted;
      const tone: "ok" | "tight" | "over" =
        after < 0 ? "over" : after <= 5 ? "tight" : "ok";
      return {
        tone,
        headline:
          predicted === 0
            ? `~0 req (TTL-cached)`
            : `~${predicted} req for ${target.user}/${target.repo}`,
        detail:
          after >= 0
            ? `${after}/${lim} left after · ${mode === "minimal" ? "README only" : "includes tree"}`
            : `exceeds quota by ${Math.abs(after)} · resets in ${resetCountdownText}`,
      };
    }

    const profCached = isUrlFreshCached(`${API}/users/${target.user}`);

    const reposCached = isUrlFreshCached(
      `${API}/users/${target.user}/repos?per_page=100&sort=updated&page=1`
    );
    const scanCalls = (profCached ? 0 : 1) + (reposCached ? 0 : 1);
    const after = effectiveRemaining - scanCalls;
    const tone: "ok" | "tight" | "over" =
      after < 0 ? "over" : after <= 5 ? "tight" : "ok";
    const extractNote =
      mode === "minimal"
        ? "extract: 0 req/repo"
        : `extract: +1 req/repo (${mode})`;
    return {
      tone,
      headline:
        scanCalls === 0
          ? `0 req scan (TTL-cached)`
          : `~${scanCalls} req scan`,
      detail:
        after >= 0
          ? `${extractNote} · ${after}/${lim} left after`
          : `exceeds quota by ${Math.abs(after)} · resets in ${resetCountdownText}`,
    };
  }, [targetInput, mode, quota, effectiveRemaining, isQuotaExhausted, resetCountdownText]);

  /** Zero-credential headers for v1.0.0 60 req/hr baseline (O(1) memory + localStorage TTL) */
  const fetchJson = useCallback(
    async <T,>(url: string): Promise<T | null> => {
      const cached = readCacheEntry<T>(url);
      if (cached && Date.now() - cached.ts < FRESH_TTL_MS) {
        return cached.data;
      }

      const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
      if (cached?.etag) {
        headers["If-None-Match"] = cached.etag;
      }

      const resp = await fetch(url, { headers });
      updateQuotaFromResponse(resp);

      if (resp.status === 304 && cached) {
        writeCacheEntry(url, { ...cached, ts: Date.now() });
        return cached.data;
      }

      if (!resp.ok) {
        if (resp.status === 404 || resp.status === 409) return null;
        if (resp.status === 403 || resp.status === 429) {
          if (cached && cached.data !== undefined) return cached.data;
          if (url.includes("/git/trees/")) return null;
          const resetRaw = resp.headers.get("X-RateLimit-Reset");
          let waitMsg = "";
          if (resetRaw) {
            const mins = Math.max(1, Math.ceil((Number(resetRaw) * 1000 - Date.now()) / 60000));
            waitMsg = ` (resets in ~${mins}m)`;
          }
          throw new Error(
            `GitHub rate limit hit (${resp.status})${waitMsg}. Use Demo Run or wait for reset.`
          );
        }
        throw new Error(`HTTP ${resp.status}`);
      }

      const data = (await resp.json()) as T;
      const entry: CachedEtagEntry<T> = {
        ts: Date.now(),
        etag: resp.headers.get("ETag") || cached?.etag || null,
        data,
      };
      writeCacheEntry(url, entry);
      return data;
    },
    [updateQuotaFromResponse]
  );

  const fetchText = async (url: string): Promise<string | null> => {
    try {
      const resp = await fetch(url);
      if (!resp.ok) return null;
      return resp.text();
    } catch {
      return null;
    }
  };

  const fetchReadme = async (user: string, repo: string, branch: string): Promise<string | null> => {
    for (const name of README_NAMES) {
      const txt = await fetchText(`${RAW}/${user}/${repo}/${branch}/${name}`);
      if (txt) return txt;
    }
    return null;
  };

  const filteredRepos = useMemo(() => {
    return discoveredRepos.filter((r) => {
      if (lastSingleRepo) return r.name.toLowerCase() === lastSingleRepo.toLowerCase();
      if (!includeForks && r.fork) return false;
      if (!includeArchived && r.archived) return false;
      return true;
    });
  }, [discoveredRepos, lastSingleRepo, includeForks, includeArchived]);

  // Preserve manual repo unchecks when toggling Forks / Archived
  useEffect(() => {
    const visibleNames = new Set(filteredRepos.map((r) => r.name));
    setSelectedNames((prev) => {
      const next = new Set<string>();
      for (const name of prev) {
        if (visibleNames.has(name)) next.add(name);
      }
      for (const name of visibleNames) {
        if (!seenRepoNamesRef.current.has(name)) {
          next.add(name);
          seenRepoNamesRef.current.add(name);
        }
      }
      return next;
    });
  }, [filteredRepos]);

  // Pre-flight zero-request cost calculator
  const costEstimate = useMemo(() => {
    const owner = profile?.login || "";
    let extraCalls = 0;
    let cachedCount = 0;
    for (const repo of filteredRepos) {
      if (!selectedNames.has(repo.name)) continue;
      const { cost, label } = getRepoRequestCost(owner, repo, mode, usingDemo);
      extraCalls += cost;
      if (label === "cached") cachedCount++;
    }
    const remainingAfter = effectiveRemaining - extraCalls;
    const status: "ok" | "tight" | "over" =
      extraCalls === 0
        ? "ok"
        : remainingAfter < 0
        ? "over"
        : remainingAfter <= 5
        ? "tight"
        : "ok";
    return { extraCalls, cachedCount, remainingAfter, status };
  }, [profile, filteredRepos, selectedNames, mode, usingDemo, effectiveRemaining]);

  const handleTrimToFit = useCallback(() => {
    const owner = profile?.login || "";
    const budget = Math.max(0, effectiveRemaining);
    const chosen = filteredRepos.filter((r) => selectedNames.has(r.name));
    const freeRepos: GhRepo[] = [];
    const paidRepos: GhRepo[] = [];

    for (const repo of chosen) {
      const { cost } = getRepoRequestCost(owner, repo, mode, usingDemo);
      if (cost === 0) freeRepos.push(repo);
      else paidRepos.push(repo);
    }

    // Keep highest-star, then largest repos until budget is filled
    paidRepos.sort((a, b) => b.stargazers_count - a.stargazers_count || b.size - a.size);
    const kept = new Set<string>([
      ...freeRepos.map((r) => r.name),
      ...paidRepos.slice(0, budget).map((r) => r.name),
    ]);

    const dropped = chosen.length - kept.size;
    setSelectedNames(kept);
    getAudio().playToggle(true);
    pushLog(
      "info",
      `> trimmed ${dropped} repo(s) to fit ${budget} remaining request(s).`
    );
  }, [profile, effectiveRemaining, filteredRepos, selectedNames, mode, usingDemo, getAudio, pushLog]);

  useEffect(() => {
    if (profile && processedRepos.length > 0) {
      const { markdown, stats: nextStats } = buildMarkdownBundle(profile, processedRepos, preset);
      setFullDistilledContext(markdown);
      setStats(nextStats);
    }
  }, [preset, profile, processedRepos]);

  /* --- Core Extraction Runner --- */
  const runExtraction = useCallback(
    async (prof: GhProfile, targets: GhRepo[], isDemoMode: boolean, isChainedFromScan = false) => {
      if (targets.length === 0) {
        getAudio().playError();
        pushLog("warn", "! select at least one repository");
        if (isChainedFromScan) launchJumpBack();
        return;
      }

      if (!isDemoMode && mode !== "minimal" && isQuotaExhausted) {
        const wait = quota?.resetMs ? formatCountdown(quota.resetMs - Date.now()) : "soon";
        pushLog(
          "err",
          `✗ quota exhausted (0/${quota?.lim ?? 60}, resets in ${wait}) — rabbit is furious! Switch to Minimal or use Demo Run.`
        );
        if (isChainedFromScan) launchJumpBack();
        triggerExhaustedGag();
        return;
      }

      if (stateTimerRef.current !== null) window.clearTimeout(stateTimerRef.current);
      setExtracting(true);
      setRabbitState("processing");
      if (!isChainedFromScan) {
        launchJumpOut();
        getAudio().playScanStart();
        getAudio().startSinging();
      }
      pushLog("info", `> extracting ${targets.length} repo(s) in [${mode}] mode...`);

      const results: Array<ProcessedRepo | null> = new Array(targets.length).fill(null);

      if (isDemoMode) {
        const delays = [720, 780, 840];
        for (let i = 0; i < targets.length; i++) {
          const repo = targets[i];
          await new Promise((r) => setTimeout(r, delays[i % delays.length]));
          const base = DEMO_PROCESSED[repo.name];
          if (base) {
            const adapted: ProcessedRepo = {
              ...base,
              treeAscii: mode === "minimal" ? null : base.treeAscii,
              skeletons: mode === "minimal" ? {} : base.skeletons,
            };
            results[i] = adapted;
            const redactTag =
              adapted.secretsRedacted > 0
                ? ` · redacted ${adapted.secretsRedacted} secret(s)`
                : "";
            pushLog(
              "ok",
              `✓ ${repo.name} (${142 + i * 118} ms) — ${adapted.totalFiles} files${redactTag}`
            );
            getAudio().playRepoStep(i);
          }
        }
      } else {
        const wantTree = mode !== "minimal";
        const maxSkel = mode === "detailed" ? 8 : mode === "medium" ? 4 : 0;
        let nextIdx = 0;
        let doneCount = 0;

        const worker = async () => {
          while (nextIdx < targets.length) {
            const idx = nextIdx++;
            const repo = targets[idx];
            const t0 = performance.now();
            try {
              const branch = repo.default_branch || "main";
              const treeResp =
                wantTree && (repo.size ?? 1) > 0
                  ? await fetchJson<{ tree?: GitTreeItem[] }>(getTreeUrl(prof.login, repo))
                  : null;
              const rawReadme = await fetchReadme(prof.login, repo.name, branch);
              const manifests: Record<string, string> = {};
              const skeletons: Record<string, string[]> = {};
              const extensions: Record<string, { count: number; bytes: number }> = {};
              let totalFiles = 0;
              let totalBytes = 0;
              let treeAscii: string | null = null;
              let secretsRedacted = 0;
              const flags = {
                hasTests: false,
                hasCi: false,
                hasDocker: false,
                hasDocs: false,
                hasDemo: Boolean(repo.homepage && repo.homepage.trim()),
              };

              if (treeResp && Array.isArray(treeResp.tree)) {
                const kept: GitTreeItem[] = [];
                for (const item of treeResp.tree) {
                  const lower = item.path.toLowerCase();
                  if (lower.includes("test/") || lower.startsWith("tests/")) flags.hasTests = true;
                  if (lower.startsWith(".github/workflows/")) flags.hasCi = true;
                  if (lower.endsWith("dockerfile")) flags.hasDocker = true;
                  if (lower.startsWith("docs/")) flags.hasDocs = true;
                  if (item.type !== "blob") continue;
                  if (
                    IGNORED_DIRS.some((d) => lower.startsWith(d) || lower.includes(`/${d}`)) ||
                    IGNORED_EXTS.some((ext) => lower.endsWith(ext))
                  ) {
                    continue;
                  }
                  const sz = item.size || 0;
                  totalFiles++;
                  totalBytes += sz;
                  const fname = lower.split("/").pop() || lower;
                  const dot = fname.lastIndexOf(".");
                  const ext = dot > 0 ? fname.slice(dot) : "(no ext)";
                  if (!extensions[ext]) extensions[ext] = { count: 0, bytes: 0 };
                  extensions[ext].count++;
                  extensions[ext].bytes += sz;
                  kept.push(item);
                }

                const maxEntries = mode === "detailed" ? 80 : 36;
                const treeLines = [
                  `${repo.name}/ (${formatBytes(totalBytes)} total across ${totalFiles} files)`,
                  ...kept
                    .slice(0, maxEntries)
                    .map((it) => `├── ${it.path} (${formatBytes(it.size || 0)})`),
                ];
                if (kept.length > maxEntries) treeLines.push(`... [capped at ${maxEntries} entries]`);
                treeAscii = treeLines.join("\n");

                const manifestPaths = kept
                  .map((i) => i.path)
                  .filter((p) => {
                    const parts = p.split("/");
                    const fname = parts[parts.length - 1];
                    return (
                      (parts.length <= 3 && MANIFEST_NAMES.has(fname)) ||
                      p.startsWith(".github/workflows/")
                    );
                  })
                  .slice(0, 10);

                await Promise.all(
                  manifestPaths.map(async (p) => {
                    const txt = await fetchText(`${RAW}/${prof.login}/${repo.name}/${branch}/${p}`);
                    if (txt) manifests[p] = txt;
                  })
                );

                if (maxSkel > 0) {
                  const srcPaths = kept
                    .map((i) => i.path)
                    .filter((p) => SOURCE_EXTS.some((ext) => p.toLowerCase().endsWith(ext)))
                    .slice(0, maxSkel);

                  await Promise.all(
                    srcPaths.map(async (p) => {
                      const txt = await fetchText(`${RAW}/${prof.login}/${repo.name}/${branch}/${p}`);
                      if (txt && txt.length < 220_000) {
                        const sigs = extractSkeletonLines(p, txt, 28);
                        if (sigs.length > 0) skeletons[p] = sigs;
                      }
                    })
                  );
                }
              }

              const { tools, dependencies } = parseManifestDeps(manifests);
              let cleanedReadme: string | null = null;
              if (rawReadme) {
                const { clean, count } = redactSecrets(rawReadme);
                secretsRedacted += count;
                cleanedReadme = cleanReadmeAllowlist(clean);
              }

              results[idx] = {
                meta: repo,
                treeAscii,
                totalFiles,
                totalBytes,
                extensions,
                flags,
                tools,
                dependencies,
                skeletons,
                readme: cleanedReadme,
                secretsRedacted,
              };

              const ms = Math.round(performance.now() - t0);
              const redactTag =
                secretsRedacted > 0 ? ` · redacted ${secretsRedacted} secret(s)` : "";
              pushLog("ok", `✓ ${repo.name} (${ms} ms) — ${totalFiles} files${redactTag}`);
              getAudio().playRepoStep(doneCount++);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              pushLog("err", `✗ ${repo.name} failed: ${msg}`);
              getAudio().playError();
            }
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker())
        );
      }

      getAudio().stopSinging();
      const valid = results.filter((r): r is ProcessedRepo => r !== null);
      setProcessedRepos(valid);
      if (valid.length > 0) {
        const { markdown, stats: nextStats } = buildMarkdownBundle(prof, valid, preset);
        setFullDistilledContext(markdown);
        setStats(nextStats);
        getAudio().playTaDa();
        setRabbitState("done");
        jumpBackTimerRef.current = window.setTimeout(() => {
          launchJumpBack();
        }, 1350);
      } else {
        launchJumpBack();
      }
      setExtracting(false);
    },
    [
      mode,
      preset,
      isQuotaExhausted,
      quota,
      fetchJson,
      getAudio,
      pushLog,
      triggerExhaustedGag,
      launchJumpOut,
      launchJumpBack,
    ]
  );

  /* --- Staged Single-Repo Demo Run (Tamil-Mutharasan/Kryon) --- */
  const handleDemoRun = useCallback(async () => {
    getAudio().playButtonClick(1.1);
    seenRepoNamesRef.current = new Set();
    setTargetInput("Tamil-Mutharasan/Kryon");
    setUsingDemo(true);
    setLastSingleRepo("Kryon");
    setProfile(DEMO_PROFILE);
    setDiscoveredRepos(DEMO_REPOS);
    setLogs([]);
    setFullDistilledContext("");
    setStats(null);

    pushLog("info", "> demo run: loading Tamil-Mutharasan/Kryon...");
    await runExtraction(DEMO_PROFILE, DEMO_REPOS, true);
  }, [getAudio, pushLog, runExtraction]);

  /* --- Live GitHub Scan --- */
  const handleScan = useCallback(async () => {
    const target = parseTarget(targetInput);
    if (!target) {
      getAudio().playError();
      return;
    }

    // Pre-flight quota guard: trigger red-eye/teeth gag without burning a failing request
    if (isQuotaExhausted) {
      const wait = quota?.resetMs ? formatCountdown(quota.resetMs - Date.now()) : "soon";
      pushLog(
        "err",
        `! quota exhausted (0/${quota?.lim ?? 60} · resets in ${wait}) — rabbit is furious! Use Demo Run or wait for reset.`
      );
      triggerExhaustedGag();
      return;
    }

    getAudio().playButtonClick(1.0);
    getAudio().playScanStart();
    getAudio().startSinging();
    setScanning(true);
    setUsingDemo(false);
    setRabbitState("processing");
    launchJumpOut();
    setFullDistilledContext("");
    setStats(null);
    setLogs([]);
    setLastSingleRepo(target.repo);

    try {
      if (target.repo) {
        pushLog("info", `> fetching repo ${target.user}/${target.repo}...`);
        const single = await fetchJson<GhRepo>(`${API}/repos/${target.user}/${target.repo}`);
        if (!single) throw new Error(`Repo ${target.user}/${target.repo} not found.`);
        const ownerLogin = single.owner?.login || target.user;
        const ownerProf: GhProfile = {
          login: ownerLogin,
          name: ownerLogin,
          bio: null,
          location: null,
          blog: null,
          company: null,
          twitter_username: null,
          html_url: single.owner?.html_url || `https://github.com/${ownerLogin}`,
          public_repos: 1,
          public_gists: 0,
          followers: 0,
          following: 0,
        };
        seenRepoNamesRef.current = new Set();
        setProfile(ownerProf);
        setDiscoveredRepos([single]);
        pushLog("ok", `✓ loaded ${single.full_name}`);
        getAudio().playRepoStep(0);
        await runExtraction(ownerProf, [single], false, true);
      } else {
        pushLog("info", `> fetching profile @${target.user}...`);
        const prof = await fetchJson<GhProfile>(`${API}/users/${target.user}`);
        if (!prof) throw new Error(`User @${target.user} not found.`);
        setProfile(prof);

        const allRepos: GhRepo[] = [];
        let page = 1;
        while (page <= 3) {
          const batch = await fetchJson<GhRepo[]>(
            `${API}/users/${target.user}/repos?per_page=100&sort=updated&page=${page}`
          );
          if (!batch || batch.length === 0) break;
          allRepos.push(...batch);
          if (batch.length < 100) break;
          page++;
        }
        seenRepoNamesRef.current = new Set();
        setDiscoveredRepos(allRepos);
        pushLog("ok", `✓ found ${allRepos.length} public repo(s) for @${target.user}`);
        getAudio().playRepoStep(0);

        getAudio().stopSinging();
        getAudio().playTaDa();
        setRabbitState("done");
        jumpBackTimerRef.current = window.setTimeout(() => {
          launchJumpBack();
        }, 1350);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushLog("err", `✗ ${msg}`);
      getAudio().stopSinging();
      if (/rate limit hit/i.test(msg)) {
        triggerExhaustedGag();
        launchJumpBack(true);
      } else {
        getAudio().playError();
        launchJumpBack();
      }
    } finally {
      setScanning(false);
    }
  }, [
    targetInput,
    isQuotaExhausted,
    quota,
    fetchJson,
    getAudio,
    pushLog,
    runExtraction,
    triggerExhaustedGag,
    launchJumpOut,
    launchJumpBack,
  ]);

  const toggleRepo = useCallback(
    (name: string) => {
      const turningOn = !selectedNamesRef.current.has(name);
      getAudio().playToggle(turningOn);
      setSelectedNames((prev) => {
        const next = new Set(prev);
        if (turningOn) next.add(name);
        else next.delete(name);
        return next;
      });
    },
    [getAudio]
  );

  const handleSelectAll = useCallback(() => {
    getAudio().playToggle(true);
    setSelectedNames(new Set(filteredRepos.map((r) => r.name)));
  }, [filteredRepos, getAudio]);

  const handleClearAll = useCallback(() => {
    getAudio().playToggle(false);
    setSelectedNames(new Set());
  }, [getAudio]);

  const handleExtractSelected = useCallback(() => {
    if (!profile) return;
    getAudio().playButtonClick(1.1);
    const chosen = filteredRepos.filter((r) => selectedNamesRef.current.has(r.name));
    runExtraction(profile, chosen, usingDemo);
  }, [profile, filteredRepos, usingDemo, getAudio, runExtraction]);

  const handleSwitchMinimal = useCallback(() => {
    setMode("minimal");
    getAudio().playModeTick("minimal");
  }, [getAudio]);

  const handlePresetChange = useCallback(
    (next: PresetKey) => {
      setPreset(next);
      getAudio().playButtonClick(1.12);
    },
    [getAudio]
  );

  const handleCopy = useCallback(async () => {
    if (!fullDistilledContext) return;
    const ok = await copyTextToClipboard(fullDistilledContext, outputRef.current);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
    if (ok) {
      getAudio().playConfirm();
      setTransientRabbitState("happy", 1100);
      setCopied(true);
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 1400);
    } else {
      getAudio().playError();
      setCopied(false);
      pushLog("warn", "! clipboard blocked by browser — output selected, press Ctrl+C / Cmd+C");
    }
  }, [fullDistilledContext, getAudio, setTransientRabbitState, pushLog]);

  const downloadFile = useCallback(
    (ext: "md" | "txt") => {
      if (!fullDistilledContext) return;
      getAudio().playConfirm();
      const blob = new Blob([fullDistilledContext], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${profile?.login || "redgit"}_context.${ext}`;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [fullDistilledContext, profile, getAudio]
  );

  const isPreviewTruncated = fullDistilledContext.length > PREVIEW_MAX_CHARS;
  const previewText = useMemo(
    () =>
      isPreviewTruncated
        ? `${fullDistilledContext.slice(0, PREVIEW_MAX_CHARS)}\n\n[...preview truncated for browser responsiveness — COPY, .MD, and .TXT include all ${fullDistilledContext.length.toLocaleString()} chars...]`
        : fullDistilledContext,
    [fullDistilledContext, isPreviewTruncated]
  );

  const modeIndex = mode === "minimal" ? 0 : mode === "medium" ? 1 : 2;
  const shakeClass = rageShakeActive ? `rg-shake-pulse-${rageShakeKey % 2}` : "";

  return (
    <div className="rg-root">
      <div
        className={`rg-rage-vignette ${rabbitState === "exhausted" ? "active" : ""}`}
        aria-hidden="true"
      />
      {rabbitState === "exhausted" && (
        <div
          key={`rage-banner-${actionNonce}`}
          className="rg-rage-banner"
          role="alert"
          aria-live="assertive"
        >
          <div className="rg-rage-kicker">
            <span className="rg-rage-kicker-dot" />
            GITHUB RATE LIMIT HIT · 0/{quota?.lim ?? 60}
          </div>
          <div className="rg-rage-title">
            <span>QUOTA</span>
            <span className="rg-rage-title-red">EXHAUSTED</span>
          </div>
          <div className="rg-rage-timer-row">
            <span className="rg-rage-timer-label">RESETS IN</span>
            <span className="rg-rage-timer-clock">{resetCountdownText}</span>
          </div>
          <p className="rg-rage-sub">
            Zero-token 60 req/hr window depleted · Use ◆ Demo Run or wait for reset
          </p>
        </div>
      )}

      {/* =====================================================================
          1. SLEEK HALF-RED / HALF-WHITE OBSIDIAN HEADER (100vw, 58px)
          ===================================================================== */}
      <header className={`rg-header ${shakeClass}`}>
        <div className="rg-header-left">
          <div className="rg-wordmark" aria-label="redgit">
            <span className="rg-red">red</span>
            <span className="rg-white">git</span>
          </div>
          <span className="rg-tagline">Client-Side GitHub Context Extractor</span>
        </div>

        <div className="rg-header-right">
          <span className={`rg-pill rg-quota quota-${quotaDisplay.tone}`}>
            {quotaDisplay.text}
          </span>
          <span className="rg-pill rg-wasm">RUST WASM</span>
          <button
            type="button"
            className={`rg-sound-btn ${muted ? "muted" : ""}`}
            onClick={() => {
              const nextMuted = !muted;
              setMuted(nextMuted);
              if (nextMuted) {
                audioRef.current?.stopSinging();
              } else {
                if (!audioRef.current) audioRef.current = new RoyalAudioEngine();
                audioRef.current.muted = false;
                audioRef.current.playToggle(true);
                if (extracting || scanning) {
                  audioRef.current.startSinging();
                }
              }
            }}
            onMouseEnter={() => getAudio().playHover()}
          >
            {muted ? "✕ SOUND OFF" : "◆ SOUND ON"}
          </button>
        </div>
      </header>

      {/* =====================================================================
          2. FULL-BLEED ROYAL CRIMSON HERO (SEAMLESS OBSIDIAN BLEND)
          ===================================================================== */}
      <section className="rg-hero">
        <div className="rg-hero-ambient" aria-hidden="true" />
        <div ref={watermarkRef} className="rg-watermark" aria-hidden="true">
          <span>REDGIT</span>
        </div>

        <aside className="rg-side-rail" aria-hidden="true">
          <span>◆</span>
          <p>RUST WASM · SECRET SCRUBBER · CODE SKELETONS · ZERO SERVER</p>
          <span>◆</span>
        </aside>

        <div className="rg-hero-grid">
          {/* Left Hero Column (42%) */}
          <div className={`rg-hero-left ${shakeClass}`}>
            <h1 className="rg-display">
              <span className="rg-white rg-disp-line rg-disp-1">EXTRACT</span>
              <span className="rg-crimson-pop rg-disp-line rg-disp-2">PURE</span>
              <span className="rg-white rg-disp-line rg-disp-3">CONTEXT</span>
            </h1>

            <p className="rg-lead">Zero server. Zero LLM middleman. Pure signal on your silicon.</p>
            <p className="rg-desc">
              Sweep any public GitHub profile or repository directly in your browser. Redgit strips
              HTML bloat, redacts leaked secrets, and distills exact file trees, nested manifests,
              and code skeletons in milliseconds — zero tokens required.
            </p>

            {/* Sleek Obsidian Command Bar */}
            <div className="rg-console">
              <div className="rg-input-row">
                <input
                  type="text"
                  value={targetInput}
                  onChange={(e) => {
                    setTargetInput(e.target.value);
                    getAudio().playKeyTick();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleScan();
                  }}
                  placeholder="github.com/username or username/repo"
                  aria-label="GitHub username or repository URL"
                />
                <button
                  type="button"
                  className={`rg-btn-scan ${scanning || extracting ? "is-busy" : ""}`}
                  disabled={scanning || extracting}
                  onClick={handleScan}
                  onMouseEnter={() => getAudio().playHover()}
                >
                  {scanning ? "SCANNING…" : "SCAN"}
                </button>
              </div>

              <div className="rg-controls-row">
                <div className="rg-segmented" role="group" aria-label="Extraction detail mode">
                  <span
                    className="rg-seg-slider"
                    style={{ transform: `translate3d(${modeIndex * 100}%, 0, 0)` }}
                    aria-hidden="true"
                  />
                  {(["minimal", "medium", "detailed"] as DetailMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`rg-seg-btn ${mode === m ? "active" : ""}`}
                      onClick={() => {
                        setMode(m);
                        getAudio().playModeTick(m);
                      }}
                      onMouseEnter={() => getAudio().playHover()}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                <label className="rg-check" onMouseEnter={() => getAudio().playHover()}>
                  <input
                    type="checkbox"
                    checked={includeForks}
                    onChange={(e) => {
                      setIncludeForks(e.target.checked);
                      getAudio().playToggle(e.target.checked);
                    }}
                  />
                  <span>Forks</span>
                </label>

                <label className="rg-check" onMouseEnter={() => getAudio().playHover()}>
                  <input
                    type="checkbox"
                    checked={includeArchived}
                    onChange={(e) => {
                      setIncludeArchived(e.target.checked);
                      getAudio().playToggle(e.target.checked);
                    }}
                  />
                  <span>Archived</span>
                </label>

                <button
                  type="button"
                  className="rg-demo-btn"
                  disabled={scanning || extracting}
                  onClick={handleDemoRun}
                  onMouseEnter={() => getAudio().playHover()}
                >
                  ◆ Demo Run
                </button>
              </div>

              <div className={`rg-predictor tone-${scanPredictor.tone}`}>
                <span className="rg-pred-dot" />
                <span className="rg-pred-label">PREDICTOR</span>
                <strong className="rg-pred-main">{scanPredictor.headline}</strong>
                <span className="rg-pred-sep">·</span>
                <span className="rg-pred-detail">{scanPredictor.detail}</span>
              </div>
            </div>
          </div>

          {/* Right Hero Column (57% — Procedural Wild Agouti European Rabbit) */}
          <div className="rg-hero-right">
            <div ref={heroSlotRef} className="hare-hero-slot">
              <div ref={dockWrapperRef} className={`hare-dock-wrapper phase-${dockPhase}`}>
                {dockPhase !== "hero" && (
                  <div className="hare-corner-glow" aria-hidden="true" />
                )}
                <WildAgoutiRabbit
                  rabbitState={rabbitState}
                  dockPhase={dockPhase}
                  actionNonce={actionNonce}
                  petNonce={petNonce}
                  onPet={handlePetRabbit}
                  onFurHover={handleFurHover}
                  watermarkRef={watermarkRef}
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          3. FULL-WIDTH OBSIDIAN VELVET WORKSPACE (100vw)
          ===================================================================== */}
      <main className={`rg-workspace ${shakeClass}`}>
        {discoveredRepos.length > 0 && (
          <RepoPickerPanel
            profileLogin={profile?.login || ""}
            filteredRepos={filteredRepos}
            selectedNames={selectedNames}
            extracting={extracting}
            mode={mode}
            usingDemo={usingDemo}
            costEstimate={costEstimate}
            onSelectAll={handleSelectAll}
            onClearAll={handleClearAll}
            onExtractSelected={handleExtractSelected}
            onTrimToFit={handleTrimToFit}
            onSwitchMinimal={handleSwitchMinimal}
            onToggleRepo={toggleRepo}
            onHover={handleHoverAudio}
          />
        )}
        {logs.length > 0 && (
          <LogTerminalPanel logs={logs} mode={mode} isLive={scanning || extracting} />
        )}

        {fullDistilledContext && (
          <OutputBundlePanel
            previewText={previewText}
            isPreviewTruncated={isPreviewTruncated}
            stats={stats}
            preset={preset}
            copied={copied}
            outputRef={outputRef}
            onPresetChange={handlePresetChange}
            onCopy={handleCopy}
            onDownload={downloadFile}
            onHover={handleHoverAudio}
          />
        )}
      </main>

      <footer className="rg-footer">
        <div className="rg-footer-meta">
          <span className="rg-footer-brand">
            <span className="rg-red">red</span>
            <span className="rg-white">git</span>
          </span>
          <span>v1.0.0 · ZERO CREDENTIALS · 60 REQ/HR CACHE-FIRST</span>
        </div>
        <p className="rg-footer-credit">
          Built by{" "}
          <a
            href="https://github.com/Tamil-Mutharasan"
            target="_blank"
            rel="noopener noreferrer"
          >
            Tamil Mutharasan D
          </a>
        </p>
      </footer>
    </div>
  );
}
