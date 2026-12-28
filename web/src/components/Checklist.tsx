import { ArrowRight, Check, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { useCan, useGet, useMe } from "../lib/hooks";
import { useHealth } from "./Health";

type Ticks = Record<"refund" | "crash" | "key" | "webhook" | "call", boolean>;

export function Checklist() {
  const { demoMode } = useMe();
  const admin = useCan("admin");
  const health = useHealth();
  const ticks = useGet<Ticks>("/checklist").data;
  const [hidden, setHidden] = useState(() => localStorage.getItem("checklist-hidden") === "1");
  if (hidden || !ticks || !health) return null;
  const items: [string, boolean, string, string][] = [
    ["Every part is running", health.ok, "", ""],
    [demoMode ? "Send a test refund" : "Send a refund", ticks.refund, "#demo", "Go to the demo"],
    ...(demoMode
      ? [
          ["Kill the server and watch it recover", ticks.crash, "#crash", "Go to the red button"] as [
            string,
            boolean,
            string,
            string,
          ],
        ]
      : []),
    ...(admin
      ? ([
          ["Get an API key", ticks.key, "/app/connect", "Connect an app"],
          ["Receive a webhook message", ticks.webhook, "/app/connect", "Add an address"],
          ["Send a job from your own app", ticks.call, "/app/connect", "Copy the example"],
        ] as [string, boolean, string, string][])
      : []),
  ];
  const done = items.filter(([, ok]) => ok).length;
  const hide = () => {
    localStorage.setItem("checklist-hidden", "1");
    setHidden(true);
  };
  const next = items.findIndex(([, ok]) => !ok);
  return (
    <section aria-labelledby="checklist" className="rounded-lg border border-line bg-card p-5 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="checklist" className="text-2xl font-semibold">
            {done === items.length ? "You are all set" : "Set up Lognity"}
          </h2>
          <p className="text-sm text-soft">
            {done} of {items.length} done
          </p>
        </div>
        <button
          type="button"
          aria-label="Hide the checklist"
          onClick={hide}
          className="grid size-9 place-items-center rounded-md text-muted hover:bg-raised hover:text-ink"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden>
        <span
          className="block h-full rounded-full bg-ok transition-[width] duration-500"
          style={{ width: `${(done / items.length) * 100}%` }}
        />
      </div>
      <ul className="mt-2 divide-y divide-line">
        {items.map(([name, ok, to, action], i) => (
          <li key={name} className="flex items-start gap-3 py-2.5">
            <span
              className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-md ${ok ? "anim-rise bg-accent-fill text-white" : "border border-muted"}`}
            >
              {ok && <Check className="size-3.5" aria-hidden />}
            </span>
            <span>
              <span className={ok ? "text-soft" : "font-medium"}>
                {name}
                <span className="sr-only">{ok ? " (done)" : " (to do)"}</span>
              </span>
              {i === next &&
                to &&
                (to[0] === "#" ? (
                  <a href={to} className="block text-sm font-medium text-accent-ink underline">
                    {action}
                  </a>
                ) : (
                  <Link
                    to={to}
                    className="flex items-center gap-1 text-sm font-medium text-accent-ink underline"
                  >
                    {action} <ArrowRight className="size-3.5" aria-hidden />
                  </Link>
                ))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
