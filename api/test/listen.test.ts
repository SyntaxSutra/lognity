import { once } from "node:events";
import type { AddressInfo } from "node:net";
import express from "express";
import { expect, it } from "vitest";
import { listen } from "../src/listen.js";

const CADDY_KEEPS_MS = 120_000; // its default, which docker/Caddyfile does not change

it("keeps a quiet connection longer than the web server in front does", async () => {
  const app = express().get("/", (_req, res) => void res.send("ok"));
  const server = listen(app, 0, "127.0.0.1");
  await once(server, "listening");
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await res.text();
    const promised = Number(/timeout=(\d+)/.exec(res.headers.get("keep-alive") ?? "")?.[1]);
    expect(promised * 1000).toBeGreaterThan(CADDY_KEEPS_MS);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
