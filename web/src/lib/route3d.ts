// The demo's three places as small models, and a coin that goes where the
// refund really is. The names stay normal text below the picture.
import { ConeGeometry, CylinderGeometry, Group, OrthographicCamera, type Color } from "three";
import { box, light, makeCoin, PAPER, PINE, part, RED, type Part } from "./three-parts";
import { openStage } from "./three-stage";

export interface RouteState {
  at: 0 | 1 | 2 | null;
  bad: boolean;
  done: boolean;
}
export interface Route3d {
  ready: Promise<void>;
  show(state: RouteState): void;
  burst(count: number, pays: boolean): void; // many requests at once, of which one may go through
  dispose(): void;
}

const WIDTH = 6; // each place gets 2, like the three columns of text

export function openRoute(host: HTMLElement, onLost: () => void): Route3d {
  const camera = new OrthographicCamera(-WIDTH / 2, WIDTH / 2, 1, -1, 0.1, 30);
  const stage = openStage(host, camera, {
    onLost,
    resize(width, height) {
      const half = (WIDTH / 2) * (height / width);
      camera.top = half;
      camera.bottom = -half;
      camera.updateProjectionMatrix();
    },
    frame,
  });
  const { scene, pointer, still } = stage;
  light(scene);
  const places = [-2, 0, 2].map((x) => {
    const place = new Group();
    place.position.x = x;
    scene.add(place);
    part(place, new CylinderGeometry(0.74, 0.78, 0.1, 64), PINE, 0, -0.05);
    return place;
  });
  const [shop, log, bank] = places as [Group, Group, Group];

  part(shop, box(0.8, 0.56, 0.54), PAPER, 0, 0.28);
  part(shop, box(0.2, 0.36, 0.03), PINE, -0.2, 0.18, 0.275);
  part(shop, box(0.32, 0.22, 0.03), "#8fb8a5", 0.15, 0.27, 0.275);
  for (let i = 0; i < 6; i++)
    part(shop, box(0.15, 0.04, 0.32), i % 2 ? PAPER : PINE, -0.375 + i * 0.15, 0.54, 0.36).rotation.x = 0.5;
  part(shop, box(0.86, 0.06, 0.6), PINE, 0, 0.6);

  const sheets = Array.from({ length: 7 }, (_, i) => {
    const r = 0.52 - i * 0.055;
    return part(
      log,
      new CylinderGeometry(r, r, 0.1 + i * 0.055, 64),
      i % 2 ? PINE : PAPER,
      0,
      (0.1 + i * 0.055) / 2,
    );
  });

  part(bank, box(1.02, 0.07, 0.66), PAPER, 0, 0.035);
  part(bank, box(0.92, 0.07, 0.56), PAPER, 0, 0.1);
  part(bank, box(0.7, 0.42, 0.34), PINE, 0, 0.34, -0.06);
  for (let i = 0; i < 4; i++)
    part(bank, new CylinderGeometry(0.05, 0.058, 0.42, 20), PAPER, -0.33 + i * 0.22, 0.34, 0.19);
  part(bank, box(0.94, 0.07, 0.58), PAPER, 0, 0.585);
  const roof = part(bank, new ConeGeometry(0.64, 0.24, 4, 1).rotateY(Math.PI / 4), PINE, 0, 0.74);
  roof.scale.z = 0.58;

  // The road between them, in dashes.
  const dashes = [-1, 1].flatMap((x) =>
    [-0.18, 0, 0.18].map((d) => part(scene, box(0.1, 0.03, 0.06), PINE, x + d, -0.05)),
  );

  const coin = makeCoin();
  scene.add(coin);
  // A few more for burst(), waiting out of sight.
  const flock = Array.from({ length: 10 }, () => {
    const one = makeCoin(0.72);
    one.visible = false;
    scene.add(one);
    return { one, leaves: 0, pays: false };
  });

  const HEIGHT: [number, number, number] = [1.0, 0.85, 1.22];
  let state: RouteState = { at: null, bad: false, done: false };
  const from = { x: -2, y: HEIGHT[0] };
  let left = -9;
  let now = 0;
  let red = 0;
  let fallen = 0;
  let size = 0;
  let sway = 0;
  let hits = 0; // how much the log is shaking from what arrives
  const goal = () => (state.done ? 2 : (state.at ?? 0));

  function frame(seconds: number, step: number) {
    now = seconds;
    const ease = (a: number, b: number, rate: number) =>
      still ? b : a + (b - a) * (1 - Math.exp(-rate * step));
    sway = ease(sway, pointer.x * 0.28, 5);
    camera.position.set(0, 4.1, 7);
    camera.lookAt(0, 0.36, 0);
    red = ease(red, state.bad ? 1 : 0, 7);
    fallen = ease(fallen, state.bad && state.at === 1 ? 1 : 0, 6);
    places.forEach((place, i) => {
      const here = state.done || state.at === i;
      place.rotation.y =
        -0.32 +
        sway +
        (state.bad && state.at === i && !still
          ? Math.sin(seconds * 30) * 0.05 * Math.exp(-(seconds - left) * 2)
          : 0);
      const wanted = here ? 1.1 : 1;
      place.scale.setScalar(ease(place.scale.x, wanted, 8));
      const blush = state.bad && state.at === i ? red : 0;
      for (const { material, userData } of place.children as Part[])
        material.color.copy(userData.color as Color).lerp(RED, blush * 0.6);
    });
    // The sheets of the log sink when the server stops, and come back in order.
    sheets.forEach((s, i) => {
      s.scale.y = Math.max(0.12, 1 - fallen * (0.35 + i * 0.09));
      const tall = 0.1 + i * 0.055;
      const wave = still || state.bad ? 0 : 0.018 * Math.sin(seconds * 1.8 - i * 0.7);
      s.position.y = (tall * s.scale.y) / 2 + wave;
    });
    dashes.forEach((d, i) => {
      const passed = state.done || coin.position.x > d.position.x - 0.05;
      d.scale.setScalar(
        ease(d.scale.x, size > 0.5 && passed ? 1.5 : 1, 8) + (still ? 0 : 0.03 * Math.sin(seconds * 2 - i)),
      );
    });
    const way = still ? 1 : Math.min(1, (seconds - left) / 0.7);
    const smooth = way * way * (3 - 2 * way);
    const to = goal();
    const x = (to - 1) * 2;
    coin.position.x = from.x + (x - from.x) * smooth;
    coin.position.y =
      from.y +
      (HEIGHT[to]! - from.y) * smooth +
      Math.sin(Math.PI * smooth) * (from.x === x ? 0.16 : 0.5) +
      (still ? 0 : 0.03 * Math.sin(seconds * 2.4));
    coin.position.z = 0.1;
    coin.rotation.y = still ? 0.3 : 0.5 * Math.sin(seconds * 1.5) + (1 - smooth) * 6.3;
    size = ease(size, state.at === null && !state.done ? 0 : 1, 8);
    coin.scale.setScalar(Math.max(0.001, size));

    hits *= Math.exp(-6 * step);
    log.position.y = -0.05 * hits;
    flock.forEach((f, i) => {
      if (!f.one.visible) return;
      const t = seconds - f.leaves;
      if (t < 0) return void f.one.scale.setScalar(0.001);
      const lane = (i % 5) * 0.13 - 0.26;
      const arrive = Math.min(1, t / 0.75);
      if (arrive < 1) {
        f.one.position.set(
          -2 + 2 * arrive,
          HEIGHT[0] + (HEIGHT[1] - HEIGHT[0]) * arrive + Math.sin(Math.PI * arrive) * (0.14 + (i % 3) * 0.09),
          0.1 + lane * Math.sin(Math.PI * arrive),
        );
        f.one.scale.setScalar(Math.min(1, t * 8));
      } else if (f.pays) {
        const on = Math.min(1, Math.max(0, t - 1) / 0.8);
        f.one.position.set(
          2 * on,
          HEIGHT[1] + (HEIGHT[2] - HEIGHT[1]) * on + Math.sin(Math.PI * on) * 0.4,
          0.1,
        );
        if (t > 3.2) f.one.scale.setScalar(Math.max(0.001, 1 - (t - 3.2) * 3));
        if (t > 3.6) f.one.visible = false;
      } else {
        // The log knows this one already: it sinks in and is gone.
        if (t - step < 0.75) hits = Math.min(1.4, hits + 0.5);
        const gone = Math.min(1, (t - 0.75) / 0.35);
        f.one.position.set(0, HEIGHT[1] - gone * 0.5, 0.1);
        f.one.scale.setScalar(Math.max(0.001, 1 - gone));
        if (gone >= 1) f.one.visible = false;
      }
      f.one.rotation.y = seconds * 4 + i;
    });
  }

  return {
    ready: stage.ready,
    show(next) {
      if (next.at === state.at && next.bad === state.bad && next.done === state.done) return;
      from.x = next.at === null ? -2 : coin.position.x;
      from.y = next.at === null ? HEIGHT[0] : coin.position.y;
      left = now;
      state = next;
      stage.redraw();
    },
    burst(count, pays) {
      if (still) return;
      flock.forEach((f, i) => {
        f.one.visible = i < count;
        f.leaves = now + i * 0.07;
        f.pays = pays && i === 0;
      });
      stage.redraw();
    },
    dispose: stage.dispose,
  };
}
