import { animate, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { whole } from "../lib/format";

// Counts up to a new value. The real number is there at once for screen readers.
export function Counter({ value, format = whole }: { value: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(0);
  const last = useRef(0);
  const still = useReducedMotion();
  useEffect(() => {
    const from = last.current;
    last.current = value;
    if (still || from === value) return setShown(value);
    const run = animate(from, value, { duration: 0.6, ease: "easeOut", onUpdate: setShown });
    return () => run.stop();
  }, [value, still]);
  return (
    <>
      <span aria-hidden>{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </>
  );
}
