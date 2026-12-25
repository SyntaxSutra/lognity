import type { Request, Response } from "express";

const MAX_AGE_MS = 10 * 60_000;

// Server-Sent Events. A message carries no data, only "something changed"; the
// browser then asks for what it shows. So a lost message costs nothing, and
// there is one place that decides who may see what.
export class LiveUpdates {
  private readonly clients = new Set<Response>();
  private timer: NodeJS.Timeout | null = null;

  connect(req: Request, res: Response): void {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    });
    res.write("retry: 1000\n\nevent: change\ndata: {}\n\n");
    this.clients.add(res);
    const heartbeat = setInterval(() => res.write(": still here\n\n"), 20_000);
    // The browser reconnects by itself, which checks the login again.
    const expiry = setTimeout(() => res.end(), MAX_AGE_MS);
    req.on("close", () => {
      clearInterval(heartbeat);
      clearTimeout(expiry);
      this.clients.delete(res);
    });
  }

  // Many changes close together become one message.
  notify = (): void => {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      for (const res of this.clients) res.write("event: change\ndata: {}\n\n");
    }, 200);
  };
}
