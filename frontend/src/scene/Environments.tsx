/** 六个场景。以赛道板尺寸为基准布置，单位米。detail 0..3 控制陈设数量。 */
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import type { SceneId } from '../store';
import { FONT, glass, glow, M, panelTex, surface } from './mats';
import { Box, boxGeo, Cyl, cylGeo, RBox, Repeat, type V3 } from './prims';

const HP = Math.PI / 2;
export interface EnvProps { w: number; h: number; detail: number }

function Floor({ w, d, m, y = 0 }: { w: number; d: number; m: THREE.Material; y?: number }) {
  return <mesh rotation={[-HP, 0, 0]} position={[0, y, 0]} material={m} receiveShadow><planeGeometry args={[w, d]} /></mesh>;
}
/** 只从内侧可见的墙体，观察者在外面时自动隐去 */
function Walls({ w, d, h, m, sides = 'nsew' }: { w: number; d: number; h: number; m: THREE.Material; sides?: string }) {
  const base = M('#4b5157', 0.6);
  return (<>
    {sides.includes('n') && <mesh position={[0, h / 2, -d / 2]} material={m} receiveShadow><planeGeometry args={[w, h]} /></mesh>}
    {sides.includes('s') && <mesh position={[0, h / 2, d / 2]} rotation={[0, Math.PI, 0]} material={m} receiveShadow><planeGeometry args={[w, h]} /></mesh>}
    {sides.includes('w') && <mesh position={[-w / 2, h / 2, 0]} rotation={[0, HP, 0]} material={m} receiveShadow><planeGeometry args={[d, h]} /></mesh>}
    {sides.includes('e') && <mesh position={[w / 2, h / 2, 0]} rotation={[0, -HP, 0]} material={m} receiveShadow><planeGeometry args={[d, h]} /></mesh>}
    <Box s={[w, 0.1, 0.02]} m={base} p={[0, 0.05, -d / 2 + 0.01]} cast={false} />
    <Box s={[0.02, 0.1, d]} m={base} p={[-w / 2 + 0.01, 0.05, 0]} cast={false} />
  </>);
}
/** 围栏：立柱 + 横杆 + 半透明挡板 */
export function Fence({ w, h, color = '#2f7fe0' }: { w: number; h: number; color?: string }) {
  const W = w / 2 + 0.45;
  const H = h / 2 + 0.45;
  const posts = useMemo(() => {
    const at: { p: V3 }[] = [];
    const nx = Math.max(2, Math.round((2 * W) / 1.1));
    const ny = Math.max(2, Math.round((2 * H) / 1.1));
    for (let i = 0; i <= nx; i++) for (const s of [-1, 1]) at.push({ p: [-W + (2 * W * i) / nx, 0.14, s * H] });
    for (let i = 1; i < ny; i++) for (const s of [-1, 1]) at.push({ p: [s * W, 0.14, -H + (2 * H * i) / ny] });
    return at;
  }, [W, H]);
  const al = M('#9ba1a7', 0.35, 0.8);
  const pan = useMemo(() => new THREE.MeshStandardMaterial({ color: '#dfe7ec', transparent: true, opacity: 0.16, roughness: 0.1, depthWrite: false, side: THREE.DoubleSide }), []);
  const stripe = M(color, 0.5, 0.1);
  return (
    <group>
      <Repeat geometry={cylGeo(0.03, 0.28, 14)} m={al} at={posts} />
      <Repeat geometry={cylGeo(0.09, 0.012, 20)} m={M('#24282c', 0.6, 0.2)} at={posts.map((q) => ({ p: [q.p[0], 0.006, q.p[2]] as V3 }))} />
      {[-1, 1].map((s) => (
        <group key={s}>
          <Box s={[2 * W, 0.022, 0.022]} m={stripe} p={[0, 0.275, s * H]} />
          <Box s={[2 * W, 0.014, 0.014]} m={al} p={[0, 0.05, s * H]} />
          <mesh position={[0, 0.16, s * H]} material={pan}><planeGeometry args={[2 * W, 0.2]} /></mesh>
          <Box s={[0.022, 0.022, 2 * H]} m={stripe} p={[s * W, 0.275, 0]} />
          <Box s={[0.014, 0.014, 2 * H]} m={al} p={[s * W, 0.05, 0]} />
          <mesh position={[s * W, 0.16, 0]} rotation={[0, HP, 0]} material={pan}><planeGeometry args={[2 * H, 0.2]} /></mesh>
        </group>
      ))}
    </group>
  );
}
/** 屋顶构件：摄像机升到其上方时隐藏，避免俯视与编辑视角被遮挡 */
function Overhead({ y, children }: { y: number; children: ReactNode }) {
  const g = useRef<THREE.Group>(null);
  useFrame(({ camera }) => { if (g.current) g.current.visible = camera.position.y < y - 0.25; });
  return <group ref={g}>{children}</group>;
}
function PanelLights({ w, d, y, nx, nz, len = 1.2 }: { w: number; d: number; y: number; nx: number; nz: number; len?: number }) {
  const at = useMemo(() => Array.from({ length: nx * nz }, (_, i) => ({ p: [((i % nx) + 0.5) * (w / nx) - w / 2, y, (Math.floor(i / nx) + 0.5) * (d / nz) - d / 2] as V3 })), [w, d, y, nx, nz]);
  return (<Overhead y={y}>
    <Repeat geometry={boxGeo([len, 0.03, 0.3])} m={glow('#fff6e8', 2.2)} at={at} cast={false} />
    <Repeat geometry={boxGeo([len + 0.05, 0.05, 0.35])} m={M('#c9cdd0', 0.5)} at={at.map((q) => ({ p: [q.p[0], q.p[1] + 0.012, q.p[2]] as V3 }))} cast={false} />
  </Overhead>);
}
function Monitor({ p, r = 0, k = 0 }: { p: V3; r?: number; k?: number }) {
  const t = panelTex(`mon${k}`, 384, 216, (g, w, h) => {
    g.fillStyle = '#10151a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1d252c'; g.fillRect(0, 0, w, 18); g.fillRect(0, 18, 70, h);
    if (k % 2) { for (let i = 0; i < 15; i++) { g.fillStyle = ['#6fa8dc', '#d7dade', '#e09a55', '#79b98a'][(i * 7) % 4]; g.fillRect(84 + ((i * 5) % 4) * 12, 28 + i * 12, 40 + ((i * 53) % 170), 4); } }
    else { g.strokeStyle = '#2c3740'; for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(80, 30 + i * 20); g.lineTo(w - 10, 30 + i * 20); g.stroke(); } for (const [c, f] of [['#3a8dde', 0.05], ['#f0801e', 0.031]] as const) { g.strokeStyle = c; g.lineWidth = 2; g.beginPath(); for (let x = 80; x < w - 10; x++) g.lineTo(x, 110 + Math.sin(x * f) * 50 * Math.exp(-(x - 80) / 260)); g.stroke(); } }
  });
  const m = useMemo(() => new THREE.MeshStandardMaterial({ color: '#000', emissive: '#fff', emissiveMap: t, emissiveIntensity: 0.8, roughness: 0.3 }), [t]);
  return (
    <group position={p} rotation={[0, r, 0]}>
      <RBox s={[0.55, 0.33, 0.025]} rad={0.006} m={M('#17191b', 0.4)} p={[0, 0.3, 0]} />
      <mesh position={[0, 0.302, 0.0135]} material={m}><planeGeometry args={[0.53, 0.3]} /></mesh>
      <Box s={[0.04, 0.15, 0.03]} m={M('#22262a', 0.4, 0.5)} p={[0, 0.09, -0.02]} />
      <RBox s={[0.22, 0.012, 0.16]} rad={0.004} m={M('#22262a', 0.4, 0.5)} p={[0, 0.006, 0]} />
    </group>
  );
}
function Bench({ p, r = 0, len = 1.8, k = 0, detail }: { p: V3; r?: number; len?: number; k?: number; detail: number }) {
  const leg = M('#3a4046', 0.45, 0.5);
  return (
    <group position={p} rotation={[0, r, 0]}>
      <RBox s={[len, 0.04, 0.75]} rad={0.008} m={M('#c8c3b8', 0.55)} p={[0, 0.76, 0]} />
      <Box s={[len, 0.05, 0.7]} m={leg} p={[0, 0.715, 0]} />
      {[-1, 1].flatMap((a) => [-1, 1].map((b) => <Box key={`${a}${b}`} s={[0.05, 0.72, 0.05]} m={leg} p={[a * (len / 2 - 0.06), 0.36, b * 0.32]} />))}
      <RBox s={[0.42, 0.55, 0.6]} rad={0.006} m={M('#5c646b', 0.5, 0.25)} p={[len / 2 - 0.32, 0.42, 0]} />
      {[0, 1, 2].map((i) => <Box key={i} s={[0.12, 0.012, 0.012]} m={M('#c4c8cc', 0.3, 0.8)} p={[len / 2 - 0.32, 0.26 + i * 0.17, 0.306]} />)}
      {/* 仪器架 */}
      <Box s={[len, 0.02, 0.24]} m={M('#aeb3b6', 0.5, 0.3)} p={[0, 1.22, -0.24]} />
      {[-1, 1].map((a) => <Box key={a} s={[0.03, 0.46, 0.03]} m={leg} p={[a * (len / 2 - 0.05), 1, -0.33]} />)}
      {detail > 0 && (<>
        <Monitor p={[-len * 0.2, 0.78, -0.05]} k={k} />
        <RBox s={[0.4, 0.016, 0.13]} rad={0.004} m={M('#25282b', 0.7)} p={[-len * 0.2, 0.79, 0.22]} />
        <Scope p={[len * 0.2, 1.23, -0.22]} />
        <PowerSupply p={[-len * 0.28, 1.23, -0.22]} />
      </>)}
      {detail > 1 && (<>
        <RBox s={[0.24, 0.12, 0.17]} rad={0.004} m={M('#2f6fb5', 0.6)} p={[len * 0.13, 0.84, -0.1]} />
        <Cyl d={0.035} h={0.15} m={M('#2a2d30', 0.6)} p={[len * 0.3, 0.86, 0.16]} />
        <Cyl d={0.014} h={0.15} m={M('#e07a1f', 0.5)} p={[len * 0.3, 0.92, 0.16]} r={[0.25, 0, 0.3]} />
        <RBox s={[0.16, 0.012, 0.1]} rad={0.002} m={M('#1d5b3a', 0.5)} p={[len * 0.08, 0.786, 0.18]} r={[0, 0.3, 0]} />
        <Cyl d={0.075} h={0.095} m={M('#e6e2da', 0.4)} p={[-len * 0.42, 0.83, 0.2]} />
      </>)}
    </group>
  );
}
function Scope({ p }: { p: V3 }) {
  const t = panelTex('scope', 256, 160, (g, w, h) => { g.fillStyle = '#05120c'; g.fillRect(0, 0, w, h); g.strokeStyle = '#12382a'; for (let i = 0; i <= 10; i++) { g.beginPath(); g.moveTo((i * w) / 10, 0); g.lineTo((i * w) / 10, h); g.stroke(); } for (let i = 0; i <= 6; i++) { g.beginPath(); g.moveTo(0, (i * h) / 6); g.lineTo(w, (i * h) / 6); g.stroke(); } g.strokeStyle = '#e8d34a'; g.lineWidth = 2; g.beginPath(); for (let x = 0; x < w; x++) g.lineTo(x, 55 + (Math.floor(x / 26) % 2 ? 28 : -20)); g.stroke(); g.strokeStyle = '#43c6e8'; g.beginPath(); for (let x = 0; x < w; x++) g.lineTo(x, 118 + Math.sin(x * 0.09) * 20); g.stroke(); });
  const m = useMemo(() => new THREE.MeshStandardMaterial({ color: '#000', emissive: '#fff', emissiveMap: t, emissiveIntensity: 0.9 }), [t]);
  return (
    <group position={p}>
      <RBox s={[0.34, 0.17, 0.13]} rad={0.01} m={M('#d9dad6', 0.5)} p={[0, 0.085, 0]} />
      <mesh position={[-0.055, 0.092, 0.0665]} material={m}><planeGeometry args={[0.19, 0.12]} /></mesh>
      <Repeat geometry={cylGeo(0.018, 0.014, 16)} m={M('#3a3e42', 0.5)} cast={false} at={[0, 1, 2, 3, 4, 5].map((i) => ({ p: [0.08 + (i % 2) * 0.045, 0.13 - Math.floor(i / 2) * 0.042, 0.07] as V3, r: [HP, 0, 0] as V3 }))} />
    </group>
  );
}
function PowerSupply({ p }: { p: V3 }) {
  return (
    <group position={p}>
      <RBox s={[0.22, 0.15, 0.16]} rad={0.005} m={M('#8f979c', 0.5, 0.2)} p={[0, 0.075, 0]} />
      <Box s={[0.18, 0.045, 0.002]} m={M('#111', 0.3)} p={[0, 0.115, 0.081]} />
      {[-0.045, 0.045].map((x) => <Box key={x} s={[0.06, 0.022, 0.002]} m={glow('#ff3524', 1.5)} p={[x, 0.115, 0.0825]} cast={false} />)}
      {[['#c0281e', -0.05], ['#111', 0], ['#2f8f4e', 0.05]].map(([c, x]) => <Cyl key={c as string} d={0.014} h={0.02} m={M(c as string, 0.4)} p={[x as number, 0.035, 0.088]} r={[HP, 0, 0]} />)}
    </group>
  );
}
function Stool({ p }: { p: V3 }) {
  return (
    <group position={p}>
      <Cyl d={0.34} h={0.05} m={M('#2f3a46', 0.7)} p={[0, 0.5, 0]} />
      <Cyl d={0.04} h={0.44} m={M('#aeb3b8', 0.25, 0.9)} p={[0, 0.26, 0]} />
      {[0, 1, 2, 3, 4].map((i) => <Box key={i} s={[0.24, 0.025, 0.035]} m={M('#2a2d31', 0.5)} p={[Math.cos(i * 1.2566) * 0.11, 0.05, Math.sin(i * 1.2566) * 0.11]} r={[0, -i * 1.2566, 0]} />)}
    </group>
  );
}
function Shelf({ p, r = 0, seed = 1 }: { p: V3; r?: number; seed?: number }) {
  const col = ['#2f6fb5', '#b8bec3', '#5e666d', '#c76a22', '#39424a'];
  const items = useMemo(() => Array.from({ length: 4 }, (_, l) => Array.from({ length: 5 }, (_, i) => ({ l, i, c: col[(l * 3 + i * 7 + seed) % 5], h: 0.14 + (((l * 5 + i * 11 + seed) % 7) / 7) * 0.14 }))).flat(), [seed]);
  return (
    <group position={p} rotation={[0, r, 0]}>
      {[-1, 1].flatMap((a) => [-1, 1].map((b) => <Box key={`${a}${b}`} s={[0.035, 1.9, 0.035]} m={M('#3a4147', 0.4, 0.6)} p={[a * 0.6, 0.95, b * 0.19]} />))}
      {[0.12, 0.58, 1.04, 1.5].map((y) => <Box key={y} s={[1.22, 0.025, 0.4]} m={M('#a9afb3', 0.5, 0.4)} p={[0, y, 0]} />)}
      {items.map((q) => <RBox key={`${q.l}${q.i}`} s={[0.19, q.h, 0.28]} rad={0.006} m={M(q.c, 0.65)} p={[-0.46 + q.i * 0.23, 0.135 + q.l * 0.46 + q.h / 2, 0]} />)}
    </group>
  );
}
function Poster({ p, r = 0, w, h, id, draw }: { p: V3; r?: number; w: number; h: number; id: string; draw: (g: CanvasRenderingContext2D, w: number, h: number) => void }) {
  const t = panelTex(id, Math.round(w * 400), Math.round(h * 400), draw);
  const m = useMemo(() => new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 }), [t]);
  return <mesh position={p} rotation={[0, r, 0]} material={m} receiveShadow><planeGeometry args={[w, h]} /></mesh>;
}
const banner = (title: string, sub: string, bg = '#17324f') => (g: CanvasRenderingContext2D, w: number, h: number) => {
  g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = '#e8751a'; g.fillRect(0, h * 0.86, w, h * 0.05);
  g.fillStyle = '#f2f4f5'; g.textBaseline = 'middle'; g.font = `bold ${h * 0.34}px ${FONT}`; g.fillText(title, h * 0.3, h * 0.38, w - h * 0.5); g.font = `${h * 0.15}px ${FONT}`; g.fillStyle = '#b9c4cc'; g.fillText(sub, h * 0.31, h * 0.69, w - h * 0.5);
};
const whiteboard = (g: CanvasRenderingContext2D, w: number, h: number) => {
  g.fillStyle = '#f4f5f4'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#23568f'; g.lineWidth = 4; g.strokeRect(60, 90, 150, 80); g.strokeRect(300, 90, 150, 80); g.strokeRect(540, 90, 150, 80);
  const ar = (a: number, b: number, y: number) => { g.beginPath(); g.moveTo(a, y); g.lineTo(b, y); g.lineTo(b - 12, y - 8); g.moveTo(b, y); g.lineTo(b - 12, y + 8); g.stroke(); };
  ar(210, 300, 130); ar(450, 540, 130); g.beginPath(); g.moveTo(615, 170); g.lineTo(615, 230); g.lineTo(135, 230); g.lineTo(135, 172); g.stroke();
  g.fillStyle = '#23568f'; g.font = `30px ${FONT}`; g.textAlign = 'center'; g.fillText('偏差', 135, 141); g.fillText('PID', 375, 141); g.fillText('小车', 615, 141);
  g.fillStyle = '#a8322a'; g.textAlign = 'left'; g.font = `34px ${FONT}`; g.fillText('u = Kp·e + Ki∫e dt + Kd·de/dt', 60, 310); g.fillText('先调 Kp，再加 Kd，最后小量 Ki', 60, 370);
};

