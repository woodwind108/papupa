import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Board } from '../core/puzzle';
import type { Analysis, Pipes } from '../core/analyze';
import { type Dir } from '../core/dirs';
import { edgeCells } from '../core/edit';
import type { HintView } from './hint';
import type { Tool, ViewCommand } from './Board2D';
import { addArm, addLights, buildCross, buildPipe, DIR_WORLD, outlineMaterial, PALETTE, pipeGeometries, orientQuaternion, pipeMaterial, VIEW_DIR } from './pipe3d';
import type { Orient, Turn } from './view3d';
import { useTheme } from './theme';

export type LayerMode = 'all' | 'below' | 'only';

interface Props {
  board: Board;
  pipes: Pipes;
  analysis: Analysis;
  tool: Tool;
  focusLayer: number;
  layerMode: LayerMode;
  hint: HintView | null;
  cleared: boolean;
  view?: ViewCommand;
  /** 盤面の向き（90° 単位の回転）。矢印ボタンでだけ変わる */
  orient: Orient;
  locked?: boolean;
  onTap(cell: number): void;
  onRemove(cell: number): void;
  onHover?(cell: number): void;
  /** タッチパッドの2本指スワイプで盤面を回すとき */
  onTurn?(t: Turn): void;
}

const LAYER_GAP = 1.25;

interface ThreeState {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  /** 盤面全体を回すための親 */
  pivot: THREE.Group;
  content: THREE.Group;
  picks: THREE.Mesh[];
  hoverBox: THREE.LineSegments;
  waterMats: { mat: THREE.MeshToonMaterial; dist: number }[];
  raycaster: THREE.Raycaster;
  center: (i: number) => THREE.Vector3;
  disposeList: { dispose(): void }[];
  /** 盤面の向きの目標（pivot.quaternion をここへ近づける） */
  goal: THREE.Quaternion;
}

