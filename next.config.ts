import type { NextConfig } from "next";

/**
 * Schemata is a static site: every page is written to out/ at build time and
 * Postgres (PGlite) runs in the browser, so GitHub Pages only serves files.
 */
// GitHub Pages serves the site from a sub-folder (BASE_PATH=/schemata/); elsewhere, the root.
const basePath = (process.env.BASE_PATH ?? "").replace(/\/$/, "");

const config: NextConfig = {
  output: "export",
  basePath,
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
  images: { unoptimized: true },
  // `npm run typecheck` (tsc 7) checks types; Next's own checker expects the TypeScript 5 API.
  typescript: { ignoreBuildErrors: true },
  reactStrictMode: true,
};

export default config;
