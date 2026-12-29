import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const STATIC_OR_INTERNAL_RE =
  /^\/(?:api|assets|src|node_modules|pkg|wasm|@vite|@fs|@id|@react-refresh)(?:\/|$)/i;
const ROOT_ASSET_RE =
  /^\/[^/]+\.(?:js|mjs|css|wasm|map|json|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|txt|xml|webmanifest)$/i;

export default defineConfig({
  base: "/",
  appType: "spa",
  plugins: [
    react(),
    {
      name: "redgit-deep-link-spa-fallback",
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          const url = req.url;
          if (!url || req.method !== "GET") return next();
          const pathname = url.split("?")[0];
          if (
            pathname === "/" ||
            pathname === "/index.html" ||
            STATIC_OR_INTERNAL_RE.test(pathname) ||
            ROOT_ASSET_RE.test(pathname)
          ) {
            return next();
          }
          // Rewrite deep GitHub-style routes (including dotted repos, .git, and /blob/.../file.json) to index.html
          req.url = "/index.html";
          next();
        });
      },
    },
  ],
  build: {
    target: "es2022",
    sourcemap: false,
    minify: "esbuild",
    cssMinify: true,
  },
});
