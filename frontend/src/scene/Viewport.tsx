/** 三维视口：渲染、视角、摄像头图像采集 */
import { OrbitControls, Stats } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { EffectComposer, N8AO, SMAA, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { OrbitControls as OC } from 'three-stdlib';
import { recGet, recIndex, recLen, sim, poseAt } from '../sim/client';
import { useApp, type ViewMode } from '../store';
import { TrackBoard } from './Board';
import { CarModel } from './CarModel';
import { Environment3D, SCENES } from './Environments';
import { PlanPath, SensorGizmo, Trail } from './Overlays';
import { installCapture } from './capture';

function Lights() {
  const { gl, scene } = useThree();
  const id = useApp((s) => s.scene);
  const g = useApp((s) => s.gfx);
  const board = useApp((s) => s.track.board);
  const sc = SCENES.find((s) => s.id === id)!;
  useEffect(() => {
    const pm = new THREE.PMREMGenerator(gl);
    const t = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = t;
    return () => { scene.environment = null; t.dispose(); pm.dispose(); };
  }, [gl, scene]);
  useEffect(() => {
    scene.environmentIntensity = sc.env * g.light;
    scene.background = new THREE.Color(sc.sky).multiplyScalar(Math.min(1.2, 0.35 + 0.65 * g.light));
    scene.fog = id === 'outdoor' || id === 'plain' ? new THREE.Fog(scene.background as THREE.Color, 18, 48) : null;
  }, [scene, sc, g.light, id]);
  const c = useMemo(() => new THREE.Color().lerpColors(new THREE.Color('#dce9ff'), new THREE.Color('#ffe2bd'), g.warmth), [g.warmth]);
  const R = Math.hypot(board.w, board.h) / 2 + 1.2;
  const map = g.quality === 'high' ? 4096 : g.quality === 'medium' ? 2048 : 1024;
  const pos: [number, number, number] = id === 'outdoor' ? [5, 8, 4] : [2.2, 7, 2.6];
  return (<>
    <hemisphereLight args={['#eef3f7', '#5d564c', sc.amb * g.light]} />
    <directionalLight key={`${map}${g.shadows}${R.toFixed(1)}`} position={pos} intensity={sc.sun * g.light} color={c} castShadow={g.shadows} shadow-mapSize={[map, map]} shadow-bias={-0.0003} shadow-normalBias={0.004}
      shadow-camera-left={-R} shadow-camera-right={R} shadow-camera-top={R} shadow-camera-bottom={-R} shadow-camera-near={0.5} shadow-camera-far={22} shadow-radius={3}
      ref={(l) => { l?.shadow.camera.updateProjectionMatrix(); }} />
    <directionalLight position={[-4, 5, -3]} intensity={0.35 * g.light} color="#cfe0f2" />
  </>);
}

const V = THREE.Vector3;
/** 计算某视角下的相机位置与目标 */
function viewOf(mode: ViewMode, id: string, t: number, cam: THREE.PerspectiveCamera, board: { w: number; h: number }, aspect: number) {
  const p = sim.pose(id);
  if (mode === 'top') {
    const f = 38;
    const need = Math.max((board.h + 0.8) / 2, (board.w + 0.8) / 2 / aspect) / Math.tan((f * Math.PI) / 360);
    return { pos: new V(0, need, 0.001), tgt: new V(0, 0, 0), fov: f, k: 1 };
  }
  if (!p) return null;
  const f = new V(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
  const c = new V(p.x, 0, -p.y);
  const s = new V(-f.z, 0, f.x);
  switch (mode) {
    case 'chase': return { pos: c.clone().addScaledVector(f, -0.62).add(new V(0, 0.36, 0)), tgt: c.clone().addScaledVector(f, 0.28).add(new V(0, 0.03, 0)), fov: 46, k: 0.09 };
    case 'fpv': {
      const cfg = useApp.getState().cars.find((q) => q.id === id)?.sensors.camera;
      const h = cfg?.mountHeight ?? 0.15;
      const pt = ((cfg?.pitch ?? 35) * Math.PI) / 180;
      const pos = c.clone().addScaledVector(f, (cfg?.forward ?? 0.08) + 0.012).add(new V(0, h, 0));
      return { pos, tgt: pos.clone().addScaledVector(f, Math.cos(pt)).add(new V(0, -Math.sin(pt), 0)), fov: cfg?.fov ?? 62, k: 1 };
    }
    case 'wheel': return { pos: c.clone().addScaledVector(s, 0.24).addScaledVector(f, 0.13).add(new V(0, 0.07, 0)), tgt: c.clone().add(new V(0, 0.03, 0)), fov: 42, k: 0.35 };
    case 'cine': {
      const seg = Math.floor(t / 6) % 4;
      const q = (t % 6) / 6;
      if (seg === 0) { const a = p.yaw + 2.4 + q * 0.7; return { pos: c.clone().add(new V(Math.cos(a) * 0.7, 0.2 + q * 0.12, -Math.sin(a) * 0.7)), tgt: c.clone().add(new V(0, 0.04, 0)), fov: 32, k: 0.12 }; }
      if (seg === 1) return { pos: new V(-board.w * 0.42 + q * board.w * 0.3, 0.9, board.h * 0.62), tgt: c, fov: 26, k: 0.1 };
      if (seg === 2) return { pos: c.clone().addScaledVector(f, 0.6 - q * 0.1).addScaledVector(s, 0.18).add(new V(0, 0.09, 0)), tgt: c.clone().add(new V(0, 0.04, 0)), fov: 34, k: 0.2 };
      const a = q * 0.8 + 0.4;
      return { pos: new V(Math.cos(a) * board.w * 0.6, 2.3 - q * 0.7, Math.sin(a) * board.h * 0.85), tgt: c.clone().multiplyScalar(0.6), fov: 38, k: 0.06 };
    }
  }
  void cam;
  return null;
}

function Rig() {
  const view = useApp((s) => s.view);
  const sel = useApp((s) => s.sel);
  const board = useApp((s) => s.track.board);
  const { camera, gl, scene, size } = useThree();
  const orbit = useRef<OC>(null);
  const look = useRef(new V());
  const cams = useRef<THREE.PerspectiveCamera[]>([]);
  const init = useRef('');
  useFrame((st, dt) => {
    const cam = camera as THREE.PerspectiveCamera;
    if (view === 'split') return;
    if (view === 'free') {
      // 进入赛道编辑器或场地尺寸改变时，让整张赛道落在画面内
      const ed = useApp.getState().ws === 'track';
      const key = ed ? `free ${board.w} ${board.h} ${Math.round(cam.aspect * 5)}` : 'free';
      if (init.current !== key) {
        const enter = !init.current.startsWith('free');
        init.current = key;
        cam.fov = 40;
        cam.near = 0.02;
        cam.updateProjectionMatrix();
        if (ed || (enter && cam.position.y < 0.6)) {
          const tan = Math.tan((20 * Math.PI) / 180);
          const d = Math.max((board.w * 0.56) / (tan * cam.aspect), (board.h * 0.5) / tan) + board.h * 0.35;
          cam.position.set(0, d * 0.82, d * 0.57);
          orbit.current?.target.set(0, 0, 0);
        }
        orbit.current?.update();
      }
      return;
    }
    const v = viewOf(view, sel, st.clock.elapsedTime, cam, board, size.width / size.height);
    if (!v) return;
    const jump = init.current !== `${view}${sel}` || (view === 'cine' && cam.position.distanceTo(v.pos) > 1.2);
    init.current = `${view}${sel}`;
    const k = jump || v.k >= 1 ? 1 : 1 - Math.pow(1 - v.k, dt * 60);
    cam.position.lerp(v.pos, k);
    look.current.lerp(v.tgt, jump ? 1 : Math.min(1, k * 2));
    cam.up.set(0, view === 'top' ? 0 : 1, view === 'top' ? -1 : 0);
    cam.lookAt(look.current);
    if (cam.fov !== v.fov || cam.near !== 0.01) { cam.fov = v.fov; cam.near = 0.01; cam.updateProjectionMatrix(); }
    cam.up.set(0, 1, 0);
  });
  // 分屏：每辆车一个跟随视口
  useFrame((st) => {
    if (view !== 'split') return;
    const ids = useApp.getState().cars.map((c) => c.id);
    const n = Math.max(1, ids.length);
    const cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 6 ? 3 : 4;
    const rows = Math.ceil(n / cols);
    const w = size.width / cols;
    const h = size.height / rows;
    const old = gl.autoClear;
    gl.setScissorTest(true);
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    ids.forEach((id, i) => {
      const cam = (cams.current[i] ??= new THREE.PerspectiveCamera(46, 1, 0.01, 60));
      const v = viewOf('chase', id, st.clock.elapsedTime, cam, board, w / h);
      if (!v) return;
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
      cam.position.lerp(v.pos, cam.userData.on ? 0.12 : 1);
      cam.userData.on = true;
      cam.lookAt(v.tgt);
      const x = (i % cols) * w;
      const y = size.height - (Math.floor(i / cols) + 1) * h;
      gl.setViewport(x, y, w - 2, h - 2);
      gl.setScissor(x, y, w - 2, h - 2);
      gl.render(scene, cam);
    });
    gl.setScissorTest(false);
    gl.setViewport(0, 0, size.width, size.height);
    gl.autoClear = old;
  }, view === 'split' ? 1 : 0);
  return view === 'free' ? <OrbitControls ref={orbit as never} makeDefault maxPolarAngle={1.52} minDistance={0.25} maxDistance={16} enableDamping dampingFactor={0.12} /> : null;
}

/** 回放时钟 */
function ReplayClock() {
  useFrame((_, dt) => {
    const r = sim.replay;
    if (!r || !r.playing) return;
    r.t = Math.min(r.end, Math.max(0, r.t + dt * r.speed));
    if (r.t >= r.end) r.playing = false;
  });
  return null;
}
function Mistakes() {
  // 失误位置标记
  const ev = useApp((s) => s.events);
  const on = useApp((s) => s.replaying);
  const bad = ev.filter((e) => (e.kind === 'offtrack' || e.kind === 'collision') && e.x !== undefined);
  if (!on) return null;
  return (<>{bad.map((e, i) => (
    <group key={i} position={[e.x!, 0.01, -e.y!]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.05, 0.062, 32]} /><meshBasicMaterial color={e.kind === 'collision' ? '#e0524a' : '#f0c01e'} toneMapped={false} /></mesh>
      <mesh position={[0, 0.16, 0]} rotation={[Math.PI, 0, 0]}><coneGeometry args={[0.018, 0.05, 4]} /><meshBasicMaterial color={e.kind === 'collision' ? '#e0524a' : '#f0c01e'} toneMapped={false} /></mesh>
    </group>
  ))}</>);
}
function Ghost() {
  const g = useApp((s) => s.ghost);
  if (!g) return null;
  const pose = () => {
    const n = recLen(g.rec);
    if (!n) return null;
    const t = sim.replay ? sim.replay.t : Math.max(0, sim.cur?.clock ?? 0);
    return poseAt(g.rec, t);
  };
  return (<><CarModel key={g.id} cfg={g.cfg} pose={pose} ghost /><Trail id="ghost" color="#7fc4ff" get={() => g.rec} /></>);
}
function Capture() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const d = (window as unknown as { __rt?: { three: Record<string, unknown> } }).__rt;
    if (d) Object.assign(d.three, { gl, scene });
    return installCapture(gl, scene);
  }, [gl, scene]);
  return null;
}
function Content() {
  const track = useApp((s) => s.track);
  const cars = useApp((s) => s.cars);
  const id = useApp((s) => s.scene);
  const g = useApp((s) => s.gfx);
  const view = useApp((s) => s.view);
  const sel = useApp((s) => s.sel);
  const fx = view !== 'split' && g.quality !== 'low';
  return (<>
    <Lights />
    <Environment3D id={id} w={track.board.w} h={track.board.h} detail={g.detail} />
    <TrackBoard track={track} />
    {cars.map((c) => <CarModel key={`${c.id}${c.vehicle.type}${c.sensors.gray.count}`} cfg={c} pose={() => sim.pose(c.id)} />)}
    <group name="overlay">
      {g.showSensors && cars.filter((c) => c.id === sel || cars.length <= 2).map((c) => <SensorGizmo key={c.id + c.sensors.gray.count} cfg={c} />)}
      {g.showTrail && cars.map((c) => <Trail key={c.id} id={c.id} color={c.vehicle.color} />)}
      {g.showPlan && <PlanPath id={sel} />}
      <Ghost />
      <Mistakes />
    </group>
    <Rig />
    <ReplayClock />
    <Capture />
    {fx && (
      <EffectComposer multisampling={0} enableNormalPass={false}>
        {g.ao ? <N8AO aoRadius={0.22} distanceFalloff={0.6} intensity={2.6} quality={g.quality === 'high' ? 'medium' : 'performance'} halfRes={g.quality !== 'high'} /> : <></>}
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        <SMAA />
      </EffectComposer>
    )}
    {g.showStats && <Stats />}
  </>);
}
export function Viewport() {
  const q = useApp((s) => s.gfx.quality);
  const shadows = useApp((s) => s.gfx.shadows);
  return (
    <Canvas shadows={shadows ? { type: THREE.PCFShadowMap } : false} dpr={q === 'high' ? [1, 2] : q === 'medium' ? [1, 1.25] : 1} gl={{ antialias: q === 'low', powerPreference: 'high-performance', preserveDrawingBuffer: true }}
      camera={{ position: [2.4, 2.6, 3], fov: 40, near: 0.02, far: 90 }} onCreated={({ gl }) => { gl.toneMapping = THREE.ACESFilmicToneMapping; }}>
      <Suspense fallback={null}><Content /></Suspense>
    </Canvas>
  );
}
