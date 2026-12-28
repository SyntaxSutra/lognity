import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { Log3d } from "../lib/log3d";
import { SAMPLE } from "../lib/rings";
import { whenCalm } from "../lib/use-picture";
import { Rings } from "./Rings";

export type LogHandle = Pick<Log3d, "mood" | "ripple" | "refuse">;

// A picture only, so screen readers skip it. The 3D code is loaded after the
// page, and the flat drawing stays where a browser cannot show 3D.
export function Log3D({
  ref,
  className = "",
  flat = "",
}: {
  ref?: Ref<LogHandle>;
  className?: string;
  flat?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const log = useRef<Log3d | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "flat">("loading");
  useImperativeHandle(
    ref,
    () => ({
      mood: (m) => log.current?.mood(m),
      ripple: (s) => log.current?.ripple(s),
      refuse: () => log.current?.refuse(),
    }),
    [],
  );
  useEffect(() => {
    let gone = false;
    const close = () => {
      log.current?.dispose();
      log.current = null;
    };
    const cancel = whenCalm(
      host.current!,
      () =>
        void import("../lib/log3d")
          .then(async ({ openLog }) => {
            if (gone) return;
            log.current = openLog(host.current!, SAMPLE, () => {
              close();
              setState("flat");
            });
            await log.current.ready;
            if (!gone && log.current) setState("ready");
          })
          .catch(() => !gone && setState("flat")),
    );
    return () => {
      gone = true;
      cancel();
      close();
    };
  }, []);
  return (
    <div aria-hidden data-3d={state} className={className}>
      {state === "flat" && <Rings slots={SAMPLE} label="" tone="birch" animate className={flat} />}
      <div ref={host} className={state === "flat" ? "hidden" : "absolute inset-0"} />
    </div>
  );
}