function Lab({ w, h, detail }: EnvProps) {
  const W = w + 5.4, D = h + 5, H = 3.1;
  const n = Math.floor((W - 1.2) / 2);
  return (
    <group>
      <Floor w={W} d={D} m={surface('epoxy', 4)} />
      <Walls w={W} d={D} h={H} m={surface('wall', 3)} />
      <PanelLights w={W} d={D} y={H - 0.03} nx={4} nz={3} />
      {Array.from({ length: n }, (_, i) => <Bench key={i} p={[-W / 2 + 1.3 + i * 2, 0, -D / 2 + 0.55]} k={i} detail={detail} />)}
      {detail > 0 && Array.from({ length: n }, (_, i) => <Stool key={i} p={[-W / 2 + 1 + i * 2, 0, -D / 2 + 1.35]} />)}
      {detail > 0 && <>
        <Shelf p={[-W / 2 + 0.28, 0, 0.4]} r={HP} /><Shelf p={[-W / 2 + 0.28, 0, 1.75]} r={HP} seed={4} />
        <Bench p={[W / 2 - 0.55, 0, -0.6]} r={-HP} k={5} detail={detail} /><Bench p={[W / 2 - 0.55, 0, 1.5]} r={-HP} k={2} detail={detail} />
        <Stool p={[W / 2 - 1.35, 0, -0.4]} />
      </>}
      <Poster id="labban" p={[0, 2.62, -D / 2 + 0.012]} w={4.4} h={0.56} draw={banner('电子设计竞赛实验室', '智能小车方向　赛前请检查电池电压与传感器标定')} />
      <group position={[-W / 2 + 0.02, 1.6, -1.6]} rotation={[0, HP, 0]}>
        <Box s={[2.08, 1.08, 0.02]} m={M('#a9afb4', 0.4, 0.7)} p={[0, 0, 0]} />
        <Poster id="wb" p={[0, 0, 0.012]} w={2} h={1} draw={whiteboard} />
      </group>
      <Windows W={W} H={H} z={0.6} />
      <Fence w={w} h={h} />
    </group>
  );
}
function Windows({ W, H, z }: { W: number; H: number; z: number }) {
  const sky = panelTex('sky', 64, 256, (g, a, b) => { g.fillStyle = '#b9d3e4'; g.fillRect(0, 0, a, b); g.fillStyle = '#9fb7a4'; g.fillRect(0, b * 0.78, a, b); });
  const m = useMemo(() => new THREE.MeshBasicMaterial({ map: sky }), [sky]);
  return (<>{[-1.4, 0.6, 2.6].map((k) => (
    <group key={k} position={[W / 2 - 0.02, H * 0.6, z + k - 0.6]} rotation={[0, -HP, 0]}>
      <mesh material={m}><planeGeometry args={[1.5, 1.3]} /></mesh>
      {[-0.75, 0, 0.75].map((x) => <Box key={x} s={[0.05, 1.36, 0.04]} m={M('#d5d8da', 0.4, 0.4)} p={[x, 0, 0.02]} />)}
      {[-0.66, 0.66].map((y) => <Box key={y} s={[1.55, 0.05, 0.05]} m={M('#d5d8da', 0.4, 0.4)} p={[0, y, 0.02]} />)}
    </group>
  ))}</>);
}

