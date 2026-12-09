import { useEffect, useState } from 'react';
import * as THREE from 'three';
import type { PipeMask } from '../core/pipe';
import { addLights, buildPipe, outlineMaterial, PALETTE, pipeGeometries, pipeMaterial, VIEW_DIR } from './pipe3d';

/**
 * 3D 用の部品画像。盤面の初期の向きのまま、盤面と同じ視点から描く。
 * 盤面を回しても部品の絵は回さない（固定）ので、一度描いたら使い回す。
 */
const cache = new Map<PipeMask, string>();
let shared: {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  holder: THREE.Group;
  geo: ReturnType<typeof pipeGeometries>;
  body: THREE.Material;
  flange: THREE.Material;
} | null = null;

function setup() {
  if (shared) return shared;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(112, 112, false);
  const scene = new THREE.Scene();
  addLights(scene);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  // マスの枠（向きの手がかり）
  const frame = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
    new THREE.LineBasicMaterial({ color: PALETTE.grid }),
  );
  scene.add(frame);
  const holder = new THREE.Group();
  scene.add(holder);
  shared = {
    renderer,
    scene,
    camera,
    holder,
    geo: pipeGeometries(),
    body: pipeMaterial(PALETTE.pipe),
    flange: outlineMaterial(),
  };
  return shared;
}

function cached(masks: readonly PipeMask[]): boolean {
  return masks.every((m) => cache.has(m));
}

function renderIcons(masks: readonly PipeMask[]): string[] {
  const todo = masks.filter((m) => !cache.has(m));
  if (todo.length) {
    for (const [m, url] of draw(todo)) cache.set(m, url);
  }
  return masks.map((m) => cache.get(m)!);
}

function draw(masks: readonly PipeMask[]): [PipeMask, string][] {
  const s = setup();
  const pos = VIEW_DIR.clone().normalize().multiplyScalar(2.35);
  s.camera.position.copy(pos);
  s.camera.up.set(0, 1, 0);
  s.camera.lookAt(0, 0, 0);
  return masks.map((m) => {
    s.holder.clear();
    s.holder.add(buildPipe(m, s.geo, s.body, s.flange));
    s.renderer.render(s.scene, s.camera);
    return [m, s.renderer.domElement.toDataURL('image/png')];
  });
}

interface Props {
  masks: readonly PipeMask[];
  /** 棚の行の先頭に置く部品（そこで改行する） */
  rowStarts?: ReadonlySet<PipeMask>;
  /** 部品ごとの選択キー（ボタンの隅に表示） */
  keyOf?: ReadonlyMap<PipeMask, string>;
  selected: PipeMask | null;
  onSelect(m: PipeMask): void;
}

export default function Parts3D({ masks, rowStarts, keyOf, selected, onSelect }: Props) {
  const [urls, setUrls] = useState<string[]>(() => (cached(masks) ? renderIcons(masks) : []));
  useEffect(() => {
    if (!cached(masks) || urls.length !== masks.length) setUrls(renderIcons(masks));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [masks]);
  return (
    <>
      {masks.map((m, i) => (
        <button key={m} data-mask={m} className={'pick' + (selected === m ? ' on' : '') + (rowStarts?.has(m) ? ' row-start' : '')} onClick={() => onSelect(m)} title={`この向きのパイプを置く (${keyOf?.get(m) ?? ''})`}>
          {urls[i] ? <img src={urls[i]} className="pipe-img" alt="" draggable={false} /> : <span className="pipe-img" />}
          {keyOf?.get(m) && <kbd className="pick-key">{keyOf.get(m)}</kbd>}
        </button>
      ))}
    </>
  );
}
