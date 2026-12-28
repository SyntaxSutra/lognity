// The shape of the rings, shared by the flat drawing and the 3D one.
// A slow wobble that all rings share, so they look grown and not drawn.
export const wobble = (angle: number, ring: number) =>
  0.032 * Math.sin(2 * angle + 0.6) +
  0.02 * Math.sin(3 * angle + 2.1 + ring * 0.05) +
  0.009 * Math.sin(7 * angle + ring * 0.42);

export interface Slot {
  paid: number;
  trouble: number;
}
export function growRings(slots: Slot[], outer = 178, core = 16) {
  const widths = slots.map((s) => 1 + 1.6 * Math.sqrt(s.paid));
  const scale = (outer - core) / widths.reduce((a, b) => a + b, 0.001);
  let radius = core;
  return slots.map((slot, i) => ({
    ...slot,
    ring: i,
    width: widths[i]! * scale,
    radius: (radius += widths[i]! * scale),
  }));
}

// A made-up trunk for the picture only.
export const SAMPLE: Slot[] = Array.from({ length: 30 }, (_, i) => ({
  paid: Math.round(9 + 8 * Math.sin(i * 0.9) + 6 * Math.sin(i * 2.3 + 1)) + 5,
  trouble: [6, 7, 15, 23].includes(i) ? 2 : 0,
}));