function Arena({ w, h, detail }: EnvProps) {
  const W = w + 9, D = h + 8;
  const seats = useMemo(() => {
    const a: { p: V3; r?: V3 }[] = [];
    for (let row = 0; row < 4; row++) for (let i = 0; i < Math.floor((W - 2) / 0.55); i++) a.push({ p: [-W / 2 + 1.3 + i * 0.55, 0.45 + row * 0.35, -D / 2 + 2.05 - row * 0.62] });
    return a;
  }, [W, D]);
  const truss = M('#7d848a', 0.35, 0.85);
  return (
    <group>
      <Floor w={W} d={D} m={surface('court', 5)} />
      <Walls w={W} d={D} h={5} m={M('#2b3138', 0.9)} />
      {/* 看台 */}
      {[0, 1, 2, 3].map((r) => <Box key={r} s={[W - 1.4, 0.35 * (r + 1), 0.62]} m={surface('concrete', 2)} p={[0, 0.175 * (r + 1), -D / 2 + 2.05 - r * 0.62]} />)}
      <Repeat geometry={boxGeo([0.42, 0.05, 0.36])} m={M('#2f6fb5', 0.55)} at={seats.map((s) => ({ p: [s.p[0], s.p[1] + 0.02, s.p[2]] as V3 }))} />
      <Repeat geometry={boxGeo([0.42, 0.34, 0.04])} m={M('#2f6fb5', 0.55)} at={seats.map((s) => ({ p: [s.p[0], s.p[1] + 0.2, s.p[2] - 0.18] as V3, r: [-0.12, 0, 0] as V3 }))} />
      {/* 桁架与射灯 */}
      <Overhead y={3.7}>{[-1, 1].map((s) => (
        <group key={s} position={[0, 3.7, s * (h / 2 + 0.7)]}>
          {[-0.12, 0.12].flatMap((y) => [-0.12, 0.12].map((z) => <Cyl key={`${y}${z}`} d={0.045} h={W - 3} m={truss} p={[0, y, z]} r={[0, 0, HP]} seg={10} />))}
          <Repeat geometry={cylGeo(0.022, 0.34, 8)} m={truss} at={Array.from({ length: Math.floor((W - 3) / 0.24) }, (_, i) => ({ p: [-(W - 3) / 2 + 0.12 + i * 0.24, 0, 0.12] as V3, r: [0, 0, i % 2 ? 0.78 : -0.78] as V3 }))} />
          {detail > 0 && Array.from({ length: 6 }, (_, i) => (
            <group key={i} position={[-(W - 4) / 2 + (i * (W - 4)) / 5, -0.3, 0]} rotation={[s * 0.5, 0, 0]}>
              <Cyl d={0.16} d2={0.12} h={0.24} m={M('#16181a', 0.5, 0.3)} />
              <Cyl d={0.14} h={0.006} m={glow('#fff4e2', 4)} p={[0, -0.122, 0]} cast={false} />
            </group>
          ))}
        </group>
      ))}</Overhead>
      {[-1, 1].flatMap((a) => [-1, 1].map((b) => <Box key={`${a}${b}`} s={[0.24, 3.8, 0.24]} m={truss} p={[a * (W / 2 - 1.6), 1.9, b * (h / 2 + 0.7)]} />))}
      <Poster id="arban" p={[0, 3.55, -D / 2 + 0.02]} w={7} h={0.9} draw={banner('智能车竞赛场馆', 'RoboTrack 虚拟赛事', '#1b2430')} />
      {detail > 0 && [-1, 1].map((s) => (
        <group key={s} position={[s * (w / 2 + 1.7), 0, 0.4]} rotation={[0, -s * HP, 0]}>
          <RBox s={[2, 0.74, 0.6]} rad={0.01} m={M('#e6e8e9', 0.6)} p={[0, 0.37, 0]} />
          <Monitor p={[-0.4, 0.75, 0]} k={s + 1} r={Math.PI} /><Monitor p={[0.4, 0.75, 0]} k={s + 2} r={Math.PI} />
        </group>
      ))}
      <Fence w={w} h={h} color="#e8751a" />
    </group>
  );
}

