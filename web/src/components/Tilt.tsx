import type { ComponentProps, PointerEvent } from "react";

// Leans a card a few degrees to the mouse. A finger or a keyboard sees it flat.
export function Tilt({ className = "", ...props }: ComponentProps<"div">) {
  const lean = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = e.currentTarget.getBoundingClientRect();
    const [x, y] = [(e.clientX - box.left) / box.width - 0.5, (e.clientY - box.top) / box.height - 0.5];
    e.currentTarget.style.transform = `perspective(900px) rotateX(${-y * 7}deg) rotateY(${x * 7}deg) translateY(-2px)`;
  };
  return (
    <div
      {...props}
      onPointerMove={lean}
      onPointerLeave={(e) => {
        e.currentTarget.style.transform = "";
      }}
      className={`transition-transform duration-200 ease-out ${className}`}
    />
  );
}
