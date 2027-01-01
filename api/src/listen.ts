import type { Server } from "node:http";
import type { Express } from "express";

// The web server in front (Caddy) keeps a quiet connection for 2 minutes, to use it again.
// Node closes one after 5 seconds. When both happened at once, a visitor got error 502.
// So the side that reuses a connection must be the one that closes it: we wait longer.
export const QUIET_MS = 130_000;

export function listen(app: Express, port: number, host?: string): Server {
  const server = host ? app.listen(port, host) : app.listen(port);
  server.keepAliveTimeout = QUIET_MS;
  return server;
}
