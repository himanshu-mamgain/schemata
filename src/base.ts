/**
 * Where Schemata is served from. On GitHub Pages that's a sub-folder (/schemata/). Next adds it to
 * <Link> and its own files by itself (basePath in next.config.ts); everything else that builds a
 * root path ("/pglite/pglite.wasm", "/sw.js", a plain <a href="/">) puts it in front with withBase().
 */
export const BASE = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");

/** "/x" → "/schemata/x"; anything that isn't a root path is left alone. */
export function withBase(path: string): string {
  if (!BASE || !path.startsWith("/") || path.startsWith("//") || path === BASE || path.startsWith(`${BASE}/`)) return path;
  return BASE + path;
}
