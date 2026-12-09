import * as THREE from 'three';
import type { Dir } from '../core/dirs';
import { type PipeMask, pipeDirs } from '../core/pipe';

/** 盤面座標の方向 → ワールド座標（ワールドの Y が層の上方向、Z が盤面の Y） */
export const DIR_WORLD: readonly THREE.Vector3[] = [
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(0, 0, -1),
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, -1, 0),
];

/** 白黒のフラットな配色 */
export const PALETTE = {
  pipe: 0xffffff,
  water: 0x2a2a2a,
  outline: 0x111111,
  grid: 0xd2d2d2,
  gridFocus: 0x7a7a7a,
  cross: 0xb4b4b4,
  loose: 0x111111,
  block: 0xc4c4c4,
};

export const PIPE_R = 0.16;
const OUTLINE = 0.028;
/** 管の口の縁の太さ */
const RIM = 0.04;

/** 陰影を3段階に量子化した、フラットに近い材質（グラデーションなし） */
let toonRamp: THREE.DataTexture | null = null;
function ramp() {
  if (toonRamp) return toonRamp;
  const data = new Uint8Array([150, 150, 150, 255, 210, 210, 210, 255, 255, 255, 255, 255]);
  toonRamp = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  toonRamp.minFilter = THREE.NearestFilter;
  toonRamp.magFilter = THREE.NearestFilter;
  toonRamp.needsUpdate = true;
  return toonRamp;
}

export function pipeMaterial(color: number, opts: { emissive?: number; fade?: boolean } = {}) {
  return new THREE.MeshToonMaterial({
    color,
    emissive: opts.emissive ?? 0x000000,
    gradientMap: ramp(),
    transparent: !!opts.fade,
    opacity: opts.fade ? 0.18 : 1,
    depthWrite: !opts.fade,
  });
}

/** 輪郭線（裏面だけを少し太らせて描く） */
export function outlineMaterial(fade = false) {
  return new THREE.MeshBasicMaterial({
    color: PALETTE.outline,
    side: THREE.BackSide,
    transparent: fade,
    opacity: fade ? 0.15 : 1,
    depthWrite: !fade,
  });
}

/** 共有ジオメトリ（使い回して dispose をまとめる） */
export function pipeGeometries() {
  return {
    seg: new THREE.CylinderGeometry(PIPE_R, PIPE_R, 0.5, 24, 1, true),
    segLine: new THREE.CylinderGeometry(PIPE_R + OUTLINE, PIPE_R + OUTLINE, 0.5, 24, 1, true),
    joint: new THREE.SphereGeometry(PIPE_R, 24, 16),
    jointLine: new THREE.SphereGeometry(PIPE_R + OUTLINE, 24, 16),
    cross: new THREE.BoxGeometry(0.22, 0.035, 0.035),
    /** 管の口の縁（黒い輪）と、口の中（濃い灰色の円） */
    rim: new THREE.RingGeometry(PIPE_R - RIM, PIPE_R + OUTLINE, 24),
    mouth: new THREE.CircleGeometry(PIPE_R - RIM, 24),
  };
}
export type PipeGeometries = ReturnType<typeof pipeGeometries>;

const UP = new THREE.Vector3(0, 1, 0);

/**
 * 中心 (0,0,0) のマスに置いたパイプ。各方向に半マスの管と中央の継ぎ目。
 * vScale は層方向の間隔（層の間を空けて表示するため）。
 */
export function buildPipe(
  mask: PipeMask,
  geo: PipeGeometries,
  body: THREE.Material,
  line: THREE.Material,
  vScale = 1,
): THREE.Group {
  const g = new THREE.Group();
  for (const d of pipeDirs(mask)) addArm(g, d, geo, body, line, vScale);
  g.add(new THREE.Mesh(geo.joint, body), new THREE.Mesh(geo.jointLine, line));
  return g;
}

/** 輪郭の材質ごとの、管の口用の材質（両面・半透明の設定を引き継ぐ） */
const mouthMats = new WeakMap<THREE.Material, { rim: THREE.Material; mouth: THREE.Material }>();
function mouthMaterials(line: THREE.Material) {
  let m = mouthMats.get(line);
  if (!m) {
    const fade = line.transparent;
    const make = (color: number) =>
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: fade, opacity: line.opacity, depthWrite: !fade });
    m = { rim: make(PALETTE.outline), mouth: make(0x6a6a6a) };
    mouthMats.set(line, m);
  }
  return m;
}
const FACE = new THREE.Vector3(0, 0, 1);

/** 方向 d へ伸びる半マスの管。端は口の形（黒い縁と濃い灰色の穴）で閉じて、形を読み取りやすくする */
export function addArm(g: THREE.Object3D, d: Dir, geo: PipeGeometries, body: THREE.Material, line: THREE.Material, vScale = 1) {
  const len = d >= 4 ? vScale : 1;
  const mm = mouthMaterials(line);
  for (const [gm, m] of [
    [geo.rim, mm.rim],
    [geo.mouth, mm.mouth],
  ] as const) {
    const mesh = new THREE.Mesh(gm, m);
    mesh.position.copy(DIR_WORLD[d]).multiplyScalar(0.5 * len - 0.002);
    mesh.quaternion.setFromUnitVectors(FACE, DIR_WORLD[d]);
    g.add(mesh);
  }
  for (const [gm, m] of [
    [geo.seg, body],
    [geo.segLine, line],
  ] as const) {
    const mesh = new THREE.Mesh(gm, m);
    mesh.position.copy(DIR_WORLD[d]).multiplyScalar(0.25 * len);
    mesh.quaternion.setFromUnitVectors(UP, DIR_WORLD[d]);
    mesh.scale.set(1, len, 1);
    g.add(mesh);
  }
}

/** 空きマスの印：小さな＋ */
export function buildCross(geo: PipeGeometries, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const a = new THREE.Mesh(geo.cross, mat);
  const b = new THREE.Mesh(geo.cross, mat);
  b.rotation.y = Math.PI / 2;
  g.add(a, b);
  return g;
}

export function addLights(scene: THREE.Scene) {
  scene.add(new THREE.AmbientLight(0xffffff, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(4, 10, 6);
  scene.add(key);
}

/** 視点（注視点→カメラ）の向き。カメラは回さず、盤面のほうを回す。部品棚の絵も同じ向きから描く */
export const VIEW_DIR = new THREE.Vector3(0.9, 1.5, 1.9);

/** 整数の回転行列（view3d.ts の Orient）を three.js の四元数にする */
export function orientQuaternion(o: readonly number[]): THREE.Quaternion {
  const m = new THREE.Matrix4().set(o[0], o[1], o[2], 0, o[3], o[4], o[5], 0, o[6], o[7], o[8], 0, 0, 0, 0, 1);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}
