<p align="center">
  <a href="https://redgit.vercel.app"><img src="./assets/hero-banner.svg" width="100%" alt="redgit — Extract Pure Context. Zero server, zero tokens, 100% client-side GitHub context extractor." /></a>
</p>

<p align="center"><a href="https://redgit.vercel.app"><img src="https://img.shields.io/badge/LIVE-redgit.vercel.app-EF4444?style=for-the-badge&amp;labelColor=0A0607" alt="Live App on Vercel" /></a><a href="./LICENSE"><img src="https://img.shields.io/badge/LICENSE-MIT-F6EFE4?style=for-the-badge&amp;labelColor=0A0607" alt="MIT License" /></a><a href="https://redgit.vercel.app"><img src="https://img.shields.io/badge/AUTH-ZERO%20TOKENS-4ADE80?style=for-the-badge&amp;labelColor=0A0607" alt="Zero Token Auth" /></a><a href="https://github.com/Tamil-Mutharasan/redgit"><img src="https://img.shields.io/badge/STACK-REACT%2019%20%C2%B7%20TS%20%C2%B7%20VITE-DC2626?style=for-the-badge&amp;labelColor=0A0607" alt="React 19 TypeScript Vite" /></a></p>

<p align="center">
  <sub><b>Zero server. Zero LLM middleman. Zero stored tokens.</b> Sweep any public GitHub profile or repository directly in your browser into clean, secret-scrubbed Markdown context — ready for any LLM prompt.</sub>
</p>

<p align="center">
  <img src="./assets/divider.svg" width="100%" alt="" />
</p>

## Instant URL Swap

Replace `github.com` with `redgit.vercel.app` in any public GitHub URL. `redgit` opens with the input auto-filled and displays the upfront **Quota Predictor** before you decide to click **`SCAN`** — never burning a request behind your back.

<p align="center">
  <img src="./assets/url-swap.svg" width="100%" alt="Replace github.com with redgit.vercel.app to auto-fill any public GitHub profile or repository." />
</p>

```diff
- https://github.com/Tamil-Mutharasan/Kryon
+ https://redgit.vercel.app/Tamil-Mutharasan/Kryon

- https://github.com/Tamil-Mutharasan/Kryon.git/tree/main/src
+ https://redgit.vercel.app/Tamil-Mutharasan/Kryon

- https://github.com/Tamil-Mutharasan/Kryon/blob/main/package.json
+ https://redgit.vercel.app/Tamil-Mutharasan/Kryon

- https://github.com/Tamil-Mutharasan
+ https://redgit.vercel.app/Tamil-Mutharasan
```

> Deeper GitHub path segments (`/tree/...`, `/blob/...`, `/issues`, `/pulls`) and trailing `.git` suffixes are stripped automatically, and `vercel.json` + Vite dev middleware keep `/api/*`, `/assets/*`, and `.wasm` assets untouched.

<p align="center">
  <img src="./assets/divider.svg" width="100%" alt="" />
</p>

## Built for Pure Signal

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <h3>&#9670; 100% Client-Side</h3>
      <p>Every fetch goes directly from your browser to <code>api.github.com</code> and <code>raw.githubusercontent.com</code>. No proxy server, no serverless bottleneck, no shared IP pool — each visitor gets their own unauthenticated <b>60 req/hr</b> GitHub window.</p>
    </td>
    <td width="50%" valign="top">
      <h3>&#9670; Zero Credentials</h3>
      <p>No OAuth login, no GitHub Personal Access Token input, no <code>Authorization</code> headers, and no accounts. Open the URL and sweep immediately.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>&#9670; Upfront Quota Predictor</h3>
      <p>See exact estimated API request cost <i>before</i> clicking <b>SCAN</b>. Pre-flight batch strips tag every repo with <code>+1 req</code>, <code>cached</code>, or <code>0 req</code>, with one-click <b>Trim to fit</b> and <b>Switch to Minimal</b> guards.</p>
    </td>
    <td width="50%" valign="top">
      <h3>&#9670; ETag / 304 + TTL Cache</h3>
      <p>In-memory map mirrored to <code>localStorage</code> serves repeat lookups for free inside a 5-minute TTL window and sends <code>If-None-Match</code> headers to revalidate via HTTP <code>304</code> without burning quota.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>&#9670; Built-In Secret Redaction</h3>
      <p>Scrubs leaked tokens from READMEs before bundling — including <code>ghp_</code>, <code>github_pat_</code>, <code>sk-</code>, <code>AIza</code>, <code>AKIA</code>, <code>xox[baprs]-</code>, and inline key/secret/password literals — replacing them with <code>[REDACTED_SECRET]</code> and reporting the exact count.</p>
    </td>
    <td width="50%" valign="top">
      <h3>&#9670; Single-Repo &amp; Profile Sweeps</h3>
      <p>Paste <code>owner/repo</code> to hit <b>only</b> <code>/repos/owner/repo</code> directly (<code>~2 req</code> incl. tree, <code>~1 req</code> minimal — never a full account sweep). Paste <code>owner</code> to browse repos with persistent <b>Forks</b> / <b>Archived</b> filters and 5× parallel extraction.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>&#9670; One-Click Exports &amp; Presets</h3>
      <p>Switch between <b>Plain Context</b>, <b>Resume Bullets</b>, <b>Interview Prep</b>, <b>Brutal Roast</b>, and <b>Recruiter Audit</b> prompt presets, then export via <b>COPY</b> (with sandbox fallback), <b>.MD</b>, or <b>.TXT</b>.</p>
    </td>
    <td width="50%" valign="top">
      <h3>&#9670; Zero-Quota Demo Run</h3>
      <p>First-time visitor or out of quota? Click <b>&#9670; Demo Run</b> to execute a full staged extraction of <code>Tamil-Mutharasan/Kryon</code> at <b>0 GitHub API requests</b> — complete with logs, stats, presets, and exports.</p>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <h3>&#9670; Procedural Canvas Mascot &amp; Soft-Limited Web Audio Synth</h3>
      <p>Features an interactive <b>680×680</b> wild agouti European rabbit rendered from 30,000+ baked fur strands with eye tracking, spring-physics petting, parabolic jump-to-corner singing mic animation, and a <b>real <code>0/60</code> / <code>403</code> / <code>429</code> Rage Mode</b> countdown banner — paired with <code>RoyalAudioEngine</code>, a zero-asset Web Audio synthesizer routed through a <code>3.2×</code> master gain bus and brickwall limiter (<code>DynamicsCompressorNode</code>).</p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="./assets/divider.svg" width="100%" alt="" />
