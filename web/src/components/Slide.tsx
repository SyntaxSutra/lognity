import { useLayoutEffect, useRef } from "react";

// The mark of the chosen tab. It slides to the next one instead of jumping. Put it as the
// last child into a `relative` row; it finds the chosen link or button by itself.
export function Slide({ className }: { className: string }) {
  const bar = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const row = bar.current!.parentElement!;
    let first = true;
    const move = () => {
      const on = row.querySelector<HTMLElement>("[aria-current=page], [aria-pressed=true]");
      const { style } = bar.current!;
      style.opacity = on?.offsetWidth ? "1" : "0";
      if (!on?.offsetWidth) return;
      if (first) style.transitionProperty = "none";
      style.width = `${on.offsetWidth}px`;
      style.transform = `translateX(${on.offsetLeft}px)`;
      if (first) {
        void bar.current!.offsetWidth; // takes its place before it may move
        style.transitionProperty = "";
        first = false;
      }
    };
    move();
    const sizes = new ResizeObserver(move);
    sizes.observe(row);
    for (const child of row.children) if (child !== bar.current) sizes.observe(child);
    const changes = new MutationObserver(move);
    changes.observe(row, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-current", "aria-pressed"],
    });
    return () => {
      sizes.disconnect();
      changes.disconnect();
    };
  }, []);
  return (
    <span
      ref={bar}
      aria-hidden
      className={`pointer-events-none absolute left-0 transition-[transform,width] duration-300 ease-[cubic-bezier(.2,.8,.2,1)] ${className}`}
    />
  );
}
