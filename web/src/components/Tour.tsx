import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useMe } from "../lib/hooks";
import { Button } from "./ui";

const STEPS = [
  [
    "crash",
    "Kill the server",
    "The red button sends a refund and stops the server in the middle. Ordinary code pays twice, Lognity pays once. It is play money.",
  ],
  [
    "jobs",
    "Find any job",
    "Jobs lists every refund, payment, order and message. Open one to read what happened to it, and retry it safely if it needs you.",
  ],
  [
    "connect",
    "Add your own app",
    "Connect gives you a key, a ready-made example and a way to receive messages.",
  ],
] as const;
const KEY = "tour-done";
export const showTour = () => window.dispatchEvent(new Event("lognity:tour"));

export function Tour() {
  const { demoMode } = useMe();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [step, setStep] = useState(() =>
    demoMode && pathname === "/app" && !localStorage.getItem(KEY) ? 0 : -1,
  );
  const [box, setBox] = useState<DOMRect | null>(null);
  const next = useRef<HTMLButtonElement>(null);
  const back = useRef<Element | null>(null);
  const open = step >= 0;
  const close = () => {
    localStorage.setItem(KEY, "1");
    setStep(-1);
    if (back.current instanceof HTMLElement) back.current.focus();
  };
  useEffect(() => {
    const start = () => {
      void navigate("/app");
      setStep(0);
    };
    window.addEventListener("lognity:tour", start);
    return () => window.removeEventListener("lognity:tour", start);
  }, [navigate]);
  useEffect(() => {
    if (!open) return;
    back.current ??= document.activeElement;
    next.current?.focus({ preventScroll: true });
    // The menu exists twice, for phones and for large screens.
    const find = () =>
      [...document.querySelectorAll(`[data-tour="${STEPS[step]![0]}"]`)].find(
        (e) => e.getClientRects().length > 0,
      );
    if (step === 0) window.scrollTo({ top: 0 });
    const place = () => setBox(find()?.getBoundingClientRect() ?? null);
    place();
    const timer = setInterval(place, 200); // the page can still be loading
    const keys = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", keys);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", keys);
    };
  }, [step]);
  if (!open) return null;
  const [, title, text] = STEPS[step]!;
  const last = step === STEPS.length - 1;
  return (
    <>
      {box && (
        <div
          aria-hidden
          className="pointer-events-none fixed z-40 rounded-lg transition-all duration-300"
          style={{
            left: box.left - 4,
            top: box.top - 4,
            width: box.width + 8,
            height: box.height + 8,
            boxShadow: "0 0 0 3px var(--color-accent), 0 0 0 9999px rgb(0 0 0 / .45)",
          }}
        />
      )}
      <div
        role="dialog"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        className="anim-rise fixed right-4 bottom-24 z-50 w-[min(22rem,calc(100vw-2rem))] rounded-md border border-line bg-card p-5 shadow-lg sm:right-8 md:bottom-8"
      >
        <p className="text-sm text-muted">
          {step + 1} of {STEPS.length}
        </p>
        <h2 id="tour-title" className="mt-1 text-lg font-semibold">
          {title}
        </h2>
        <p id="tour-text" className="mt-1 text-soft">
          {text}
        </p>
        <div className="mt-4 flex justify-between">
          {last ? (
            <span />
          ) : (
            <Button tone="ghost" onClick={close}>
              Skip
            </Button>
          )}
          <button
            ref={next}
            type="button"
            onClick={() => (last ? close() : setStep(step + 1))}
            className="h-9 rounded-md bg-accent-fill px-4 text-sm font-medium text-white hover:brightness-110"
          >
            {last ? "Start" : "Next"}
          </button>
        </div>
      </div>
    </>
  );
}