function Factory({ w, h, detail }: EnvProps) {
  const W = w + 9, D = h + 8, H = 5.4;
  const steel = M('#5a6871', 0.5, 0.5);
  const racks = [-W / 2 + 1, W / 2 - 1];
  const boxes = useMemo(() => {
    const a: { p: V3; s: V3 }[] = [];
    racks.forEach((x, k) => { for (let l = 0; l < 4; l++) for (let i = 0; i < Math.floor((D - 2) / 0.62); i++) { if ((i * 7 + l * 5 + k * 3) % 6 === 0) continue; const s = 0.75 + (((i * 13 + l * 7) % 5) / 5) * 0.35; a.push({ p: [x, 0.24 + l * 0.95 + 0.25 * s, -D / 2 + 1.4 + i * 0.62], s: [1.1, s, 1] }); } });
    return a;
  }, [W, D]);
  return (
    <group>
      <Floor w={W} d={D} m={surface('epoxyGreen', 4)} />
      <Walls w={W} d={D} h={H} m={M('#b3babd', 0.75, 0.15)} />
      <PanelLights w={W} d={D} y={H - 0.7} nx={4} nz={2} len={1.5} />
      {[-1, 0, 1].map((i) => <group key={i} position={[(i * W) / 3, 0, 0]}><Box s={[0.14, 0.3, D]} m={steel} p={[0, H - 0.2, 0]} cast={false} /><Box s={[0.24, H, 0.24]} m={steel} p={[0, H / 2, -D / 2 + 0.2]} /></group>)}
      {/* 黄线通道 */}
      {[-1, 1].map((s) => <Box key={s} s={[0.08, 0.002, D - 1]} m={M('#e0b01f', 0.6)} p={[s * (w / 2 + 0.95), 0.001, 0]} cast={false} />)}
      {[-1, 1].map((s) => <Box key={s} s={[w + 1.98, 0.002, 0.08]} m={M('#e0b01f', 0.6)} p={[0, 0.001, s * (h / 2 + 0.95)]} cast={false} />)}
      {/* 重型货架 */}
      {racks.map((x) => (
        <group key={x} position={[x, 0, 0]}>
          <Repeat geometry={boxGeo([0.08, 4, 0.08])} m={M('#1f5fa8', 0.45, 0.4)} at={Array.from({ length: Math.ceil((D - 1.6) / 1.9) + 1 }, (_, i) => [-0.42, 0.42].map((dx) => ({ p: [dx, 2, -D / 2 + 1 + i * 1.9] as V3 }))).flat()} />
          {[0.2, 1.15, 2.1, 3.05].map((y) => [-0.42, 0.42].map((dx) => <Box key={`${y}${dx}`} s={[0.05, 0.11, D - 1.8]} m={M('#e07a1f', 0.5, 0.3)} p={[dx, y, 0]} />))}
        </group>
      ))}
      <Repeat geometry={boxGeo([0.62, 0.5, 0.52])} m={M('#a9824f', 0.9)} at={boxes} />
      {/* 传送带 */}
      {detail > 0 && (
        <group position={[0, 0, -D / 2 + 1.2]}>
          <Box s={[w, 0.08, 0.6]} m={M('#24272a', 0.85)} p={[0, 0.78, 0]} />
          {[-1, 1].map((s) => <Box key={s} s={[w, 0.14, 0.04]} m={M('#8d959b', 0.35, 0.8)} p={[0, 0.77, s * 0.32]} />)}
          <Repeat geometry={boxGeo([0.06, 0.74, 0.06])} m={steel} at={Array.from({ length: 10 }, (_, i) => ({ p: [-w / 2 + 0.2 + (Math.floor(i / 2) * (w - 0.4)) / 4, 0.37, i % 2 ? 0.28 : -0.28] as V3 }))} />
          {[-0.4, -0.12, 0.2, 0.4].map((k, i) => <RBox key={k} s={[0.34, 0.24 + (i % 2) * 0.08, 0.34]} rad={0.004} m={M(i % 2 ? '#a9824f' : '#2f6fb5', 0.85)} p={[k * w, 0.94 + (i % 2) * 0.04, 0]} />)}
        </group>
      )}
      {detail > 1 && [-1, 1].map((s) => (
        <group key={s} position={[s * (w / 2 + 1.5), 0, h / 2 + 1.7]}>
          <Repeat geometry={boxGeo([1.1, 0.02, 0.09])} m={M('#b38e5c', 0.95)} at={[0, 1, 2, 3, 4, 5].map((i) => ({ p: [0, 0.13, -0.42 + i * 0.165] as V3 }))} />
          {[-0.45, 0, 0.45].map((x) => <Box key={x} s={[0.1, 0.11, 0.95]} m={M('#9c7a4c', 0.95)} p={[x, 0.06, 0]} />)}
          <Repeat geometry={boxGeo([0.5, 0.36, 0.44])} m={M('#b08a5a', 0.9)} at={[0, 1, 2, 3, 4].map((i) => ({ p: [-0.26 + (i % 2) * 0.52, 0.32 + Math.floor(i / 4) * 0.37, -0.23 + (Math.floor(i / 2) % 2) * 0.46] as V3 }))} />
        </group>
      ))}
      <Poster id="facban" p={[0, 3.6, -D / 2 + 0.34]} w={5} h={0.7} draw={banner('AGV 运输车间', '人车分流　限速行驶　注意避让', '#23303a')} />
      <Fence w={w} h={h} color="#e0b01f" />
    </group>
  );
}
function Plain({ w, h }: EnvProps) {
  const S = Math.max(w, h) + 14;
  const grid = useMemo(() => { const g = new THREE.GridHelper(S, Math.round(S), '#59626a', '#454c53'); g.position.y = 0.0015; return g; }, [S]);
  return (<group><Floor w={S * 3} d={S * 3} m={surface('plain', 10)} /><primitive object={grid} /><Fence w={w} h={h} color="#6d767e" /></group>);
}
function Tree({ p, k }: { p: V3; k: number }) {
  const leaf = useMemo(() => { const g = new THREE.IcosahedronGeometry(1, 3); const a = g.attributes.position; for (let i = 0; i < a.count; i++) { const x = a.getX(i), y = a.getY(i), z = a.getZ(i); const n = 1 + 0.17 * Math.sin(x * 5 + k) * Math.cos(y * 6 + k * 2) + 0.1 * Math.sin(z * 11 + k); a.setXYZ(i, x * n, y * n * 0.92, z * n); } g.computeVertexNormals(); return g; }, [k]);
  const s = 0.8 + (k % 3) * 0.2;
  return (
    <group position={p} scale={s}>
      <Cyl d={0.2} d2={0.11} h={1.7} m={M('#5a4634', 0.95)} p={[0, 0.85, 0]} seg={10} />
      {[[0, 2.4, 0, 0.95], [0.55, 2, 0.2, 0.62], [-0.5, 2.1, -0.25, 0.66], [0.1, 2.05, -0.6, 0.55]].map((q, i) => <mesh key={i} geometry={leaf} material={M(['#4f6f36', '#5a7c3c', '#456330'][(i + k) % 3], 0.95)} position={[q[0], q[1], q[2]]} scale={q[3]} rotation={[i, i * 2, 0]} castShadow receiveShadow />)}
    </group>
  );
}
function Outdoor({ w, h, detail }: EnvProps) {
  const W = w + 4, D = h + 4;
  const trees = useMemo(() => Array.from({ length: detail * 7 }, (_, i) => { const a = (i / (detail * 7)) * Math.PI * 1.5 + 2.4; const r = 1 + ((i * 37) % 10) / 22; return [Math.cos(a) * (W / 2 + 3.4) * r, 0, Math.sin(a) * (D / 2 + 3.2) * r] as V3; }), [W, D, detail]);
  return (
    <group>
      <Floor w={90} d={90} m={surface('grass', 34)} y={-0.03} />
      <Box s={[W, 0.06, D]} m={surface('asphalt', 3)} p={[0, -0.03, 0]} />
      {[[W + 0.2, 0.1, 0.1, 0, D / 2 + 0.05], [W + 0.2, 0.1, 0.1, 0, -D / 2 - 0.05], [0.1, 0.1, D, W / 2 + 0.05, 0], [0.1, 0.1, D, -W / 2 - 0.05, 0]].map((q, i) => <Box key={i} s={[q[0], q[1], q[2]]} m={surface('concrete', 2)} p={[q[3], 0.01, q[4]]} />)}
      {trees.map((p, i) => <Tree key={i} p={p} k={i} />)}
      {detail > 0 && (
        <group position={[-W / 2 - 1.2, 0, -D / 2 + 1]}>
          {[-1, 1].flatMap((a) => [-1, 1].map((b) => <Cyl key={`${a}${b}`} d={0.05} h={2.3} m={M('#c9cdd0', 0.35, 0.8)} p={[a * 1.1, 1.15, b * 1.1]} />))}
          <mesh position={[0, 2.62, 0]} rotation={[0, Math.PI / 4, 0]} material={M('#e8e9e8', 0.8, 0, { side: THREE.DoubleSide })} castShadow><coneGeometry args={[1.75, 0.7, 4, 1, true]} /></mesh>
          <RBox s={[1.7, 0.04, 0.65]} rad={0.01} m={M('#d9dbdc', 0.6)} p={[0, 0.72, 0.2]} />
          {[-0.75, 0.75].map((x) => <Box key={x} s={[0.04, 0.7, 0.55]} m={M('#4b5157', 0.5, 0.5)} p={[x, 0.35, 0.2]} />)}
          <Monitor p={[0, 0.74, 0.15]} k={2} r={0.6} />
        </group>
      )}
      {[-1, 1].map((s) => <group key={s} position={[s * (W / 2 - 0.3), 0, -D / 2 + 0.3]}><Cyl d={0.09} d2={0.06} h={3.6} m={M('#6b737a', 0.4, 0.7)} p={[0, 1.8, 0]} /><RBox s={[0.6, 0.06, 0.18]} rad={0.02} m={M('#3c4349', 0.4, 0.6)} p={[-s * 0.26, 3.6, 0]} /><Box s={[0.4, 0.01, 0.13]} m={glow('#fff3da', 1.5)} p={[-s * 0.3, 3.567, 0]} cast={false} /></group>)}
      <Fence w={w} h={h} color="#c8342b" />
    </group>
  );
}
function ParkedCar({ p, r, c }: { p: V3; r: number; c: string }) {
  const shape = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(-1.05, 0.12); s.lineTo(1.05, 0.12); s.quadraticCurveTo(1.12, 0.3, 1.06, 0.4); s.lineTo(0.62, 0.48); s.quadraticCurveTo(0.35, 0.74, 0.18, 0.76); s.lineTo(-0.45, 0.76); s.quadraticCurveTo(-0.72, 0.72, -0.86, 0.5); s.lineTo(-1.07, 0.45); s.quadraticCurveTo(-1.12, 0.3, -1.05, 0.12);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.8, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 3 });
    g.translate(0, 0, -0.4);
    return g;
  }, []);
  const gl = M('#15191d', 0.08, 0.5);
  return (
    <group position={p} rotation={[0, r, 0]}>
      <mesh geometry={shape} material={M(c, 0.25, 0.4)} castShadow receiveShadow />
      <Box s={[0.5, 0.2, 0.908]} m={gl} p={[-0.12, 0.62, 0]} />
      <Box s={[0.02, 0.05, 0.2]} m={glow('#f5f1e6', 0.6)} p={[1.1, 0.36, 0.28]} cast={false} /><Box s={[0.02, 0.05, 0.2]} m={glow('#f5f1e6', 0.6)} p={[1.1, 0.36, -0.28]} cast={false} />
      {[-0.65, 0.65].flatMap((x) => [-1, 1].map((s) => <group key={`${x}${s}`} position={[x, 0.17, s * 0.42]}><Cyl d={0.34} h={0.12} m={M('#161616', 0.9)} r={[HP, 0, 0]} /><Cyl d={0.2} h={0.125} m={M('#b5babf', 0.3, 0.8)} r={[HP, 0, 0]} /></group>))}
    </group>
  );
}
function ParkingLot({ w, h, detail }: EnvProps) {
  const W = w + 9, D = h + 9, H = 2.9;
  const n = Math.floor((W - 1) / 1.35);
  const cols = ['#c9ccd0', '#2b4a72', '#8c2a24', '#33373b', '#e4e4e0', '#4f6358'];
  return (
    <group>
      <Floor w={W} d={D} m={surface('concrete', 5)} />
      <Walls w={W} d={D} h={H} m={M('#c4c6c4', 0.9)} />
      {[-1, 1].map((s) => <Box key={s} s={[W, 0.45, 0.012]} m={M('#1f6fc4', 0.7)} p={[0, 0.65, s * (D / 2 - 0.01)]} cast={false} />)}
      <Repeat geometry={boxGeo([0.06, 0.002, 2.5])} m={M('#eceeee', 0.7)} cast={false} at={Array.from({ length: n + 1 }, (_, i) => [-1, 1].map((s) => ({ p: [-W / 2 + 0.6 + i * 1.35, 0.001, s * (D / 2 - 1.4)] as V3 }))).flat()} />
      {Array.from({ length: n }, (_, i) => ((i * 5) % 3 !== 1 || detail > 1) && (i * 7) % 4 !== 2 ? <ParkedCar key={i} p={[-W / 2 + 1.27 + i * 1.35, 0, -D / 2 + 1.4]} r={HP * (i % 3 ? 1 : -1)} c={cols[i % 6]} /> : null)}
      {detail > 0 && Array.from({ length: n }, (_, i) => (i * 3) % 4 === 0 ? <ParkedCar key={i} p={[-W / 2 + 1.27 + i * 1.35, 0, D / 2 - 1.4]} r={-HP} c={cols[(i + 3) % 6]} /> : null)}
      {[-1, 1].flatMap((a) => [-1, 1].map((b) => (
        <group key={`${a}${b}`} position={[a * (w / 2 + 1.2), 0, b * (h / 2 + 1.1)]}>
          <Box s={[0.4, H, 0.4]} m={surface('concrete', 1)} p={[0, H / 2, 0]} />
          {[0, 1, 2, 3].map((i) => <Box key={i} s={[0.405, 0.12, 0.405]} m={M(i % 2 ? '#17191b' : '#e0b01f', 0.7)} p={[0, 0.2 + i * 0.12, 0]} cast={false} />)}
        </group>
      )))}
      <PanelLights w={W} d={D} y={H - 0.06} nx={5} nz={3} len={1.4} />
      <Poster id="parkban" p={[0, 2.3, -D / 2 + 0.012]} w={3.4} h={0.5} draw={banner('B1 智能停车场', '小车测试区　出口方向 →', '#1f6fc4')} />
      <Fence w={w} h={h} />
    </group>
  );
}
export function Environment3D({ id, ...p }: EnvProps & { id: SceneId }) {
  void glass;
  switch (id) {
    case 'lab': return <Lab {...p} />;
    case 'arena': return <Arena {...p} />;
    case 'factory': return <Factory {...p} />;
    case 'plain': return <Plain {...p} />;
    case 'outdoor': return <Outdoor {...p} />;
    case 'parking': return <ParkingLot {...p} />;
  }
}
export const SCENES: { id: SceneId; name: string; desc: string; sky: string; sun: number; amb: number; env: number }[] = [
  { id: 'lab', name: '电子设计竞赛实验室', desc: '工作台、示波器、白板与器材架', sky: '#aeb8be', sun: 2.5, amb: 0.3, env: 0.4 },
  { id: 'arena', name: '室内竞赛场馆', desc: '看台、灯光桁架与木地板', sky: '#1a1e23', sun: 2.4, amb: 0.3, env: 0.35 },
  { id: 'factory', name: '工业 AGV 车间', desc: '重型货架、传送带与环氧地坪', sky: '#9aa6ac', sun: 2.4, amb: 0.3, env: 0.38 },
  { id: 'plain', name: '算法测试场', desc: '无陈设，网格地面，性能最好', sky: '#3a4148', sun: 2.3, amb: 0.35, env: 0.38 },
  { id: 'outdoor', name: '室外测试场', desc: '沥青场地、草坪与树木', sky: '#a9c6dc', sun: 3.2, amb: 0.6, env: 0.6 },
  { id: 'parking', name: '智能停车场', desc: '车位、立柱与停放车辆', sky: '#8b9296', sun: 2, amb: 0.35, env: 0.38 },
];
