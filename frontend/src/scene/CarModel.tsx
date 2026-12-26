/** 小车三维模型。局部坐标：+x 车头，+y 向上，-z 车体左侧；原点在车体几何中心正下方地面。 */
import { useFrame } from '@react-three/fiber';
import { memo, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { grayLayout, wheelLayout, type CarConfig } from '../core';
import type { Track3DPose } from '../sim/client';
import { FONT, glow, M, panelTex } from './mats';
import { Box, Cyl, Lathe, RBox, Repeat, Wire, boxGeo, cylGeo, type V3 } from './prims';

const HP = Math.PI / 2;
const alu = () => M('#b9bec4', 0.32, 0.9);
const dark = () => M('#1b1d20', 0.55, 0.2);
const rubber = () => M('#161616', 0.92, 0);
const brass = () => M('#c2a04c', 0.3, 0.95);
const pcb = () => M('#123a63', 0.45, 0.1);
const black = () => M('#0c0d0e', 0.4, 0.1);
const red = () => M('#b3261c', 0.5);

function Wheel({ r, w, color, id }: { r: number; w: number; color: string; id: string }) {
  const prof = useMemo<[number, number][]>(() => [[r * 0.72, -w / 2], [r * 0.95, -w / 2], [r, -w * 0.32], [r, w * 0.32], [r * 0.95, w / 2], [r * 0.72, w / 2], [r * 0.72, -w / 2]], [r, w]);
  const tread = useMemo(() => Array.from({ length: 28 }, (_, i) => { const a = (i / 28) * Math.PI * 2; return { p: [Math.cos(a) * r, Math.sin(a) * r, 0] as V3, r: [0, 0, a] as V3 }; }), [r]);
  const spokes = useMemo(() => Array.from({ length: 5 }, (_, i) => { const a = (i / 5) * Math.PI * 2; return { p: [Math.cos(a) * r * 0.42, Math.sin(a) * r * 0.42, 0] as V3, r: [0, 0, a] as V3 }; }), [r]);
  const rim = M(color, 0.4, 0.35);
  return (
    <group key={id}>
      <Lathe prof={prof} m={rubber()} r={[HP, 0, 0]} />
      <Repeat geometry={boxGeo([r * 0.05, r * 0.09, w * 0.9])} m={rubber()} at={tread} cast={false} />
      <Lathe prof={[[r * 0.64, -w * 0.4], [r * 0.73, -w * 0.4], [r * 0.73, w * 0.4], [r * 0.64, w * 0.4], [r * 0.64, -w * 0.4]]} m={rim} r={[HP, 0, 0]} />
      <Repeat geometry={boxGeo([r * 0.56, r * 0.17, w * 0.45])} m={rim} at={spokes} cast={false} />
      <Cyl d={r * 0.42} h={w * 0.7} m={rim} r={[HP, 0, 0]} />
      <Cyl d={r * 0.16} h={w * 1.02} m={brass()} r={[HP, 0, 0]} seg={6} />
    </group>
  );
}
function MecWheel({ r, w, gamma }: { r: number; w: number; gamma: number }) {
  const n = 9;
  const at = useMemo(() => Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    // 辊子轴线：由轮轴方向 z 绕径向倾斜 45°
    const rad = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
    const axis = new THREE.Vector3(0, 0, 1).applyAxisAngle(rad, gamma);
    const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis));
    return { p: rad.multiplyScalar(r * 0.8).toArray() as V3, r: [e.x, e.y, e.z] as V3 };
  }), [r, gamma]);
  const g = useMemo(() => { const c = new THREE.CapsuleGeometry(r * 0.19, w * 0.85, 4, 12); return c; }, [r, w]);
  return (
    <group>
      <Repeat geometry={g} m={rubber()} at={at} />
      {[-1, 1].map((s) => <Cyl key={s} d={r * 1.5} h={0.0018} m={alu()} p={[0, 0, (s * w) / 2]} r={[HP, 0, 0]} seg={9} />)}
      <Cyl d={r * 0.55} h={w * 1.05} m={dark()} r={[HP, 0, 0]} />
      <Cyl d={r * 0.2} h={w * 1.15} m={brass()} r={[HP, 0, 0]} seg={6} />
    </group>
  );
}
/** 减速电机 + 霍尔编码器，轴向 z，side=1 表示电机体向 +z 延伸 */
function Motor({ side, k = 1 }: { side: number; k?: number }) {
  const z = (v: number) => side * v * k;
  return (
    <group>
      <Cyl d={0.0125 * k * 1.6} h={0.016 * k} m={alu()} p={[0, 0, z(0.012)]} r={[HP, 0, 0]} />
      <Cyl d={0.0125 * k * 1.55} h={0.022 * k} m={M('#83888e', 0.35, 0.85)} p={[0, 0, z(0.031)]} r={[HP, 0, 0]} />
      <Cyl d={0.017 * k} h={0.0015} m={pcb()} p={[0, 0, z(0.0435)]} r={[HP, 0, 0]} />
      <Cyl d={0.01 * k} h={0.004 * k} m={black()} p={[0, 0, z(0.0465)]} r={[HP, 0, 0]} />
      <Box s={[0.006 * k, 0.004 * k, 0.005 * k]} m={M('#e8e6df', 0.5)} p={[0, 0.0105 * k, z(0.043)]} />
    </group>
  );
}
function MainBoard({ w, l, y, x }: { w: number; l: number; y: number; x: number }) {
  const pins = useMemo(() => Array.from({ length: 36 }, (_, i) => ({ p: [(-0.5 + ((i % 18) + 0.5) / 18) * l * 0.8, 0.0055, (i < 18 ? -1 : 1) * w * 0.43] as V3 })), [w, l]);
  const smd = useMemo(() => Array.from({ length: 26 }, (_, i) => ({ p: [(((i * 37) % 26) / 26 - 0.5) * l * 0.82, 0.0015, (((i * 17) % 23) / 23 - 0.5) * w * 0.62] as V3 })), [w, l]);
  return (
    <group position={[x, y, 0]}>
      <RBox s={[l, 0.0016, w]} rad={0.0007} m={pcb()} />
      <Box s={[0.012, 0.0016, 0.012]} p={[0, 0.0016, 0]} m={black()} />
      <Box s={[0.006, 0.0012, 0.005]} p={[l * 0.25, 0.0014, w * 0.2]} m={black()} />
      <Repeat geometry={boxGeo([0.0006, 0.006, 0.0006])} m={brass()} at={pins} cast={false} />
      <Box s={[l * 0.82, 0.0025, 0.0028]} p={[0, 0.002, -w * 0.43]} m={black()} />
      <Box s={[l * 0.82, 0.0025, 0.0028]} p={[0, 0.002, w * 0.43]} m={black()} />
      <Repeat geometry={boxGeo([0.0016, 0.0009, 0.0009])} m={M('#c9bda0', 0.6)} at={smd} cast={false} />
      {[0, 1, 2].map((i) => <Cyl key={i} d={0.005} h={0.007} p={[-l * 0.32, 0.004, (i - 1) * 0.008]} m={i === 1 ? dark() : alu()} />)}
      <Box s={[0.007, 0.0035, 0.009]} p={[-l / 2 + 0.003, 0.0025, w * 0.22]} m={alu()} />
      <Box s={[0.0016, 0.0009, 0.0009]} p={[l * 0.12, 0.0016, -w * 0.24]} m={glow('#36d06a', 3)} cast={false} />
      <Box s={[0.0016, 0.0009, 0.0009]} p={[l * 0.17, 0.0016, -w * 0.24]} m={glow('#ff3b28', 3)} cast={false} />
      <Box s={[0.022, 0.0022, 0.013]} p={[l * 0.2, 0.008, w * 0.02]} m={black()} />
      <Box s={[0.018, 0.0002, 0.0085]} p={[l * 0.2, 0.0092, w * 0.02]} m={glow('#123c58', 1)} cast={false} />
    </group>
  );
}
function Battery({ p, s }: { p: V3; s: V3 }) {
  const tex = panelTex('bat', 256, 96, (g, w, h) => {
    g.fillStyle = '#20262c'; g.fillRect(0, 0, w, h); g.fillStyle = '#e8751a'; g.fillRect(0, 0, 38, h);
    g.fillStyle = '#eee'; g.font = `bold 34px ${FONT}`; g.fillText('锂电池', 58, 44); g.font = `22px ${FONT}`; g.fillText('2200mAh 25C', 58, 78);
  });
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 }), [tex]);
  return (
    <group position={p}>
      <RBox s={s} rad={0.003} m={dark()} />
      <mesh position={[0, s[1] / 2 + 0.0003, 0]} rotation={[-HP, 0, 0]} material={mat}><planeGeometry args={[s[0] * 0.92, s[2] * 0.9]} /></mesh>
      <Box s={[0.004, s[1] + 0.002, s[2] + 0.002]} m={M('#2b2b2b', 0.9)} p={[s[0] * 0.25, 0, 0]} />
    </group>
  );
}
function Sonar3D({ p, yaw }: { p: V3; yaw: number }) {
  return (
    <group position={p} rotation={[0, yaw, 0]}>
      <Box s={[0.0016, 0.02, 0.045]} m={M('#1d4f9c', 0.45)} />
      {[-1, 1].map((s) => (
        <group key={s} position={[0.007, 0, s * 0.0128]}>
          <Cyl d={0.016} h={0.012} m={alu()} r={[0, 0, HP]} />
          <Cyl d={0.0125} h={0.0004} m={M('#23262a', 0.9)} p={[0.0063, 0, 0]} r={[0, 0, HP]} cast={false} />
        </group>
      ))}
    </group>
  );
}

