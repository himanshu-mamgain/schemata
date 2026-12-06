import type { MetadataRoute } from "next";
import { withBase } from "../base";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: withBase("/"),
    name: "Schemata: learn databases",
    short_name: "Schemata",
    description: "Learn databases: a real Postgres SQL editor, ER diagrams, design problems, interview questions and a roadmap. Works offline.",
    start_url: withBase("/"),
    scope: withBase("/"),
    display: "standalone",
    background_color: "#f7f5ef",
    theme_color: "#f7f5ef",
    categories: ["education", "developer"],
    icons: [
      { src: withBase("/icons/icon-192.png"), sizes: "192x192", type: "image/png", purpose: "any" },
      { src: withBase("/icons/icon-512.png"), sizes: "512x512", type: "image/png", purpose: "any" },
      { src: withBase("/icons/maskable-512.png"), sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: withBase("/favicon.svg"), sizes: "any", type: "image/svg+xml" },
    ],
    shortcuts: [
      { name: "SQL editor", url: withBase("/playground"), icons: [{ src: withBase("/icons/icon-192.png"), sizes: "192x192" }] },
      { name: "Practice", url: withBase("/questions"), icons: [{ src: withBase("/icons/icon-192.png"), sizes: "192x192" }] },
      { name: "Schema diagrams", url: withBase("/erd"), icons: [{ src: withBase("/icons/icon-192.png"), sizes: "192x192" }] },
    ],
  };
}
