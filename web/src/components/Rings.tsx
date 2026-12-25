// A cut through a tree. Each ring is one slot of time, the oldest in the middle,
// and a ring is wider when more was paid back in it. Resin drops mark trouble.
import { useMemo, useState } from "react";

const SIZE = 400;
const C = SIZE / 2;
const POINTS = 72;

// A slow wobble that all rings share, so they look grown and not drawn.
const wobble = (angle: number, ring: number) =>
  0.032 * Math.sin(2 * angle + 0.6) + 0.02 * Math.sin(3 * angle + 2.1 + ring * 0.05) + 0.009 * Math.sin(7 * angle + ring * 0.42);
const point = (radius: number, angle: number, ring: number): [number, number] => {
  const r = radius * (1 + wobble(angle, ring));
  return [C + r * Math.cos(angle), C + r * Math.sin(angle)];
};
function outline(radius: number, ring: number): string {
  const p = Array.from({ length: POINTS }, (_, i) => point(radius, (i / POINTS) * 2 * Math.PI, ring).map((n) => n.toFixed(1)).join(" "));
  return `M${p.join("L")}Z`;
}

export interface Slot { paid: number; trouble: number }
export function growRings(slots: Slot[], outer = 178, core = 16) {
  const widths = slots.map((s) => 1 + 1.6 * Math.sqrt(s.paid));
  const scale = (outer - core) / widths.reduce((a, b) => a + b, 0.001);
  let radius = core;
  return slots.map((slot, i) => ({ ...slot, ring: i, width: widths[i]! * scale, radius: (radius += widths[i]! * scale) }));
}

export function Rings({ slots, label, className = "", tone = "ink", describe, animate = false }: {
  slots: Slot[];
  label: string;
  className?: string;
  tone?: "ink" | "birch";
  describe?: (index: number) => string;
  animate?: boolean;
}) {
  const [over, setOver] = useState<number | null>(null);
  const rings = useMemo(() => growRings(slots), [slots]);
  const line = tone === "birch" ? "var(--color-birch)" : "var(--color-accent)";
  const strongest = Math.max(1, ...slots.map((s) => s.paid));
  return (
    <figure className={className}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} {...(label === "" ? { "aria-hidden": true } : { role: "img", "aria-label": label })} className="w-full overflow-visible" onPointerLeave={() => setOver(null)}>
        {[...rings].reverse().map((r) => (
          <path key={r.ring} d={outline(r.radius, r.ring)} onPointerEnter={() => setOver(r.ring)}
            className={animate ? "anim-grow" : undefined} style={animate ? { animationDelay: `${r.ring * 22}ms` } : undefined}
            fill={over === r.ring ? "var(--color-raised)" : tone === "birch" ? "var(--color-pine)" : "var(--color-card)"}
            stroke={line} strokeOpacity={0.28 + 0.72 * Math.sqrt(r.paid / strongest)} strokeWidth={r.paid ? 1.8 : 0.8} />
        ))}
        <path d={outline(8, 0)} fill={line} pointerEvents="none" />
        {rings.flatMap((r) =>
          Array.from({ length: Math.min(6, r.trouble) }, (_, k) => {
            const [x, y] = point(r.radius - r.width / 2, r.ring * 2.4 + k * 0.9, r.ring);
            return <circle key={`${r.ring}-${k}`} cx={x} cy={y} r={Math.max(2.6, Math.min(5, r.width * 0.35))} fill={tone === "birch" ? "var(--color-birch)" : "var(--color-bad)"} stroke={tone === "birch" ? "var(--color-pine)" : "var(--color-card)"} strokeWidth="1" pointerEvents="none" />;
          }),
        )}
        {/* The bark: a rough double edge. */}
        <path d={outline(186, slots.length + 2)} fill="none" stroke={line} strokeWidth="6" strokeDasharray="17 2 9 3 26 2" />
      </svg>
      {describe && (
        <figcaption className="mt-3 min-h-5 text-center text-sm text-soft tabular-nums" aria-live="off">
          {over === null ? "Point at a ring to read it" : describe(over)}
        </figcaption>
      )}
    </figure>
  );
}
