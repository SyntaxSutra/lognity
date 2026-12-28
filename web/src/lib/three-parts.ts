// Light, paper and pine: what the small models have in common.
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  type BufferGeometry,
  type Object3D,
  type Scene,
} from "three";

export const PINE = "#1d6549";
export const PAPER = "#f6f4ee";
export const RED = new Color("#c23a30");

export function light(scene: Scene): void {
  scene.add(new HemisphereLight("#fffaf0", "#5d6b60", 1.7));
  const sun = new DirectionalLight("#fff4dc", 2.8);
  sun.position.set(-3, 6, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 3, bottom: -3, near: 1, far: 14 });
  sun.shadow.normalBias = 0.02;
  scene.add(sun);
}
export type Part = Mesh<BufferGeometry, MeshStandardMaterial>;
export function part(
  to: Object3D,
  geometry: BufferGeometry,
  color: string,
  x: number,
  y: number,
  z = 0,
): Part {
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color, roughness: 0.7 }));
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.userData.color = new Color(color);
  to.add(mesh);
  return mesh;
}
export const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);
export function makeCoin(size = 1): Group {
  const coin = new Group();
  part(
    coin,
    new CylinderGeometry(0.19 * size, 0.19 * size, 0.05 * size, 48).rotateX(Math.PI / 2),
    PAPER,
    0,
    0,
  );
  part(
    coin,
    new CylinderGeometry(0.14 * size, 0.14 * size, 0.062 * size, 48).rotateX(Math.PI / 2),
    PINE,
    0,
    0,
  );
  return coin;
}