export const CarModel = memo(function CarModel({ cfg, pose, ghost = false }: { cfg: CarConfig; pose: () => Track3DPose | null; ghost?: boolean }) {
  const v = cfg.vehicle;
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const wheels = useRef<(THREE.Group | null)[]>([]);
  const steer = useRef<(THREE.Group | null)[]>([]);
  const layout = useMemo(() => wheelLayout(v), [v]);
  const r = v.wheelRadius;
  const L = v.length;
  const W = v.width;
  const y0 = Math.max(0.018, r * 0.75);
  const y1 = y0 + 0.03;
  const gray = cfg.sensors.gray;
  const cam = cfg.sensors.camera;
  const gpos = useMemo(() => grayLayout(gray), [gray]);
  const agv = v.type === 'agv';
  const inner = W * 0.5;

  useFrame(() => {
    const q = pose();
    const g = root.current;
    if (!q || !g) return;
    g.visible = true;
    g.position.set(q.x, 0.004, -q.y);
    g.rotation.y = q.yaw;
    if (body.current) body.current.rotation.set(-q.roll * 1.5, 0, q.pitch * 1.5);
    layout.forEach((w, i) => {
      const o = wheels.current[i];
      if (o && w.kind !== 'caster') o.rotation.z = -(q.wheels[i] ?? 0);
      const s = steer.current[i];
      if (s && w.steer) { const t = Math.tan(q.steer); s.rotation.y = Math.atan((v.wheelBase * t) / (v.wheelBase - w.y * t)); }
    });
  });
  const ghostRef = (g: THREE.Group | null) => {
    root.current = g;
    if (g && ghost)
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) { m.material = ghostMat; m.castShadow = false; m.receiveShadow = false; }
      });
  };
  const paint = M(v.color, 0.35, 0.15);
  const so: V3[] = [[L * 0.36, 0, W * 0.32], [L * 0.36, 0, -W * 0.32], [-L * 0.4, 0, W * 0.32], [-L * 0.4, 0, -W * 0.32]];
  return (
    <group ref={ghostRef} visible={false} name={ghost ? "ghost" : `car-${cfg.id}`}>
      {/* 车轮与电机 */}
      {layout.map((w, i) => {
        const z = -w.y;
        const sd = -Math.sign(z || 1);
        if (w.kind === 'caster')
          return (
            <group key={i} position={[w.x, 0, z]}>
              <mesh position={[0, 0.008, 0]} material={alu()} castShadow><sphereGeometry args={[0.008, 20, 14]} /></mesh>
              <Cyl d={0.02} h={0.008} m={dark()} p={[0, 0.014, 0]} />
              <Cyl d={0.006} h={Math.max(0.004, y0 - 0.016)} m={brass()} p={[0, (y0 + 0.016) / 2, 0]} />
            </group>
          );
        return (
          <group key={i} position={[w.x, r, z]} ref={(q) => { steer.current[i] = q; }}>
            <group ref={(q) => { wheels.current[i] = q; }}>
              {w.roller !== null ? <MecWheel r={r} w={v.wheelWidth} gamma={w.roller} /> : <Wheel r={r} w={v.wheelWidth} color={v.color} id={w.id} />}
            </group>
            {w.motor >= 0 && !agv && <Motor side={sd} k={Math.min(1.1, W / 0.15)} />}
            {w.steer && (<>
              <RBox s={[0.012, 0.02, 0.006]} m={alu()} p={[0, 0, sd * (v.wheelWidth / 2 + 0.006)]} />
              <Box s={[0.028, 0.003, 0.004]} m={dark()} p={[-0.014, 0.004, sd * (v.wheelWidth / 2 + 0.01)]} />
            </>)}
          </group>
        );
      })}
      <group ref={body}>
        {agv ? <AgvBody cfg={cfg} /> : (
          <group>
            {/* 双层底盘与铜柱 */}
            <RBox s={[L * 0.94, 0.003, inner + 0.012]} rad={0.0014} m={paint} p={[0, y0 + 0.004, 0]} />
            <RBox s={[L * 0.34, 0.003, W * 0.8]} rad={0.0014} m={paint} p={[L * 0.3 - 0.004, y0 + 0.0041, 0]} />
            <RBox s={[L * 0.86, 0.0025, W * 0.74]} rad={0.0012} m={dark()} p={[-L * 0.02, y1, 0]} />
            {so.map((q, i) => <Cyl key={i} d={0.005} h={y1 - y0 - 0.004} seg={6} m={brass()} p={[q[0], (y0 + y1) / 2 + 0.002, q[2]]} />)}
            {so.map((q, i) => <Cyl key={`s${i}`} d={0.0055} h={0.0016} seg={12} m={alu()} p={[q[0], y1 + 0.0018, q[2]]} />)}
            <Battery p={[-L * 0.02, y0 + 0.0145, 0]} s={[L * 0.42, 0.018, W * 0.26]} />
            <MainBoard w={W * 0.52} l={L * 0.42} y={y1 + 0.007} x={-L * 0.12} />
            {[[-0.3, 0.2], [-0.3, -0.2], [0.06, 0.2], [0.06, -0.2]].map(([a, b], i) => <Cyl key={i} d={0.003} h={0.006} m={alu()} p={[L * a, y1 + 0.004, W * b]} seg={8} />)}
            {/* 驱动板与散热片 */}
            <group position={[-L * 0.38, y1 + 0.004, 0]}>
              <Box s={[0.022, 0.0016, W * 0.36]} m={M('#7a1f1a', 0.5)} />
              {[-2, -1, 0, 1, 2].map((k) => <Box key={k} s={[0.012, 0.008, 0.0012]} m={dark()} p={[0, 0.005, k * 0.0035]} />)}
            </group>
            <Wire m={red()} pts={[[-L * 0.2, y0 + 0.02, 0.008], [-L * 0.42, y0 + 0.022, 0.014], [-L * 0.45, y1 + 0.006, 0.012], [-L * 0.38, y1 + 0.007, 0.012]]} d={0.0022} />
            <Wire m={black()} pts={[[-L * 0.2, y0 + 0.02, 0.004], [-L * 0.43, y0 + 0.021, 0.006], [-L * 0.46, y1 + 0.006, 0.004], [-L * 0.38, y1 + 0.007, 0.004]]} d={0.0022} />
            {layout.filter((w) => w.motor >= 0).map((w, i) => {
              const s = w.y > 0 ? -1 : 1;
              const z = Math.abs(w.y) - 0.045;
              return [0, 1, 2].map((k) => (
                <Wire key={`${i}${k}`} m={[red(), black(), M('#d8c23a', 0.5)][k]} d={0.0013} pts={[[w.x + k * 0.0015, r + 0.011, s * z], [w.x - 0.012, y1 - 0.006, s * (z + 0.012)], [w.x - 0.012 + k * 0.002, y1 + 0.004, s * W * 0.37], [-L * 0.12 + (k - 1) * 0.003 + w.x * 0.2, y1 + 0.013, s * W * 0.225]]} />
              ));
            })}
            {/* 舵机 */}
            {v.type === 'ackermann' && (
              <group position={[v.wheelBase / 2 - 0.02, y0 + 0.015, 0]}>
                <RBox s={[0.022, 0.018, 0.012]} rad={0.001} m={M('#1c3f86', 0.4)} />
                <Cyl d={0.006} h={0.004} p={[0.006, 0.011, 0]} m={M('#eceae4', 0.5)} />
                <Box s={[0.004, 0.003, v.trackWidth * 0.62]} p={[0.014, -0.006, 0]} m={alu()} />
              </group>
            )}
            {/* 提手式尾翼标牌 */}
            <Box s={[0.002, 0.018, W * 0.42]} m={paint} p={[-L * 0.45, y1 + 0.011, 0]} />
          </group>
        )}
        {/* 灰度阵列：支架 + PCB + 红外对管 */}
        {gray.enabled && (
          <group position={[gray.forward, gray.height + 0.0035, 0]} rotation={[0, gray.angle, 0]}>
            <Box s={[0.014, 0.0016, (gray.count - 1) * gray.pitch + 0.014]} m={M('#1c1f22', 0.45)} />
            <Repeat geometry={boxGeo([0.004, 0.003, 0.0055])} m={black()} at={gpos.map((_, i) => ({ p: [0, -0.002, -((gray.count - 1) / 2 - i) * gray.pitch] as V3 }))} />
            <Repeat geometry={boxGeo([0.0012, 0.0008, 0.0012])} m={glow('#ff3a2a', 2.4)} cast={false} at={gpos.map((_, i) => ({ p: [0.0045, 0.0012, -((gray.count - 1) / 2 - i) * gray.pitch] as V3 }))} />
            {[-1, 1].map((s) => (
              <group key={s}>
                <Box s={[Math.max(0.01, gray.forward - L * 0.4), 0.002, 0.008]} m={alu()} p={[-(gray.forward - L * 0.4) / 2 - 0.002, Math.max(0.002, y0 - gray.height - 0.002), s * 0.022]} />
                <Cyl d={0.003} h={Math.max(0.003, y0 - gray.height)} m={brass()} p={[0, Math.max(0.002, (y0 - gray.height) / 2), s * 0.022]} seg={6} />
              </group>
            ))}
            <Wire m={M('#8d9298', 0.6)} d={0.004} pts={[[-0.004, 0.002, 0], [-0.012, 0.012, 0.002], [-0.02, 0.012, 0.002], [-(gray.forward - L * 0.3), y0 - gray.height + 0.012, 0]]} />
          </group>
        )}
        {cfg.sensors.sonar.enabled && cfg.sensors.sonar.mounts.map((m, i) => (
          <Sonar3D key={i} p={[m.x - Math.cos(m.angle) * 0.006, agv ? 0.05 : i === 0 ? y1 + 0.013 : y1 + 0.012, -m.y + Math.sin(m.angle) * 0.006]} yaw={m.angle} />
        ))}
        {/* 摄像头支架 */}
        <group position={[cam.forward, 0, 0]}>
          {[-1, 1].map((s) => <Cyl key={s} d={0.004} h={cam.mountHeight - (agv ? 0.1 : y1)} m={alu()} p={[-0.012, (cam.mountHeight + (agv ? 0.1 : y1)) / 2, s * 0.011]} seg={12} />)}
          <group position={[0, cam.mountHeight, 0]} rotation={[0, 0, (-cam.pitch * Math.PI) / 180]}>
            <RBox s={[0.006, 0.026, 0.032]} rad={0.001} m={dark()} p={[-0.008, 0, 0]} />
            <Cyl d={0.015} h={0.009} m={black()} p={[-0.001, 0, 0]} r={[0, 0, HP]} />
            <Cyl d={0.011} h={0.006} m={dark()} p={[0.005, 0, 0]} r={[0, 0, HP]} />
            <Cyl d={0.0075} h={0.0006} m={M('#27384f', 0.05, 0.6)} p={[0.0083, 0, 0]} r={[0, 0, HP]} cast={false} />
          </group>
          <Wire m={black()} d={0.0022} pts={[[-0.012, cam.mountHeight - 0.01, 0], [-0.03, cam.mountHeight * 0.7, 0.004], [-0.035, (agv ? 0.11 : y1 + 0.02), 0.004], [-0.06, agv ? 0.1 : y1 + 0.01, 0]]} />
        </group>
      </group>
    </group>
  );
});
const ghostMat = new THREE.MeshStandardMaterial({ color: '#7fc4ff', transparent: true, opacity: 0.28, depthWrite: false, roughness: 0.4, emissive: '#1c5d92', emissiveIntensity: 0.5 });

