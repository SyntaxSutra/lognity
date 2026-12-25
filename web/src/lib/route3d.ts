// The demo's three places as small models, and a coin that goes where the
// refund really is. The names stay normal text below the picture.
import { BoxGeometry, Color, ConeGeometry, CylinderGeometry, DirectionalLight, Group, HemisphereLight, Mesh, MeshStandardMaterial, OrthographicCamera, type BufferGeometry } from "three";
import { openStage } from "./three-stage";

export interface RouteState { at: 0 | 1 | 2 | null; bad: boolean; done: boolean }
export interface Route3d { show(state: RouteState): void; dispose(): void }

const WIDTH = 6; // each place gets 2, like the three columns of text
const PINE = "#1d6549";
const PAPER = "#f6f4ee";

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
  scene.add(new HemisphereLight("#fffaf0", "#5d6b60", 1.7));
  const sun = new DirectionalLight("#fff4dc", 2.8);
  sun.position.set(-3, 6, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 3, bottom: -3, near: 1, far: 14 });
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  const part = (to: Group, geometry: BufferGeometry, color: string, x: number, y: number, z = 0) => {
    const mesh = new Mesh(geometry, new MeshStandardMaterial({ color, roughness: 0.7 }));
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.color = new Color(color);
    to.add(mesh);
    return mesh;
  };
  const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);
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
  for (let i = 0; i < 6; i++) part(shop, box(0.15, 0.04, 0.32), i % 2 ? PAPER : PINE, -0.375 + i * 0.15, 0.54, 0.36).rotation.x = 0.5;
  part(shop, box(0.86, 0.06, 0.6), PINE, 0, 0.6);

  const sheets = Array.from({ length: 7 }, (_, i) => {
    const r = 0.52 - i * 0.055;
    return part(log, new CylinderGeometry(r, r, 0.1 + i * 0.055, 64), i % 2 ? PINE : PAPER, 0, (0.1 + i * 0.055) / 2);
  });

  part(bank, box(1.02, 0.07, 0.66), PAPER, 0, 0.035);
  part(bank, box(0.92, 0.07, 0.56), PAPER, 0, 0.1);
  part(bank, box(0.7, 0.42, 0.34), PINE, 0, 0.34, -0.06);
  for (let i = 0; i < 4; i++) part(bank, new CylinderGeometry(0.05, 0.058, 0.42, 20), PAPER, -0.33 + i * 0.22, 0.34, 0.19);
  part(bank, box(0.94, 0.07, 0.58), PAPER, 0, 0.585);
  const roof = part(bank, new ConeGeometry(0.64, 0.24, 4, 1).rotateY(Math.PI / 4), PINE, 0, 0.74);
  roof.scale.z = 0.58;

  // The road between them, in dashes.
  const dashes = [-1, 1].flatMap((x) => [-0.18, 0, 0.18].map((d) => part(scene as unknown as Group, box(0.1, 0.03, 0.06), PINE, x + d, -0.05)));

  const coin = new Group();
  part(coin, new CylinderGeometry(0.19, 0.19, 0.05, 48).rotateX(Math.PI / 2), PAPER, 0, 0);
  part(coin, new CylinderGeometry(0.14, 0.14, 0.062, 48).rotateX(Math.PI / 2), PINE, 0, 0);
  scene.add(coin);

  const RED = new Color("#c23a30");
  const HEIGHT: [number, number, number] = [1.0, 0.85, 1.22];
  let state: RouteState = { at: null, bad: false, done: false };
  const from = { x: -2, y: HEIGHT[0] };
  let left = -9;
  let now = 0;
  let red = 0;
  let fallen = 0;
  let size = 0;
  let sway = 0;
  const goal = () => (state.done ? 2 : (state.at ?? 0));

  function frame(seconds: number, step: number) {
    now = seconds;
    const ease = (a: number, b: number, rate: number) => (still ? b : a + (b - a) * (1 - Math.exp(-rate * step)));
    sway = ease(sway, pointer.x * 0.28, 5);
    camera.position.set(0, 4.1, 7);
    camera.lookAt(0, 0.36, 0);
    red = ease(red, state.bad ? 1 : 0, 7);
    fallen = ease(fallen, state.bad && state.at === 1 ? 1 : 0, 6);
    places.forEach((place, i) => {
      const here = state.done || state.at === i;
      place.rotation.y = -0.32 + sway + (state.bad && state.at === i && !still ? Math.sin(seconds * 30) * 0.05 * Math.exp(-(seconds - left) * 2) : 0);
      const wanted = here ? 1.1 : 1;
      place.scale.setScalar(ease(place.scale.x, wanted, 8));
      const blush = state.bad && state.at === i ? red : 0;
      for (const { material, userData } of place.children as Mesh<BufferGeometry, MeshStandardMaterial>[]) material.color.copy(userData.color as Color).lerp(RED, blush * 0.6);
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
      d.scale.setScalar(ease(d.scale.x, size > 0.5 && passed ? 1.5 : 1, 8) + (still ? 0 : 0.03 * Math.sin(seconds * 2 - i)));
    });
    const way = still ? 1 : Math.min(1, (seconds - left) / 0.7);
    const smooth = way * way * (3 - 2 * way);
    const to = goal();
    const x = (to - 1) * 2;
    coin.position.x = from.x + (x - from.x) * smooth;
    coin.position.y = from.y + (HEIGHT[to]! - from.y) * smooth + Math.sin(Math.PI * smooth) * (from.x === x ? 0.16 : 0.5) + (still ? 0 : 0.03 * Math.sin(seconds * 2.4));
    coin.position.z = 0.1;
    coin.rotation.y = still ? 0.3 : 0.5 * Math.sin(seconds * 1.5) + (1 - smooth) * 6.3;
    size = ease(size, state.at === null && !state.done ? 0 : 1, 8);
    coin.scale.setScalar(Math.max(0.001, size));
  }

  return {
    show(next) {
      if (next.at === state.at && next.bad === state.bad && next.done === state.done) return;
      from.x = next.at === null ? -2 : coin.position.x;
      from.y = next.at === null ? HEIGHT[0] : coin.position.y;
      left = now;
      state = next;
      stage.redraw();
    },
    dispose: stage.dispose,
  };
}