</p>

## Extraction Modes & Quota Control

<p align="center">
  <img src="./assets/modes-card.svg" width="100%" alt="redgit extraction modes: MINIMAL (0 req/repo), MEDIUM (+1 req/repo default), DETAILED (+1 req/repo), and upfront Quota Predictor." />
</p>

| Mode | API Cost / Repo | File Tree | Manifests | Code Skeletons | README Limit |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`MINIMAL`** | **`0 req`** | — | — | — | `1,200 chars` |
| **`MEDIUM`** *(default)* | **`+1 req`** | Up to `36` entries | Up to `10` | Up to `4` files × `28` lines | `3,600 chars` |
| **`DETAILED`** | **`+1 req`** | Up to `80` entries | Up to `10` | Up to `8` files × `28` lines | `10,000 chars` |

> **Skeleton extraction** supports `.rs`, `.py`, `.ts`, `.tsx`, `.js`, `.jsx`, and `.go`. **Manifest parsing** detects `package.json`, `requirements.txt`, `Cargo.toml`, `Dockerfile`, `vercel.json`, and `.github/workflows/`. Binary assets, lockfiles, and build folders (`node_modules/`, `target/`, `dist/`, `.venv/`, etc.) are automatically skipped.

<p align="center">
  <img src="./assets/divider.svg" width="100%" alt="" />
</p>

## Architecture

<p align="center">
  <img src="./assets/architecture.svg" width="100%" alt="4-stage client-side architecture: URL Swap Input, Direct GitHub REST with ETag caching, Client Distillation, and Instant Output." />
</p>

```text
redgit/
├── assets/
│   ├── hero-banner.svg      # Obsidian & crimson split-wordmark showcase banner
│   ├── url-swap.svg         # Browser address-bar URL-swap graphic
│   ├── modes-card.svg       # Extraction modes & Quota Predictor preview
│   ├── architecture.svg     # 4-stage zero-server pipeline diagram
│   └── divider.svg          # Crimson gradient hairline divider
├── src/
│   ├── App.tsx              # Extractor core, URL-swap parser, WildAgoutiRabbit, RoyalAudioEngine
│   ├── index.css            # Full-bleed obsidian & crimson editorial stylesheet
│   └── main.tsx             # React 19 entry point
├── index.html               # Fonts preconnect, inline SVG favicon, OG/Twitter meta
├── vercel.json              # Deep-link SPA rewrites & immutable /assets/* cache headers
└── vite.config.ts           # Vite 6 config + deep-link dev middleware
```

<p align="center">
  <img src="./assets/divider.svg" width="100%" alt="" />
</p>

## Quick Start

```bash
# 1. Clone the repository
git clone https://github.com/Tamil-Mutharasan/redgit.git
cd redgit

# 2. Install dependencies
npm install

# 3. Start local dev server (supports deep links like /owner/repo)
npm run dev

# 4. Type-check and build for production
npm run build

# 5. Preview the production bundle locally
npm run preview
```

### Deploy to Vercel

```bash
npx vercel --prod
```

Vercel auto-detects Vite (`npm run build` → `dist/`) and applies [`vercel.json`](./vercel.json) for URL-swap SPA fallbacks and immutable caching on `/assets/*`.

<p align="center">
  <img src="./assets/divider.svg" width="100%" alt="" />
</p>

<p align="center">
  <b>redgit</b> &nbsp;&#9670;&nbsp; Built by <a href="https://github.com/Tamil-Mutharasan"><b>Tamil Mutharasan D</b></a>
  <br />
  <a href="https://redgit.vercel.app">Live App</a> &nbsp;&middot;&nbsp; <a href="https://github.com/Tamil-Mutharasan/redgit">Repository</a> &nbsp;&middot;&nbsp; <a href="./LICENSE">MIT License</a>
</p>