function AgvBody({ cfg }: { cfg: CarConfig }) {
  const { length: L, width: W, color } = cfg.vehicle;
  const paint = M(color, 0.4, 0.2);
  const tape = panelTex('hazard', 256, 32, (g, w, h) => { g.fillStyle = '#e4b51c'; g.fillRect(0, 0, w, h); g.fillStyle = '#141414'; for (let i = -1; i < 9; i++) { g.beginPath(); g.moveTo(i * 32, h); g.lineTo(i * 32 + 16, h); g.lineTo(i * 32 + 32, 0); g.lineTo(i * 32 + 16, 0); g.fill(); } });
  const tm = useMemo(() => new THREE.MeshStandardMaterial({ map: tape, roughness: 0.6 }), [tape]);
  const carton = M('#b08a5a', 0.9);
  return (
    <group>
      <RBox s={[L * 0.96, 0.05, W * 0.62]} rad={0.008} m={dark()} p={[0, 0.048, 0]} />
      <RBox s={[L * 0.3, 0.05, W * 0.96]} rad={0.01} m={paint} p={[L * 0.345, 0.05, 0]} />
      <RBox s={[L * 0.3, 0.05, W * 0.96]} rad={0.01} m={paint} p={[-L * 0.345, 0.05, 0]} />
      <RBox s={[L * 0.98, 0.012, W * 0.98]} rad={0.004} m={paint} p={[0, 0.082, 0]} />
      <RBox s={[L * 0.7, 0.007, W * 0.8]} rad={0.003} m={M('#2a2d31', 0.95)} p={[-L * 0.05, 0.0915, 0]} />
      {[1, -1].map((s) => <Box key={s} s={[0.012, 0.022, W * 0.98]} m={rubber()} p={[s * (L * 0.5 + 0.002), 0.035, 0]} />)}
      {[1, -1].map((s) => <mesh key={s} position={[0, 0.082, s * (W * 0.49 + 0.0006)]} rotation={[0, s > 0 ? 0 : Math.PI, 0]} material={tm}><planeGeometry args={[L * 0.9, 0.009]} /></mesh>)}
      {[1, -1].map((s) => <Box key={s} s={[0.004, 0.006, 0.04]} m={glow('#fff2d8', 2)} p={[L * 0.496, 0.062, s * W * 0.34]} cast={false} />)}
      {[1, -1].map((s) => <Box key={s} s={[0.004, 0.006, 0.03]} m={glow('#ff2a1c', 1.6)} p={[-L * 0.496, 0.062, s * W * 0.34]} cast={false} />)}
      <group position={[-L * 0.08, 0.095, 0]}>
        <RBox s={[0.1, 0.07, 0.085]} rad={0.002} m={carton} p={[-0.055, 0.035, 0.047]} />
        <RBox s={[0.1, 0.05, 0.085]} rad={0.002} m={carton} p={[-0.055, 0.025, -0.047]} />
        <RBox s={[0.1, 0.06, 0.17]} rad={0.002} m={carton} p={[0.052, 0.03, 0]} />
        <Box s={[0.1005, 0.0605, 0.012]} m={M('#cdb384', 0.4)} p={[0.052, 0.03, 0]} />
      </group>
      <group position={[-L * 0.42, 0.1, W * 0.3]}>
        <Cyl d={0.012} h={0.05} m={alu()} p={[0, 0.02, 0]} />
        {['#2fae5a', '#e6a71c', '#d63a2a'].map((c, i) => <Cyl key={c} d={0.018} h={0.011} m={i ? M(c, 0.4) : glow(c, 1.3)} p={[0, 0.05 + i * 0.012, 0]} />)}
      </group>
      <group position={[L * 0.36, 0.09, -W * 0.28]}>
        <Cyl d={0.02} h={0.008} m={M('#e0b01f', 0.5)} p={[0, 0.003, 0]} />
        <Cyl d={0.013} h={0.01} m={red()} p={[0, 0.011, 0]} />
      </group>
      <group position={[L * 0.2, 0.088, 0]}><MainBoard w={0.06} l={0.07} y={0.004} x={0.05} /></group>
      <Repeat geometry={cylGeo(0.004, 0.002, 6)} m={alu()} at={[-1, 1].flatMap((a) => [-1, 1].map((b) => ({ p: [a * L * 0.45, 0.089, b * W * 0.44] as V3 })))} />
    </group>
  );
}
