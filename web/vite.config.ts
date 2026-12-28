import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const api = process.env.API_URL ?? "http://localhost:8080";

// What LinkedIn, WhatsApp and others show when somebody shares the public website. They need
// whole addresses, so this is only for the site whose address we know.
const SITE = "https://lognity.vercel.app";
const CARD = {
  "og:type": "website",
  "og:site_name": "Lognity",
  "og:url": `${SITE}/`,
  "og:title": "Kill the server. It still pays once.",
  "og:description":
    "Press the button, crash a real server in the middle of a refund, and watch it recover without paying twice.",
  "og:image": `${SITE}/share.jpg`,
  "og:image:width": "1200",
  "og:image:height": "630",
  "og:image:alt":
    "Two servers were killed during a refund. Without Lognity the customer was paid twice, with Lognity once.",
  "twitter:card": "summary_large_image",
};
const shareCard: Plugin = {
  name: "share-card",
  transformIndexHtml: () =>
    Object.entries(CARD).map(([name, content]) => ({
      tag: "meta",
      attrs: { [name.startsWith("og:") ? "property" : "name"]: name, content },
      injectTo: "head" as const,
    })),
};

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === "showcase" ? [shareCard] : [])],
  server: { proxy: { "/api": api, "/v1": api } },
}));
