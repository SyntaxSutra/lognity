// The log as a real one: a slice of a tree that you can turn. Each ring is a
// mesh of its own, so a wave can run through them and a crash can darken them.
import {
  Color,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  Path,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Shape,
  SphereGeometry,
  Vector3,
} from "three";
import { growRings, wobble, type Slot } from "./rings";
import { openStage } from "./three-stage";

export type Mood = "calm" | "down" | "back" | "good";
export interface Log3d {
  ready: Promise<void>;
  mood(mood: Mood): void;
  ripple(strength?: number): void;
  refuse(): void; // shakes its head, in red
  dispose(): void;
}

const POINTS = 90;
const DEPTH = 0.62;
const SCALE = 1 / 100; // the drawing's 200 units become 2

function band(inner: number, outer: number, ring: number): ExtrudeGeometry {
  const trace = (path: Path, radius: number) => {
    for (let i = 0; i < POINTS; i++) {
      const a = (i / POINTS) * 2 * Math.PI;
      const r = radius * (1 + wobble(a, ring)) * SCALE;
      if (i) path.lineTo(r * Math.cos(a), r * Math.sin(a));
      else path.moveTo(r * Math.cos(a), r * Math.sin(a));
    }
    path.closePath();
    return path;
  };
  const shape = trace(new Shape(), outer) as Shape;
  if (inner > 0) shape.holes.push(trace(new Path(), inner));
  return new ExtrudeGeometry(shape, {
    depth: DEPTH,
    bevelEnabled: true,
    bevelSize: 0.008,
    bevelThickness: 0.012,
    bevelSegments: 1,
    steps: 1,
  });
}

