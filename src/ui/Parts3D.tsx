import { useEffect, useState } from 'react';
import * as THREE from 'three';
import type { PipeMask } from '../core/pipe';
import { addLights, buildPipe, outlineMaterial, PALETTE, pipeGeometries, pipeMaterial, VIEW_DIR } from './pipe3d';
import { type Theme, useTheme } from './theme';

/**
 * 3D 用の部品画像。盤面の初期の向きのまま、盤面と同じ視点から描く。
 * 盤面を回しても部品の絵は回さない（固定）ので、一度描いたら使い回す（テーマごと）。
 */
const cache = new Map<string, string>();
const key = (theme: Theme, m: PipeMask) => `${theme}:${m}`;
let shared: {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  holder: THREE.Group;
  geo: ReturnType<typeof pipeGeometries>;
  frameMat: THREE.LineBasicMaterial;
  body: THREE.Material;
  flange: THREE.Material;
  theme: Theme;
} | null = null;

function setup(theme: Theme) {
  if (shared && shared.theme !== theme) {
    // テーマが変わったら材質だけ作り直す
    shared.body.dispose();
    shared.flange.dispose();
    shared.body = pipeMaterial(PALETTE.pipe);
    shared.flange = outlineMaterial();
    shared.frameMat.color.setHex(PALETTE.grid);
    shared.theme = theme;
  }
  if (shared) return shared;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(112, 112, false);
  const scene = new THREE.Scene();
  addLights(scene);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  // マスの枠（向きの手がかり）
  const frameMat = new THREE.LineBasicMaterial({ color: PALETTE.grid });
  const frame = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), frameMat);
  scene.add(frame);
  const holder = new THREE.Group();
  scene.add(holder);
  shared = {
    renderer,
    scene,
    camera,
    holder,
    geo: pipeGeometries(),
    frameMat,
    body: pipeMaterial(PALETTE.pipe),
    flange: outlineMaterial(),
    theme,
  };
  return shared;
}

function cached(theme: Theme, masks: readonly PipeMask[]): boolean {
  return masks.every((m) => cache.has(key(theme, m)));
}

function renderIcons(theme: Theme, masks: readonly PipeMask[]): string[] {
  const todo = masks.filter((m) => !cache.has(key(theme, m)));
  if (todo.length) {
    for (const [m, url] of draw(theme, todo)) cache.set(key(theme, m), url);
  }
  return masks.map((m) => cache.get(key(theme, m))!);
}

function draw(theme: Theme, masks: readonly PipeMask[]): [PipeMask, string][] {
  const s = setup(theme);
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
  const theme = useTheme();
  const [urls, setUrls] = useState<string[]>(() => (cached(theme, masks) ? renderIcons(theme, masks) : []));
  useEffect(() => {
    setUrls(renderIcons(theme, masks));
  }, [masks, theme]);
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
