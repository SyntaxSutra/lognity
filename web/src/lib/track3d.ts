// The way of one refund through the engine, as six small models. A bolt strikes
// where the chosen experiment fails. Clicking the track chooses another place.
import {
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  OrthographicCamera,
  Plane,
  Raycaster,
  Shape,
  TorusGeometry,
  Vector3,
} from "three";
import { box, light, makeCoin, PAPER, PINE, part, RED, type Part } from "./three-parts";
import { openStage } from "./three-stage";

export interface Track3d {
  ready: Promise<void>;
  strike(at: number): void;
  dispose(): void;
}

const WIDTH = 6; // each of the six stages gets 1, like the columns of text below
const place = (at: number) => at - 2.5;
const TRAVEL = 1.5;
const LOOP = 5.2;

export function openTrack(host: HTMLElement, onLost: () => void, onPick: (at: number) => void): Track3d {
  const camera = new OrthographicCamera(-WIDTH / 2, WIDTH / 2, 1, -1, 0.1, 30);
  const stage = openStage(host, camera, {
    onLost,
    frame,
    resize(width, height) {
      const half = (WIDTH / 2) * (height / width);
      camera.top = half;
      camera.bottom = -half;
      camera.updateProjectionMatrix();
    },
  });
  const { scene, pointer, still } = stage;
  light(scene);
  camera.position.set(0, 4.1, 7);
  camera.lookAt(0, 0.36, 0);

  const road = part(scene, box(5.1, 0.04, 0.12), "#b9b5a6", 0, -0.06);
  road.castShadow = false;
  const stops = Array.from({ length: 6 }, (_, i) => {
    const stop = new Group();
    stop.position.x = place(i);
    scene.add(stop);
    part(stop, new CylinderGeometry(0.36, 0.38, 0.08, 48), PINE, 0, -0.04);
    return stop;
  });
  const [request, write, sync, pay, record, done] = stops as [Group, Group, Group, Group, Group, Group];
  // A letter.
  part(request, box(0.42, 0.28, 0.05), PAPER, 0, 0.17);
  for (const side of [-1, 1])
    part(request, box(0.25, 0.025, 0.02), PINE, side * 0.1, 0.22, 0.035).rotation.z = side * 0.6;
  // Sheets of paper.
  for (let i = 0; i < 4; i++)
    part(write, box(0.36, 0.035, 0.28), i % 2 ? PINE : PAPER, 0, 0.02 + i * 0.045).rotation.y = i * 0.16;
  // A disk.
  part(sync, box(0.46, 0.08, 0.4), PAPER, 0, 0.04);
  const platter = part(sync, new CylinderGeometry(0.17, 0.17, 0.03, 40), "#8fb8a5", 0, 0.1);
  part(sync, new CylinderGeometry(0.045, 0.045, 0.05, 24), PINE, 0, 0.12);
  part(sync, box(0.2, 0.02, 0.03), PINE, 0.1, 0.14, 0.1).rotation.y = 0.6;
  // Coins.
  for (let i = 0; i < 4; i++)
    part(
      pay,
      new CylinderGeometry(0.17, 0.17, 0.05, 40),
      i % 2 ? PINE : PAPER,
      0.02 * Math.sin(i * 2),
      0.03 + i * 0.056,
    );
  // An open book.
  for (const side of [-1, 1]) {
    part(record, box(0.22, 0.05, 0.32), PAPER, side * 0.11, 0.08).rotation.z = side * 0.22;
    part(record, box(0.23, 0.02, 0.34), PINE, side * 0.115, 0.045).rotation.z = side * 0.22;
  }
  // A ring around a filled dot.
  part(done, new TorusGeometry(0.17, 0.035, 16, 48), PAPER, 0, 0.23);
  part(done, new CylinderGeometry(0.08, 0.08, 0.05, 32).rotateX(Math.PI / 2), PAPER, 0, 0.23);

  const coin = makeCoin(0.7);
  scene.add(coin);
  const zig = new Shape();
  (
    [
      [0.06, 0.5],
      [-0.16, 0.16],
      [-0.01, 0.18],
      [-0.08, -0.16],
      [0.17, 0.24],
      [0.02, 0.23],
    ] as const
  ).forEach(([x, y], i) => (i ? zig.lineTo(x, y) : zig.moveTo(x, y)));
  const bolt = part(
    scene,
    new ExtrudeGeometry(zig, {
      depth: 0.07,
      bevelEnabled: true,
      bevelSize: 0.012,
      bevelThickness: 0.012,
      bevelSegments: 2,
    }),
    "#c23a30",
    0,
    0,
  );
  bolt.material.emissive.set("#c23a30");
  bolt.material.emissiveIntensity = 0.35;
  const mark = part(scene, new TorusGeometry(0.2, 0.014, 8, 48).rotateX(Math.PI / 2), PINE, 0, 0.01, 0.42); // follows the pointer
  mark.castShadow = false;

  const ASH = new Color("#a5a295");
  let at = 3.4;
  let began = 0;
  let now = 0;
  const ray = new Raycaster();
  const floor = new Plane(new Vector3(0, 1, 0), 0);
  const hit = new Vector3();
  // Where on the track the pointer is, or null.
  const under = () => {
    if (!stage.inside()) return null;
    ray.setFromCamera(pointer, camera);
    return ray.ray.intersectPlane(floor, hit) ? Math.max(0, Math.min(5, hit.x + 2.5)) : null;
  };
  const stop = new AbortController();
  host.addEventListener(
    "click",
    () => {
      const chosen = under();
      if (chosen !== null) onPick(chosen);
    },
    { signal: stop.signal },
  );
  host.style.cursor = "pointer";

  function frame(seconds: number, step: number) {
    now = seconds;
    const ease = (a: number, b: number, rate: number) =>
      still ? b : a + (b - a) * (1 - Math.exp(-rate * step));
    let t = still ? LOOP - 1 : seconds - began;
    if (t > LOOP) {
      began = seconds;
      t = 0;
    }
    const way = Math.min(1, t / TRAVEL);
    const smooth = way * way * (3 - 2 * way);
    const reached = at * smooth;
    const struck = way >= 1;
    const after = Math.max(0, t - TRAVEL);
    const over = under();
    camera.position.x = ease(camera.position.x, stage.inside() ? pointer.x * 0.5 : 0, 4);
    camera.lookAt(0, 0.36, 0);

    stops.forEach((s, i) => {
      const passed = reached >= i - 0.05;
      const near = Math.max(0, 1 - Math.abs(reached - i) * 2);
      const hover = over === null ? 0 : Math.max(0, 1 - Math.abs(over - i));
      const jolt =
        struck && !still
          ? Math.sin(after * 40 + i) * 0.07 * Math.exp(-after * 5) * Math.exp(-Math.abs(i - at))
          : 0;
      s.position.y = ease(s.position.y, near * 0.08 + hover * 0.07, 12) + jolt * 0.5;
      s.rotation.y = -0.32 + jolt;
      for (const { material, userData } of s.children as Part[])
        material.color.lerp(passed ? (userData.color as Color) : ASH, still ? 1 : 1 - Math.exp(-9 * step));
    });
    if (!still) platter.rotation.y = seconds * 3;

    coin.position.set(
      place(reached),
      0.62 + (still ? 0 : Math.abs(Math.sin(way * at * Math.PI)) * 0.14),
      0.12,
    );
    coin.rotation.y = still ? 0.4 : seconds * 2.2;
    // Hit: it tips over and lies there until the next round.
    const fall = struck ? Math.min(1, after * 3.2) : 0;
    coin.position.y -= fall * fall * 0.5;
    coin.position.z += fall * 0.34;
    coin.rotation.x = -fall * 1.35;
    if (fall) coin.rotation.y = 0.4;
    coin.scale.setScalar(
      Math.max(0.001, Math.min(1, t * 5) * (t > LOOP - 0.3 && !still ? (LOOP - t) / 0.3 : 1)),
    );
    for (const { material, userData } of coin.children as Part[])
      material.color.copy(userData.color as Color).lerp(RED, fall * 0.55);

    // The bolt waits above its place, and comes down.
    const drop = struck ? 1 - Math.pow(1 - Math.min(1, after * 6), 3) : 0;
    bolt.position.set(
      ease(bolt.position.x, place(at), 9),
      1.02 - drop * 0.42 + (still || struck ? 0 : 0.03 * Math.sin(seconds * 4)),
      0.2,
    );
    bolt.scale.setScalar(struck ? 1 + 0.35 * Math.exp(-after * 6) : 0.8);
    bolt.material.emissiveIntensity = 0.35 + (struck ? 1.6 * Math.exp(-after * 5) : 0);
    mark.visible = over !== null;
    if (over !== null) mark.position.x = place(over);
  }

  return {
    ready: stage.ready,
    strike(next) {
      at = next;
      began = now;
      stage.redraw();
    },
    dispose() {
      stop.abort();
      stage.dispose();
    },
  };
}