export function openLog(host: HTMLElement, slots: Slot[], onLost: () => void): Log3d {
  const camera = new PerspectiveCamera(32, 1, 0.1, 50);
  const stage = openStage(host, camera, { resize, frame, onLost });
  const { scene, pointer, still } = stage;

  scene.add(new HemisphereLight("#fffaf0", "#0a2a20", 1.5));
  const sun = new DirectionalLight("#fff4dc", 3.4);
  sun.position.set(-3.4, 3.2, 4.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 1, far: 12 });
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.012;
  scene.add(sun);
  const rim = new DirectionalLight("#7fcaa8", 1.6);
  rim.position.set(3, -2, 1);
  scene.add(rim);

  const tilt = new Group(); // leans to the pointer
  const disc = new Group(); // turns
  tilt.add(disc);
  scene.add(tilt);

  const DARK = new Color("#2f7a5c");
  const LIGHT = new Color("#f6f4ee");
  const ASH = new Color("#16362b");
  const RED = new Color("#d9544a");
  const GREEN = new Color("#63b893");
  const strongest = Math.max(1, ...slots.map((s) => s.paid));
  const grown = growRings(slots);
  const rings = [
    { inner: 0, outer: 14, paid: strongest, trouble: 0, bark: false },
    ...grown.map((r) => ({
      inner: r.radius - r.width + 0.9,
      outer: r.radius - 0.5,
      paid: r.paid,
      trouble: r.trouble,
      bark: false,
    })),
    { inner: 181, outer: 192, paid: 0, trouble: 0, bark: true },
  ].map((r, i) => {
    const color = r.bark ? new Color("#1d4f3d") : DARK.clone().lerp(LIGHT, Math.pow(r.paid / strongest, 0.8));
    const material = new MeshStandardMaterial({ color, roughness: r.bark ? 0.95 : 0.62, metalness: 0.02 });
    const mesh = new Mesh(band(r.inner, r.outer, i), material);
    mesh.castShadow = mesh.receiveShadow = true;
    disc.add(mesh);
    for (let k = 0; k < Math.min(4, r.trouble); k++) {
      const drop = new Mesh(
        new SphereGeometry(0.036, 16, 12),
        new MeshStandardMaterial({ color: "#f6f4ee", roughness: 0.15 }),
      );
      const a = i * 2.4 + k * 0.9;
      const at = ((r.inner + r.outer) / 2) * (1 + wobble(a, i)) * SCALE;
      drop.position.set(at * Math.cos(a), at * Math.sin(a), DEPTH + 0.015);
      drop.castShadow = true;
      mesh.add(drop);
    }
    // A gentle dome with uneven steps, so the light has something to catch.
    const rest = 0.1 * (1 - (r.outer / 192) ** 2) + 0.03 * Math.sin(i * 2.7) - (r.bark ? 0.05 : 0);
    return {
      ...r,
      mesh,
      material,
      color,
      rest,
      lift: 0,
      dark: 0,
      darkTo: 0,
      darkAt: 0,
      middle: ((r.inner + r.outer) / 2) * SCALE,
    };
  });

  const tinted = new Color();
  const waves: { at: number; strength: number; color: Color | null }[] = [];
  let now = 0;
  let shake = 0;
  let turn = 0.4;
  let speed = 0;
  let drag: number | null = null;
  const ray = new Raycaster();
  const face = new Plane();
  const hit = new Vector3();

  const stop = new AbortController();
  const listen = { signal: stop.signal };
  host.addEventListener(
    "pointerdown",
    (e) => {
      drag = e.clientX;
      host.setPointerCapture(e.pointerId);
      host.style.cursor = "grabbing";
      wave(0.7);
    },
    listen,
  );
  host.addEventListener(
    "pointermove",
    (e) => {
      if (drag === null) return;
      const by = (e.clientX - drag) * 0.009;
      drag = e.clientX;
      turn += by;
      speed = by * 30;
    },
    listen,
  );
  for (const name of ["pointerup", "pointercancel"] as const)
    host.addEventListener(
      name,
      () => {
        drag = null;
        host.style.cursor = "grab";
      },
      listen,
    );
  host.style.cursor = "grab";
  host.style.touchAction = "pan-y"; // a finger can still scroll the page

  function wave(strength = 1, color: Color | null = null) {
    if (still) return;
    waves.push({ at: now, strength, color });
    if (waves.length > 5) waves.shift();
  }
  function resize(width: number, height: number) {
    camera.aspect = width / height;
    // Far enough that the whole slice fits, also in a narrow picture.
    camera.position.set(0, 0, 7.9 * Math.max(1, 1.12 / camera.aspect));
    camera.updateProjectionMatrix();
  }
  function ringUnderPointer(): number {
    if (!stage.inside()) return -1;
    ray.setFromCamera(pointer, camera);
    disc.updateWorldMatrix(true, false);
    face.setFromNormalAndCoplanarPoint(
      new Vector3(0, 0, 1).transformDirection(disc.matrixWorld),
      new Vector3(0, 0, DEPTH).applyMatrix4(disc.matrixWorld),
    );
    if (!ray.ray.intersectPlane(face, hit)) return -1;
    disc.worldToLocal(hit);
    const angle = Math.atan2(hit.y, hit.x);
    const radius = Math.hypot(hit.x, hit.y) / SCALE;
    return rings.findIndex((r, i) => radius <= r.outer * (1 + wobble(angle, i)));
  }

  function frame(seconds: number, step: number) {
    now = seconds;
    const ease = (from: number, to: number, rate: number) =>
      still ? to : from + (to - from) * (1 - Math.exp(-rate * step));
    if (drag === null) {
      turn += (speed + 0.07) * step;
      speed *= Math.exp(-2.2 * step);
    }
    disc.rotation.z = turn;
    disc.position.z = -DEPTH / 2;
    shake *= Math.exp(-4.5 * step);
    tilt.rotation.x = ease(tilt.rotation.x, -0.86 - pointer.y * 0.16, 4);
    tilt.rotation.y = ease(tilt.rotation.y, 0.14 + pointer.x * 0.24, 4);
    tilt.rotation.z = shake * Math.sin(seconds * 34) * 0.09;
    const chosen = ringUnderPointer();
    rings.forEach((r, i) => {
      const age = seconds - i * 0.028;
      const born = still ? 1 : 1 - Math.pow(1 - Math.min(1, Math.max(0, age / 0.9)), 4);
      let lift = r.rest + (chosen >= 0 ? 0.17 * Math.exp(-((i - chosen) ** 2) / 1.6) : 0);
      let tint: Color | null = null;
      let glow = chosen === i ? 0.12 : 0;
      for (const w of waves) {
        const t = seconds - w.at;
        const near = Math.exp(-((r.middle - t * 1.9) ** 2) / 0.05) * Math.exp(-t * 0.9);
        lift += 0.24 * w.strength * near;
        if (w.color && near > 0.05) {
          tint = w.color;
          glow = Math.max(glow, near);
        }
      }
      if (seconds >= r.darkAt) r.dark = ease(r.dark, r.darkTo, 7);
      lift -= r.dark * (0.12 + 0.16 * Math.abs(Math.sin(i * 5.1)));
      r.lift = ease(r.lift, lift, 14);
      r.mesh.position.z = r.lift - (1 - born) * 1.6;
      r.mesh.scale.setScalar(0.6 + 0.4 * born);
      r.material.color
        .copy(r.color)
        .lerp(ASH, r.dark * 0.88)
        .lerp(tint ?? tinted, tint ? Math.min(0.85, glow) : 0);
      r.material.emissive.copy(tint ?? (chosen === i ? GREEN : ASH));
      r.material.emissiveIntensity = glow * 0.5;
    });
    while (waves[0] && seconds - waves[0].at > 3) waves.shift();
  }

  return {
    ready: stage.ready,
    ripple: (strength = 0.5) => wave(strength),
    refuse() {
      if (!still) shake = 1;
      wave(1, RED);
    },
    mood(mood) {
      if (mood === "down") wave(1.2, RED);
      if (mood === "good") wave(1.2, GREEN);
      const order = mood === "back";
      rings.forEach((r, i) => {
        r.darkTo = mood === "down" ? 1 : 0;
        r.darkAt = order ? now + i * 0.055 : now; // reads the log again, line by line
      });
      stage.redraw();
    },
    dispose() {
      stop.abort();
      stage.dispose();
    },
  };
}
