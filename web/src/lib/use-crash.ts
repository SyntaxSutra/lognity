import { useEffect, useRef, useState } from "react";
import { Busy, publicCrashIsLive, type CrashRun, type CrashSource } from "./crash";

export const DONE = 7;
const PACE_MS = 1250; // time to see a step; the real thing is much faster
const PATIENCE_MS = 45_000;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

// One run of the crash, in beats that a person can follow:
// 1 asked, 2 written down, 3 paid, 4 killed, 5 back, 6 tried again, 7 the result.
export function useCrash(source: CrashSource | null, off = "") {
  const [beat, setBeat] = useState(0);
  const [run, setRun] = useState<CrashRun | null>(null);
  const [drawn, setDrawn] = useState(""); // why this run is only a drawing
  const [queued, setQueued] = useState(false);
  const turn = useRef(0); // a newer run, or leaving the page, ends the older one
  const live = !!source && !drawn;
  const running = beat > 0 && beat < DONE;
  const over = beat === DONE;
  const failed = over && live && !run?.passed;

  const start = async () => {
    if (running || off) return;
    const mine = ++turn.current;
    setRun(null);
    setDrawn("");
    setQueued(false);
    setBeat(1);
    if (!source) return;
    const end = Date.now() + PATIENCE_MS;
    try {
      let now: CrashRun | null = null;
      while (!now && turn.current === mine)
        now = await source.start().catch(async (err: Error) => {
          if (!(err instanceof Busy) || Date.now() > end) throw err;
          setQueued(true); // one server, one crash at a time
          await wait(1200);
          return null;
        });
      while (now && turn.current === mine) {
        setQueued(false);
        setRun(now);
        if (now.finished) return;
        if (Date.now() > end) throw new Error("the server takes too long");
        await wait(350);
        now = await source.load(now.id);
      }
    } catch (err) {
      if (turn.current === mine) setDrawn((err as Error).message || "the server did not answer");
    }
  };
  useEffect(() => () => void turn.current++, []);

  // The picture is slower than the server, but it never runs ahead of it.
  const has = (code: string) => !live || !!run?.steps.some((s) => s.code === code);
  const ready =
    beat === 3 ? has("crash") : beat === 4 ? has("recovered") : beat === 6 ? !live || !!run?.finished : true;
  useEffect(() => {
    if (!running || !ready) return;
    const timer = setTimeout(() => setBeat(beat + 1), PACE_MS);
    return () => clearTimeout(timer);
  }, [beat, running, ready]);

  // How often the bank has paid: without Lognity, and with it. The end is what was measured.
  const paid = [
    over && live && run ? run.careless.length : beat >= 6 ? 2 : beat >= 3 ? 1 : 0,
    over && live && run ? run.ledger.length : beat >= 3 ? 1 : 0,
  ] as const;
  return { beat, run, drawn, queued, live, running, over, failed, paid, start };
}

// Where a server may be killed, it is a real one. Everywhere else it is a drawing.
export function usePublicCrashIsLive(): boolean {
  const [live, setLive] = useState(false);
  useEffect(() => {
    let gone = false;
    void publicCrashIsLive().then((yes) => !gone && setLive(yes));
    return () => {
      gone = true;
    };
  }, []);
  return live;
}
