// Two servers and one bank. Both servers get the same refund and are killed at the same
// moment. The one on the right keeps its log beside it, and the log survives.
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Raycaster,
  ShadowMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { openStage } from "./three-stage";
import { box, light, PAPER, part, type Part } from "./three-parts";

// What the picture shows, one after the other. The texts beside it use the same numbers.
export const BEAT = {
  ready: 0,
  asked: 1,
  written: 2,
  paid: 3,
  killed: 4,
  back: 5,
  again: 6,
  done: 7,
} as const;
export interface Crash3d {
  ready: Promise<void>;
  show(beat: number): void;
  dispose(): void;
}

const LANE = 2.05;
const PLATES = 5;
const GOLD = "#e3b04b";
const DEAD = new Color("#33463e");
const RED = new Color("#ff5a4d");
const GREEN = new Color("#46d69a");
const at = (x: number, y: number, z: number) => new Vector3(x, y, z);

interface Lane {
  x: number;
  plates: { group: Group; body: Part; lamp: Part; rest: Vector3; fall: Vector3; spin: Vector3 }[];
  broken: number;
  brokenTo: number;
  mendAt: number;
  lamp: Color;
}
interface Flight {
  what: Group | Mesh;
  from: Vector3;
  to: Vector3;
  start: number;
  time: number;
  stays: boolean;
  high: number;
}

