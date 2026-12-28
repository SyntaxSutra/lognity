import { useEffect, useRef, useState } from "react";

const LONG_ENOUGH_MS = 4000;
// Right after loading, the browser still lays out the page and puts the last one away. That
// needs the graphics card too, and both at once would freeze the page.
const PAUSE_MS = 700;
let awake: Promise<void> | undefined;

// Once per visit. It never fails: at worst the page does the waiting itself, as before.
function wakeGraphics(): Promise<void> {
  awake ??= new Promise<void>((done) => {
    if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return done();
    const worker = new Worker(new URL("./gpu-worker.ts", import.meta.url), { type: "module" });
    const end = () => {
      worker.terminate();
      done();
    };
    worker.onmessage = worker.onerror = end;
    setTimeout(end, LONG_ENOUGH_MS);
  }).catch(() => undefined);
  return awake;
}

// 3D is heavy to start. It waits until the page has loaded and has nothing else to do, and
// until the picture is nearly in sight. Until then there is a flat drawing.
export function whenCalm(host: HTMLElement, start: () => void): () => void {
  let timer = 0;
  let idle = 0;
  const stop = new AbortController();
  const go = () => void wakeGraphics().then(() => stop.signal.aborted || start());
  const rest = () => {
    timer = window.setTimeout(() => {
      if ("requestIdleCallback" in window) idle = window.requestIdleCallback(go, { timeout: 1500 });
      else go(); // Safari
    }, PAUSE_MS);
  };
  const near = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      near.disconnect();
      if (document.readyState === "complete") rest();
      else addEventListener("load", rest, { once: true, signal: stop.signal });
    },
    { rootMargin: "400px" },
  );
  near.observe(host);
  return () => {
    stop.abort();
    near.disconnect();
    clearTimeout(timer);
    if (idle) cancelIdleCallback(idle);
  };
}

interface Picture {
  ready: Promise<void>;
  dispose(): void;
}

// `solid` is false until the 3D picture is there, and where a browser cannot show it, so the
// page draws something flat instead.
export function usePicture<T extends Picture>(
  open: (host: HTMLDivElement, onLost: () => void) => Promise<T>,
) {
  const host = useRef<HTMLDivElement>(null);
  const picture = useRef<T | null>(null);
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    let gone = false;
    let opened: T | null = null;
    const close = () => {
      gone = true;
      opened?.dispose();
      opened = picture.current = null;
    };
    const start = async () => {
      const made = await open(host.current!, () => {
        close();
        setSolid(false);
      });
      if (gone) return made.dispose();
      opened = made;
      await made.ready;
      if (gone) return;
      picture.current = made;
      setSolid(true);
    };
    const cancel = whenCalm(host.current!, () => void start().catch(() => undefined));
    return () => {
      cancel();
      close();
    };
  }, []);
  return { host, picture, solid };
}