export function Board3D(props: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const three = useRef<ThreeState | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const { board } = props;

  // ---------------------------------------------------------------- 初期化
  useEffect(() => {
    const wrap = wrapRef.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    wrap.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    // 奥ほど背景色に溶ける（手前を少しだけ目立たせる）。距離は毎フレーム合わせる
    const fog = new THREE.Fog(PALETTE.bg, 1, 100);
    scene.fog = fog;
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    const span = Math.max(board.width, board.height, board.depth * LAYER_GAP);
    camera.position.copy(VIEW_DIR).multiplyScalar(span);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    // 自由回転はしない。向きは回転ボタンで 90° ずつ変える（部品棚の絵と一致させるため）
    controls.enableRotate = false;
    controls.screenSpacePanning = true;
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.minDistance = span * 0.6;
    controls.maxDistance = span * 4;
    addLights(scene);
    const pivot = new THREE.Group();
    pivot.quaternion.copy(orientQuaternion(propsRef.current.orient));
    scene.add(pivot);
    const content = new THREE.Group();
    pivot.add(content);
    const hoverBox = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: PALETTE.hover }),
    );
    hoverBox.visible = false;
    pivot.add(hoverBox);
    const center = (i: number) => {
      const [x, y, z] = board.cells[i];
      return new THREE.Vector3(
        x - (board.width - 1) / 2,
        (z - (board.depth - 1) / 2) * LAYER_GAP,
        y - (board.height - 1) / 2,
      );
    };
    three.current = {
      renderer,
      scene,
      camera,
      controls,
      pivot,
      content,
      picks: [],
      hoverBox,
      waterMats: [],
      raycaster: new THREE.Raycaster(),
      center,
      disposeList: [],
      goal: pivot.quaternion.clone(),
    };

    const resize = () => {
      const r = wrap.getBoundingClientRect();
      if (!r.width || !r.height) return;
      renderer.setSize(r.width, r.height, false);
      camera.aspect = r.width / r.height;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();

    let raf = 0;
    const clock = new THREE.Clock();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const dt = clock.getDelta();
      const st = three.current!;
      // 盤面を目標の向きまで回す（約 0.25 秒で 90°）
      if (!st.pivot.quaternion.equals(st.goal)) st.pivot.quaternion.rotateTowards(st.goal, dt * 6.5);
      controls.update();
      {
        const dist = camera.position.distanceTo(controls.target);
        const span = Math.max(board.width, board.height, board.depth * LAYER_GAP);
        fog.near = dist - span * 0.2;
        fog.far = dist + span * 2.2;
      }
      const t = clock.getElapsedTime();
      // 水の流れ：水源からの距離に沿って明るさの波を進める
      for (const { mat, dist } of three.current!.waterMats)
        mat.emissiveIntensity = 0.5 + 0.5 * Math.sin(t * 4 - dist * 0.9);
      renderer.render(scene, camera);
    };
    loop();

    // ---------------------------------------------------------------- 操作
    // タップ = 配置、右クリック・長押し = 撤去、ドラッグ = 視点の移動、右ドラッグ = 盤面を 90° ずつ回す
    type Press = { cell: number; x: number; y: number; button: number; id: number; timer: number; fired: boolean } | null;
    let press: Press = null;
    let hover = -1;
    const pick = (e: PointerEvent): number => {
      const st = three.current!;
      const r = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      st.raycaster.setFromCamera(ndc, camera);
      const hit = st.raycaster.intersectObjects(st.picks, false)[0];
      return hit ? (hit.object.userData.cell as number) : -1;
    };
    const setHover = (c: number) => {
      if (c === hover) return;
      hover = c;
      const st = three.current!;
      st.hoverBox.visible = c >= 0;
      if (c >= 0) st.hoverBox.position.copy(st.center(c));
      propsRef.current.onHover?.(c);
    };
    // 右ドラッグ：動かした向きに盤面を回す（DRAG_STEP 動かすごとに1段）。動かさずに離したら撤去
    const DRAG_STEP = 70;
    let rdrag: { id: number; x: number; y: number; cell: number; moved: boolean } | null = null;
    const rdown = (e: PointerEvent) => {
      e.stopPropagation(); // OrbitControls の右ドラッグ移動は使わない
      rdrag = { id: e.pointerId, x: e.clientX, y: e.clientY, cell: pick(e), moved: false };
    };
    const rmove = (e: PointerEvent) => {
      if (!rdrag || e.pointerId !== rdrag.id) return;
      const dx = e.clientX - rdrag.x;
      const dy = e.clientY - rdrag.y;
      if (!rdrag.moved && Math.hypot(dx, dy) > 6) rdrag.moved = true;
      let t: Turn | null = null;
      if (Math.abs(dx) >= Math.abs(dy)) t = dx >= DRAG_STEP ? 'right' : dx <= -DRAG_STEP ? 'left' : null;
      else t = dy >= DRAG_STEP ? 'down' : dy <= -DRAG_STEP ? 'up' : null;
      if (t) {
        rdrag.x = e.clientX;
        rdrag.y = e.clientY;
        propsRef.current.onTurn?.(t);
      }
    };
    const rup = (e: PointerEvent) => {
      if (!rdrag || e.pointerId !== rdrag.id) return;
      const r = rdrag;
      rdrag = null;
      const p = propsRef.current;
      if (!r.moved && r.cell >= 0 && e.type === 'pointerup' && !p.locked && p.tool !== 'mark') p.onRemove(r.cell);
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button === 2) {
        rdown(e);
        return;
      }
      if (press) {
        clearTimeout(press.timer);
        press = null;
        return;
      }
      if (e.button !== 0 && e.button !== 2) return;
      const c = pick(e);
      if (c < 0) return;
      const timer = window.setTimeout(() => {
        if (!press || propsRef.current.locked || propsRef.current.tool === 'mark') return;
        press.fired = true;
        propsRef.current.onRemove(press.cell);
      }, 450);
      press = { cell: c, x: e.clientX, y: e.clientY, button: e.button, id: e.pointerId, timer, fired: false };
    };
    const move = (e: PointerEvent) => {
      setHover(pick(e));
      rmove(e);
      if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) {
        clearTimeout(press.timer);
        press = null;
      }
    };
    const up = (e: PointerEvent) => {
      rup(e);
      if (!press || e.pointerId !== press.id) return;
      const pr = press;
      press = null;
      clearTimeout(pr.timer);
      const p = propsRef.current;
      if (pr.fired || e.type !== 'pointerup' || p.locked || p.tool === 'mark') return;
      if (pr.button === 2) p.onRemove(pr.cell);
      else p.onTap(pr.cell);
    };
    const leave = () => setHover(-1);
    const noMenu = (e: Event) => e.preventDefault();
    // OrbitControls より先に受け取るため、ラッパー要素のキャプチャ段階で処理する
    // ---------------------------------------------------------------- ホイール・タッチパッド
    // タッチパッドの2本指スワイプ = 盤面を 90° 回す（1回のスワイプで1段）、ピンチ（ctrl 付き）= 拡大縮小、
    // マウスのホイール = 拡大縮小。両者は同じ wheel イベントなので、ジェスチャーの最初のイベントで見分けて固定する
    // （マウスのホイールは行単位か、縦だけの大きな整数刻み。タッチパッドの出だしは小さな値）
    const zoomBy = (k: number) => {
      const off = camera.position.clone().sub(controls.target);
      const dist = Math.min(Math.max(off.length() * k, controls.minDistance), controls.maxDistance);
      camera.position.copy(controls.target).add(off.setLength(dist));
    };
    let wheelMode: 'zoom' | 'swipe' | null = null;
    let wheelTimer = 0;
    let acc = { x: 0, y: 0 };
    let fired = false;
    const SWIPE_STEP = 60;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation(); // OrbitControls の既定のズームは使わない
      clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => {
        wheelMode = null;
        acc = { x: 0, y: 0 };
        fired = false;
      }, 220);
      if (e.ctrlKey) {
        zoomBy(Math.exp(e.deltaY * 0.01));
        return;
      }
      if (!wheelMode) {
        const mouseLike = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
        wheelMode = mouseLike ? 'zoom' : 'swipe';
      }
      if (wheelMode === 'zoom') {
        zoomBy(Math.exp((e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY) * 0.0015));
        return;
      }
      if (fired) return;
      acc.x += e.deltaX;
      acc.y += e.deltaY;
      // スクロール量の向きに盤面を回す（deltaX が正 → 右、deltaY が正 → 下）
      const t: Turn | null =
        Math.abs(acc.x) >= Math.abs(acc.y)
          ? acc.x >= SWIPE_STEP ? 'right' : acc.x <= -SWIPE_STEP ? 'left' : null
          : acc.y >= SWIPE_STEP ? 'down' : acc.y <= -SWIPE_STEP ? 'up' : null;
      if (t) {
        fired = true;
        propsRef.current.onTurn?.(t);
      }
    };
    wrap.addEventListener('wheel', wheel, { capture: true, passive: false });
    wrap.addEventListener('pointerdown', down, true);
    wrap.addEventListener('pointermove', move);
    wrap.addEventListener('pointerup', up);
    wrap.addEventListener('pointercancel', up);
    wrap.addEventListener('pointerleave', leave);
    wrap.addEventListener('contextmenu', noMenu);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      wrap.removeEventListener('wheel', wheel, { capture: true });
      clearTimeout(wheelTimer);
      wrap.removeEventListener('pointerdown', down, true);
      wrap.removeEventListener('pointermove', move);
      wrap.removeEventListener('pointerup', up);
      wrap.removeEventListener('pointercancel', up);
      wrap.removeEventListener('pointerleave', leave);
      wrap.removeEventListener('contextmenu', noMenu);
      for (const d of three.current?.disposeList ?? []) d.dispose();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      three.current = null;
    };
  }, [board]);

  // ---------------------------------------------------------------- 視点コマンド
  useEffect(() => {
    const st = three.current;
    if (!st || !props.view) return;
    const { camera, controls } = st;
    if (props.view.type === 'fit') {
      const span = Math.max(board.width, board.height, board.depth * LAYER_GAP);
      controls.target.set(0, 0, 0);
      camera.position.copy(VIEW_DIR).multiplyScalar(span);
    } else {
      const k = props.view.type === 'in' ? 0.8 : 1.25;
      camera.position.sub(controls.target).multiplyScalar(k).add(controls.target);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.view?.n]);

  // ---------------------------------------------------------------- 盤面の回転（90° 単位）
  useEffect(() => {
    const st = three.current;
    if (st) st.goal = orientQuaternion(props.orient);
  }, [props.orient]);

  // ---------------------------------------------------------------- 盤面の再構築
  const { pipes, analysis, focusLayer, layerMode, hint, cleared } = props;
  const theme = useTheme();
  // テーマが変わったら、霧（背景）とホバー枠の色を合わせる。盤面の中身は下の再構築で作り直す
  useEffect(() => {
    const st = three.current;
    if (!st || !(st.scene.fog instanceof THREE.Fog)) return;
    st.scene.fog.color.setHex(PALETTE.bg);
    (st.hoverBox.material as THREE.LineBasicMaterial).color.setHex(PALETTE.hover);
  }, [theme]);
  useEffect(() => {
    const st = three.current;
    if (!st) return;
    for (const d of st.disposeList) d.dispose();
    st.disposeList = [];
    st.content.clear();
    st.picks = [];
    st.waterMats = [];
    const track = <T extends { dispose(): void }>(x: T) => {
      st.disposeList.push(x);
      return x;
    };

    const visible = (z: number) =>
      layerMode === 'all' ? true : layerMode === 'below' ? z <= focusLayer : z === focusLayer;
    // 「選択層以下」では選択層より下を薄く表示する。「全層」はすべて通常表示
    const faded = (z: number) => layerMode === 'below' && z !== focusLayer;

    const geo = pipeGeometries();
    for (const g of Object.values(geo)) track(g);
    const frameGeo = track(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.96, 0.96, 0.96)));
    const pickGeo = track(new THREE.BoxGeometry(1, LAYER_GAP * 0.8, 1));
    const pickMat = track(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    const frameMat = track(new THREE.LineBasicMaterial({ color: PALETTE.gridFocus }));
    // マスの箱：ほとんど透明な白。手前の箱の面が奥の線やパイプを少しだけ覆うので、手前が目立つ。
    // 箱の奥側の面だけ描く（BackSide）ので、そのマス自身の中身（パイプ・水源）は覆わない
    const fillGeo = track(new THREE.BoxGeometry(0.96, 0.96, 0.96));
    const fillMat = track(
      new THREE.MeshBasicMaterial({
        color: PALETTE.fill,
        transparent: true,
        opacity: PALETTE.fillOpacity,
        depthWrite: false,
        side: THREE.BackSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
    );
    const frameFaded = track(new THREE.LineBasicMaterial({ color: PALETTE.grid, transparent: true, opacity: 0.35 }));
    const crossMat = track(new THREE.MeshBasicMaterial({ color: PALETTE.cross }));
    const pm = (color: number, fade = false, emissive = 0) => track(pipeMaterial(color, { fade, emissive }));
    const dryMat = pm(PALETTE.pipe);
    const line = track(outlineMaterial());
    const lineFaded = track(outlineMaterial(true));
    const dryFaded = pm(PALETTE.pipe, true);
    const waterFaded = pm(PALETTE.water, true);
    const looseMat = track(new THREE.MeshBasicMaterial({ color: PALETTE.loose }));
    const looseGeo = track(new THREE.SphereGeometry(0.12, 12, 10));

    // 盤面の中で使わないマスは、不透明なブロックで埋める
    const blockGeo = track(new THREE.BoxGeometry(0.9, 0.9, 0.9));
    const blockEdges = track(new THREE.EdgesGeometry(blockGeo));
    const blockMat = pm(PALETTE.block);
    const blockLine = track(new THREE.LineBasicMaterial({ color: PALETTE.outline }));
    for (let z = 0; z < board.depth; z++) {
      if (!visible(z)) continue;
      for (let y = board.pad; y < board.height - board.pad; y++)
        for (let x = board.pad; x < board.width - board.pad; x++) {
          if (board.cellAt(x, y, z) >= 0) continue;
          const pos = new THREE.Vector3(x - (board.width - 1) / 2, (z - (board.depth - 1) / 2) * LAYER_GAP, y - (board.height - 1) / 2);
          const block = new THREE.Mesh(blockGeo, blockMat);
          block.position.copy(pos);
          st.content.add(block);
          const edges = new THREE.LineSegments(blockEdges, blockLine);
          edges.position.copy(pos);
          st.content.add(edges);
        }
    }

    for (let i = 0; i < board.N; i++) {
      const z = board.cells[i][2];
      if (!visible(z)) continue;
      const fade = faded(z);
      const c = st.center(i);
      // 盤面の外（水源・排水口）にはマスの箱を描かない
      const outside = !board.inCore(board.cells[i][0], board.cells[i][1]);
      const frame = new THREE.LineSegments(
        frameGeo,
        // どの層のマスも同じ濃さの輪郭
        fade ? frameFaded : frameMat,
      );
      frame.position.copy(c);
      if (!outside) st.content.add(frame);
      if (!fade && !outside) {
        const fill = new THREE.Mesh(fillGeo, fillMat);
        fill.position.copy(c);
        st.content.add(fill);
      }
      const pickMesh = new THREE.Mesh(pickGeo, pickMat);
      pickMesh.position.copy(c);
      pickMesh.userData.cell = i;
      st.content.add(pickMesh);
      st.picks.push(pickMesh);

      const wet = analysis.water[i] === 1;
      let m: THREE.Material;
      if (wet && !fade) {
        const wm = pm(PALETTE.water, false, PALETTE.waterGlow);
        st.waterMats.push({ mat: wm, dist: analysis.distance[i] });
        m = wm;
      } else m = wet ? waterFaded : fade ? dryFaded : dryMat;
      const fl = fade ? lineFaded : line;

      if (board.isTerminal(i)) {
        const g = new THREE.Group();
        g.position.copy(c);
        if (i === board.source) {
          // 水源：黒い球
          g.add(new THREE.Mesh(track(new THREE.SphereGeometry(0.28, 28, 18)), pm(PALETTE.source, fade)));
          g.add(new THREE.Mesh(track(new THREE.SphereGeometry(0.28 + 0.03, 28, 18)), fade ? lineFaded : line));
        } else {
          const filled = analysis.water[i] === 1;
          // 排水口：白い球（水が届くと黒）
          g.add(new THREE.Mesh(track(new THREE.SphereGeometry(0.28, 28, 18)), pm(filled ? PALETTE.water : PALETTE.drain, fade)));
          g.add(new THREE.Mesh(track(new THREE.SphereGeometry(0.28 + 0.03, 28, 18)), fade ? lineFaded : line));
        }
        for (const d of board.dirs) {
          // 盤面の外にあるときは、つながる縁のマスへの管を常に描く（水の入口・出口）
          const n = board.neighbor(i, d as Dir);
          const toBoard = outside && n >= 0 && board.inCore(board.cells[n][0], board.cells[n][1]);
          if (toBoard || (!outside && analysis.links[i] & (1 << d))) addArm(g, d as Dir, geo, m, fl, LAYER_GAP);
        }
        st.content.add(g);
        continue;
      }
      const p = pipes[i];
      if (!p) {
        if (!fade && board.isPlaceable(i)) {
          const x = buildCross(geo, crossMat);
          x.position.copy(c);
          st.content.add(x);
        }
        continue;
      }
      const g = buildPipe(p, geo, m, fl, LAYER_GAP);
      g.position.copy(c);
      st.content.add(g);
    }
    for (const l of analysis.looseEnds) {
      if (!visible(board.cells[l.cell][2])) continue;
      const s = new THREE.Mesh(looseGeo, looseMat);
      s.position.copy(st.center(l.cell)).addScaledVector(DIR_WORLD[l.dir], l.dir >= 4 ? 0.5 * LAYER_GAP : 0.5);
      st.content.add(s);
    }
    if (hint) {
      const hm = track(
        new THREE.MeshBasicMaterial({
          color: hint.kind === 'error' ? PALETTE.error : PALETTE.hint,
          transparent: true,
          opacity: 0.18,
          depthWrite: false,
        }),
      );
      const hb = track(new THREE.BoxGeometry(0.98, 0.98, 0.98));
      for (const c of hint.cells) {
        if (!visible(board.cells[c][2])) continue;
        const b = new THREE.Mesh(hb, hm);
        b.position.copy(st.center(c));
        st.content.add(b);
      }
      const lm = track(new THREE.LineDashedMaterial({ color: PALETTE.hint, dashSize: 0.12, gapSize: 0.08 }));
      for (const con of hint.conclusions) {
        if (con.value !== 1) continue;
        const [a, b] = edgeCells(board, con.edge);
        const g = track(new THREE.BufferGeometry().setFromPoints([st.center(a), st.center(b)]));
        const line = new THREE.Line(g, lm);
        line.computeLineDistances();
        st.content.add(line);
      }
    }
  }, [board, pipes, analysis, focusLayer, layerMode, hint, cleared, theme]);

  return <div ref={wrapRef} className="board3d" />;
}