export function openCrash(host: HTMLElement, onLost: () => void, onPick: () => void): Crash3d {
  const camera = new PerspectiveCamera(30, 1, 0.1, 60);
  const stage = openStage(host, camera, { resize, frame, onLost });
  const { scene, pointer, still } = stage;
  light(scene);
  const alarm = new PointLight("#ff4433", 0, 14);
  alarm.position.set(0, 2.6, 2.4);
  scene.add(alarm);

  const world = new Group();
  scene.add(world);
  const floor = new Mesh(new PlaneGeometry(16, 9), new ShadowMaterial({ opacity: 0.32 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  world.add(floor);

  // The bank, in the middle and further back: it is the same one for both.
  const bank = new Group();
  bank.position.set(0, 0, -0.9);
  part(bank, box(1.5, 0.14, 1), "#2b6a52", 0, 0.07);
  for (const x of [-0.5, -0.17, 0.17, 0.5])
    part(bank, new CylinderGeometry(0.07, 0.08, 0.72, 20), PAPER, x, 0.5, 0.32);
  part(bank, box(1.15, 0.7, 0.55), "#1d4f3d", 0, 0.5, -0.12);
  part(bank, box(1.5, 0.13, 1), PAPER, 0, 0.93);
  const roof = part(bank, new CylinderGeometry(0.02, 0.86, 0.32, 4, 1), "#2b6a52", 0, 1.15);
  roof.rotation.y = Math.PI / 4;
  roof.scale.z = 0.72;
  world.add(bank);

  const lanes = [-LANE, LANE].map((x, side): Lane => {
    part(world, box(1.6, 0.1, 1.3), "#1b4a39", x, 0.05);
    const plates = Array.from({ length: PLATES }, (_, i) => {
      const group = new Group();
      const rest = at(x, 0.27 + i * 0.29, 0);
      group.position.copy(rest);
      const body = part(group, new BoxGeometry(1.2, 0.23, 0.95), PAPER, 0, 0);
      const lamp = part(group, box(0.34, 0.05, 0.02), "#46d69a", -0.34, 0, 0.485);
      for (const k of [0, 1, 2]) part(group, box(0.045, 0.11, 0.02), "#1b4a39", 0.24 + k * 0.1, 0, 0.485);
      world.add(group);
      const turn = i * 2.4 + side;
      return {
        group,
        body,
        lamp,
        rest,
        fall: at(x + Math.cos(turn) * (0.16 + i * 0.13), 0.16 + i * 0.17, Math.sin(turn) * (0.1 + i * 0.11)),
        spin: at(Math.sin(turn) * 0.34, turn * 0.4, Math.cos(turn) * 0.38),
      };
    });
    return { x, plates, broken: 0, brokenTo: 0, mendAt: 0, lamp: GREEN.clone() };
  });

  // The log: one sheet for each line. Only the right server has one.
  const LOG = at(LANE + 1.22, 0.05, 0.35);
  part(world, box(0.62, 0.08, 0.8), "#1b4a39", LOG.x, 0.04, LOG.z);
  const sheets = Array.from({ length: 5 }, (_, i) => {
    const sheet = part(
      world,
      box(0.5, 0.05, 0.66),
      PAPER,
      LOG.x + (i % 2 ? 0.02 : -0.02),
      0.12 + i * 0.085,
      LOG.z,
    );
    sheet.rotation.y = (i % 2 ? 1 : -1) * 0.05;
    sheet.visible = false;
    return { sheet, born: 0, y: sheet.position.y };
  });
  const coin = (color: string) => {
    const c = new Group();
    const metal = part(c, new CylinderGeometry(0.27, 0.27, 0.07, 48).rotateX(Math.PI / 2), color, 0, 0);
    metal.material.metalness = 0.35;
    metal.material.roughness = 0.35;
    part(
      c,
      new CylinderGeometry(0.19, 0.19, 0.085, 48).rotateX(Math.PI / 2),
      color === GOLD ? "#c48f2c" : "#a32a20",
      0,
      0,
    );
    // The rupee sign: two bars, the bow and the leg.
    const INK = "#fff6df";
    for (const y of [0.11, 0.06]) part(c, box(0.18, 0.024, 0.1), INK, 0, y);
    part(
      c,
      new TorusGeometry(0.05, 0.013, 8, 20, Math.PI).rotateZ(-Math.PI / 2).scale(1, 1, 3.8),
      INK,
      0,
      0.06,
    );
    part(c, box(0.07, 0.024, 0.1), INK, -0.035, 0.01);
    const leg = part(c, box(0.028, 0.17, 0.1), INK, -0.005, -0.055);
    leg.rotation.z = 0.7;
    c.visible = false;
    world.add(c);
    return c;
  };
  const coins = [[coin(GOLD), coin("#e0483b")], [coin(GOLD)]];
  const HANDS = (lane: number, n: number) => at(lanes[lane]!.x + (lane ? 0 : n ? 0.34 : -0.34), 0.46, 1.35);

  let flights: Flight[] = [];
  let now = 0;
  let shown = 0;
  let shake = 0;
  const later = (delay: number) => now + (still ? -99 : delay);
  function fly(
    what: Group | Mesh,
    from: Vector3,
    to: Vector3,
    delay: number,
    time: number,
    high = 0.7,
    stays = false,
  ) {
    what.visible = false;
    flights.push({ what, from, to, start: later(delay), time, stays, high });
  }
  function pulse(from: Vector3, to: Vector3, delay: number, color: Color) {
    const ball = new Mesh(
      new SphereGeometry(0.085, 20, 16),
      new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.4 }),
    );
    world.add(ball);
    fly(ball, from, to, delay, 0.5);
  }
  const top = (lane: number) => at(lanes[lane]!.x, 1.5, 0.2);
  const door = at(0, 0.6, -0.35);
  const write = (i: number, delay = 0) => {
    sheets[i]!.sheet.visible = true;
    sheets[i]!.born = later(delay);
  };
  function pay(lane: number, n: number) {
    pulse(top(lane), door, 0, GREEN);
    fly(coins[lane]![n]!, door, HANDS(lane, n), 0.45, 0.7, 1.1, true);
  }
  const ACTS: Record<number, () => void> = {
    [BEAT.asked]: () => [0, 1].forEach((l) => pulse(at(lanes[l]!.x, 0.5, 3.4), top(l), 0, new Color(PAPER))),
    [BEAT.written]: () => {
      write(0);
      write(1, 0.35);
    },
    [BEAT.paid]: () => {
      pay(0, 0);
      pay(1, 0);
    },
    [BEAT.killed]() {
      shake = still ? 0 : 1;
      for (const l of lanes) l.brokenTo = 1;
    },
    [BEAT.back]() {
      for (const l of lanes) {
        l.brokenTo = 0;
        l.mendAt = later(0);
      }
      write(2, 0.7);
    },
    [BEAT.again]() {
      pay(0, 1);
      pulse(top(1), door, 0, GOLD_LIGHT);
      pulse(door, top(1), 0.6, GREEN);
      write(3, 0.2);
    },
    [BEAT.done]: () => write(4),
  };
  const GOLD_LIGHT = new Color("#ffd98a");
  function clear() {
    for (const f of flights) if (!f.stays) drop(f.what as Mesh);
    flights = [];
    for (const s of sheets) s.sheet.visible = false;
    for (const c of coins.flat()) c.visible = false;
    for (const l of lanes) l.brokenTo = l.broken = 0;
  }
  function drop(mesh: Mesh) {
    world.remove(mesh);
    mesh.geometry.dispose();
    (mesh.material as MeshStandardMaterial).dispose();
  }

  // A click on either server is the same as the button.
  const ray = new Raycaster();
  const overServer = () => {
    if (!stage.inside() || shown !== 0) return false;
    ray.setFromCamera(pointer, camera);
    return ray.intersectObjects(lanes.flatMap((l) => l.plates.map((p) => p.body))).length > 0;
  };
  const stop = new AbortController();
  host.addEventListener("click", () => overServer() && onPick(), { signal: stop.signal });

  function resize(width: number, height: number) {
    camera.aspect = width / height;
    const away = Math.max(6.7, 13.4 / camera.aspect); // all of it fits, also on a phone
    camera.position.set(0, away * 0.36, away * 0.94);
    camera.lookAt(0, 0.72, 0);
    camera.updateProjectionMatrix();
  }

  const mixed = new Color();
  function frame(seconds: number, step: number) {
    now = seconds;
    const ease = (from: number, to: number, rate: number) =>
      still ? to : from + (to - from) * (1 - Math.exp(-rate * step));
    shake *= Math.exp(-5 * step);
    world.rotation.y = ease(world.rotation.y, pointer.x * 0.16, 4);
    world.rotation.x = ease(world.rotation.x, -pointer.y * 0.06, 4);
    world.position.x = -0.28 + shake * Math.sin(seconds * 61) * 0.09;
    world.position.y = shake * Math.sin(seconds * 47) * 0.05;
    const chosen = overServer();
    host.style.cursor = chosen ? "pointer" : "";
    alarm.intensity = still ? 0 : shake * 60;

    lanes.forEach((lane, l) => {
      lane.plates.forEach((p, i) => {
        // Falls all at once, and comes back plate by plate.
        const whole = lane.brokenTo
          ? 1
          : 1 - Math.min(1, Math.max(0, (seconds - lane.mendAt - i * 0.13) / 0.42));
        const b = lane.brokenTo ? lane.broken : Math.min(lane.broken, whole);
        const hum = still || b > 0.02 ? 0 : Math.sin(seconds * 1.6 + i * 0.7 + l) * 0.008;
        p.group.position.lerpVectors(p.rest, p.fall, b);
        p.group.position.y += hum + (chosen ? i * 0.045 : 0) + Math.sin(b * Math.PI) * 0.3;
        p.group.rotation.set(p.spin.x * b, p.spin.y * b, p.spin.z * b);
        p.body.material.color.copy(p.body.userData.color as Color).lerp(DEAD, b * 0.85);
        const lamp = mixed.copy(GREEN).lerp(RED, b);
        p.lamp.material.color.copy(lamp);
        p.lamp.material.emissive.copy(lamp);
        p.lamp.material.emissiveIntensity =
          b > 0.5
            ? 0.5 + 0.5 * Math.sin(seconds * 13 + i)
            : 0.7 + 0.4 * Math.sin(seconds * 5 + i * 1.9 + l * 2);
      });
      lane.broken = lane.brokenTo ? ease(lane.broken, 1, 9) : seconds - lane.mendAt > 1.2 ? 0 : lane.broken;
    });

    for (const s of sheets) {
      if (!s.sheet.visible) continue;
      const age = still ? 1 : Math.min(1, Math.max(0, (seconds - s.born) / 0.4));
      s.sheet.scale.setScalar(Math.max(0.001, age));
      s.sheet.position.y = s.y + (1 - age) ** 2 * 0.8;
      s.sheet.material.emissive.copy(GREEN);
      // The log keeps shining while the server lies in pieces.
      s.sheet.material.emissiveIntensity = (1 - age) * 0.8 + lanes[1]!.broken * 0.45;
    }

    flights = flights.filter((f) => {
      const t = still ? 1 : (seconds - f.start) / f.time;
      if (t < 0) return true;
      f.what.visible = true;
      const s = Math.min(1, t);
      const e = s * s * (3 - 2 * s);
      f.what.position.lerpVectors(f.from, f.to, e);
      f.what.position.y += Math.sin(e * Math.PI) * f.high;
      if (s < 1) return true;
      if (!f.stays) drop(f.what as Mesh);
      return false;
    });
    coins.flat().forEach((c, i) => {
      if (!c.visible) return;
      const resting = !flights.some((f) => f.what === c);
      c.rotation.y = still ? 0.25 : resting ? Math.sin(seconds * 1.3 + i) * 0.5 : seconds * 9;
      if (resting && !still) c.position.y = 0.46 + Math.sin(seconds * 2 + i) * 0.035;
    });
  }

  return {
    ready: stage.ready,
    show(beat) {
      if (beat < shown || beat === 0) clear();
      for (let b = beat < shown ? 1 : shown + 1; b <= beat; b++) ACTS[b]?.();
      shown = beat;
      stage.redraw();
      // Without motion a second drawing puts everything where it ends.
      if (still) requestAnimationFrame(stage.redraw);
    },
    dispose() {
      stop.abort();
      stage.dispose();
    },
  };
}
