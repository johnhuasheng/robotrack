/** 赛道板、障碍物、计时龙门、停车位等赛道设施 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { compileTrack, pointAt, type Obstacle, type Track } from '../core';
import { sim } from '../sim/client';
import { useApp } from '../store';
import { FONT, glow, M, panelTex } from './mats';
import { Box, Cyl, Lathe, RBox, type V3 } from './prims';

const HP = Math.PI / 2;

export function useCompiled(track: Track) {
  return useMemo(() => { try { return compileTrack(track); } catch { return null; } }, [track]);
}

export function TrackBoard({ track }: { track: Track }) {
  const ct = useCompiled(track);
  const showCenter = useApp((s) => s.gfx.showCenter);
  const tex = useMemo(() => {
    if (!ct) return null;
    const { data, w, h } = ct.raster;
    const px = new Uint8Array(w * h * 4);
    for (let i = 0; i < data.length; i++) {
      // 与传感器共用同一张反射率图，仅加入轻微印刷质感
      const v = data[i] + ((((i * 2654435761) >>> 24) & 7) - 3.5) * 0.7;
      px[i * 4] = v * 0.985; px[i * 4 + 1] = v * 0.99; px[i * 4 + 2] = v; px[i * 4 + 3] = 255;
    }
    const t = new THREE.DataTexture(px, w, h);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 16;
    t.needsUpdate = true;
    return t;
  }, [ct]);
  useEffect(() => () => tex?.dispose(), [tex]);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ map: tex, color: '#d2d3d2', roughness: 0.62, metalness: 0, envMapIntensity: 0.7 }), [tex]);
  const center = useMemo(() => {
    if (!ct) return null;
    const p: THREE.Vector3[] = [];
    for (let i = 0; i < ct.main.n; i += 4) p.push(new THREE.Vector3(ct.main.x[i], 0.006, -ct.main.y[i]));
    if (ct.main.closed) p.push(p[0].clone());
    return new THREE.BufferGeometry().setFromPoints(p);
  }, [ct]);
  if (!ct) return null;
  const { w, h } = track.board;
  const trim = M('#2b2f33', 0.5, 0.4);
  return (
    <group>
      <mesh rotation={[-HP, 0, 0]} position={[0, 0.004, 0]} material={mat} receiveShadow><planeGeometry args={[w, h]} /></mesh>
      <Box s={[w + 0.04, 0.008, 0.02]} m={trim} p={[0, 0.003, h / 2 + 0.01]} />
      <Box s={[w + 0.04, 0.008, 0.02]} m={trim} p={[0, 0.003, -h / 2 - 0.01]} />
      <Box s={[0.02, 0.008, h]} m={trim} p={[w / 2 + 0.01, 0.003, 0]} />
      <Box s={[0.02, 0.008, h]} m={trim} p={[-w / 2 - 0.01, 0.003, 0]} />
      {showCenter && center && <lineSegments geometry={center}><lineBasicMaterial color="#f0801e" /></lineSegments>}
      {track.obstacles.map((o, i) => <ObstacleMesh key={o.id} o={o} i={i} />)}
      {track.parking.map((p) => (
        <group key={p.id} position={[p.x, 0.0052, -p.y]} rotation={[0, p.heading, 0]}>
          {[1, -1].map((s) => <Box key={s} s={[p.l, 0.0006, 0.01]} m={M('#1f6fc4', 0.6)} p={[0, 0, (s * p.w) / 2]} cast={false} />)}
          <Box s={[0.01, 0.0006, p.w]} m={M('#1f6fc4', 0.6)} p={[p.l / 2, 0, 0]} cast={false} />
          <Sign text="P" color="#1f6fc4" p={[p.l / 2 + 0.05, 0, -p.w / 2]} />
        </group>
      ))}
      <Gantry track={track} at={pointAt(ct.main, track.startS)} label={ct.main.closed ? '起点 / 终点' : '起点'} color="#f0801e" />
      {!ct.main.closed && !track.parking.length && <Gantry track={track} at={pointAt(ct.main, ct.main.length - 0.2)} label="终点" color="#3a8dde" />}
      <Checkpoints track={track} ct={ct} />
    </group>
  );
}
function Sign({ text, color, p }: { text: string; color: string; p: V3 }) {
  const t = panelTex(`sign${text}${color}`, 128, 128, (g, w, h) => { g.fillStyle = color; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = `bold 92px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 6); });
  const m = useMemo(() => new THREE.MeshStandardMaterial({ map: t, roughness: 0.5, side: THREE.DoubleSide }), [t]);
  return (
    <group position={p}>
      <Cyl d={0.006} h={0.2} m={M('#9aa0a6', 0.4, 0.8)} p={[0, 0.1, 0]} />
      <mesh material={m} position={[-0.004, 0.2, 0]} rotation={[0, -HP, 0]} castShadow><planeGeometry args={[0.08, 0.08]} /></mesh>
    </group>
  );
}
function Checkpoints({ track, ct }: { track: Track; ct: NonNullable<ReturnType<typeof useCompiled>> }) {
  const at = useMemo(() => {
    const L = ct.main.closed ? ct.main.length : ct.main.length - 0.25;
    return Array.from({ length: track.checkpoints }, (_, i) => pointAt(ct.main, track.startS + ((i + 1) * L) / (track.checkpoints + 1)));
  }, [track, ct]);
  const flag = M('#3a8dde', 0.6, 0, { side: THREE.DoubleSide });
  return (<>{at.map((a, i) => (
    <group key={i} position={[a.x, 0.004, -a.y]} rotation={[0, a.heading, 0]}>
      {[1, -1].map((s) => (
        <group key={s} position={[0, 0, s * 0.19]}>
          <Cyl d={0.026} h={0.005} m={M('#22262a', 0.6)} p={[0, 0.0025, 0]} />
          <Cyl d={0.004} h={0.13} m={M('#d7dadd', 0.4, 0.5)} p={[0, 0.065, 0]} />
          <mesh position={[0.024, 0.115, 0]} material={flag} castShadow><planeGeometry args={[0.044, 0.026]} /></mesh>
        </group>
      ))}
    </group>
  ))}</>);
}

/** 起终点计时龙门，屏幕显示真实仿真时钟 */
function Gantry({ at, label, color, track }: { track: Track; at: { x: number; y: number; heading: number }; label: string; color: string }) {
  const half = track.parking.length || track.obstacles.length ? 0.3 : 0.26;
  const H = 0.36;
  const { tex, cv } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 128;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return { tex: t, cv: c };
  }, []);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#000', emissive: '#fff', emissiveMap: tex, emissiveIntensity: 1.1, roughness: 0.4 }), [tex]);
  const last = useRef('');
  useFrame(() => {
    const clk = sim.replay ? sim.replay.t : (sim.cur?.clock ?? 0);
    const s = clk < 0 ? `-${(-clk).toFixed(1)}` : clk.toFixed(2);
    if (s === last.current) return;
    last.current = s;
    const g = cv.getContext('2d')!;
    g.fillStyle = '#0a0b0c'; g.fillRect(0, 0, 512, 128);
    g.fillStyle = color; g.fillRect(0, 0, 10, 128);
    g.fillStyle = '#dfe3e6'; g.font = `bold 40px ${FONT}`; g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillText(label, 28, 66);
    g.fillStyle = clk < 0 ? '#ff6a3a' : '#ffb347'; g.font = 'bold 66px Consolas,"DejaVu Sans Mono",monospace'; g.textAlign = 'right'; g.fillText(s, 496, 68);
    tex.needsUpdate = true;
  });
  const al = M('#a7adb3', 0.35, 0.85);
  return (
    <group position={[at.x, 0.004, -at.y]} rotation={[0, at.heading, 0]}>
      {[1, -1].map((s) => (
        <group key={s} position={[0, 0, s * half]}>
          <RBox s={[0.09, 0.012, 0.05]} rad={0.003} m={M('#22262a', 0.6, 0.3)} p={[0, 0.006, 0]} />
          {[-0.015, 0.015].map((x) => <Cyl key={x} d={0.008} h={H} m={al} p={[x, H / 2, 0]} />)}
          {[0.07, 0.14, 0.21, 0.28].map((y, i) => <Cyl key={y} d={0.004} h={0.036} m={al} p={[0, y, 0]} r={[0, 0, i % 2 ? 0.75 : -0.75]} seg={8} />)}
          <Box s={[0.012, 0.016, 0.01]} m={M('#111', 0.5)} p={[0.02, 0.03, -s * 0.008]} />
          <Box s={[0.003, 0.004, 0.002]} m={glow('#ff3a2a', 3)} p={[0.02, 0.03, -s * 0.014]} cast={false} />
        </group>
      ))}
      <RBox s={[0.024, 0.09, half * 2 + 0.04]} rad={0.004} m={M('#17191c', 0.5, 0.3)} p={[0, H + 0.02, 0]} />
      {[1, -1].map((s) => (
        <mesh key={s} position={[s * 0.0126, H + 0.02, 0]} rotation={[0, s * HP, 0]} material={mat}><planeGeometry args={[half * 2, 0.076]} /></mesh>
      ))}
      <StartFloor half={half} />
    </group>
  );
}
/** 线两侧的方格旗地贴：避开引导线，不影响传感器读数 */
function StartFloor({ half }: { half: number }) {
  const t = panelTex('checker', 64, 128, (g) => { for (let i = 0; i < 4; i++) for (let j = 0; j < 8; j++) { g.fillStyle = (i + j) % 2 ? '#16181a' : '#f2f2f0'; g.fillRect(i * 16, j * 16, 16, 16); } });
  const m = useMemo(() => new THREE.MeshStandardMaterial({ map: t, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 }), [t]);
  const w = half - 0.1;
  return (<>{[1, -1].map((s) => <mesh key={s} rotation={[-HP, 0, 0]} position={[0, 0.0006, s * (0.1 + w / 2 - 0.02)]} material={m} receiveShadow><planeGeometry args={[0.06, w - 0.04]} /></mesh>)}</>);
}

function ObstacleMesh({ o, i }: { o: Obstacle; i: number }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    let p = sim.cur?.obstacles[i];
    if (sim.replay && o.motion) {
      const k = Math.sin((2 * Math.PI * (sim.replay.t + (sim.cfg?.race.countdown ?? 0))) / o.motion.period);
      p = [o.x + o.motion.ax * k, o.y + o.motion.ay * k];
    }
    if (!o.motion || !p) p = [o.x, o.y];
    ref.current?.position.set(p[0], 0.004, -p[1]);
  });
  const orange = M('#e4571b', 0.55);
  const white = M('#eeeeea', 0.5);
  const tape = panelTex('stripe', 128, 128, (g, w, h) => { g.fillStyle = '#f0c419'; g.fillRect(0, 0, w, h); g.fillStyle = '#17181a'; for (let k = -2; k < 4; k++) { g.beginPath(); g.moveTo(k * 48, h); g.lineTo(k * 48 + 24, h); g.lineTo(k * 48 + 24 + h, 0); g.lineTo(k * 48 + h, 0); g.fill(); } });
  const tm = useMemo(() => new THREE.MeshStandardMaterial({ map: tape, roughness: 0.6 }), [tape]);
  return (
    <group ref={ref} position={[o.x, 0.004, -o.y]} rotation={[0, o.heading, 0]}>
      {o.type === 'cone' && (<>
        <RBox s={[o.w, 0.008, o.w]} rad={0.003} m={M('#1d1e20', 0.8)} p={[0, 0.004, 0]} />
        <Lathe prof={[[0, o.h], [o.w * 0.07, o.h], [o.w * 0.1, o.h * 0.95], [o.w * 0.4, 0.012], [o.w * 0.44, 0.008]]} m={orange} />
        <Cyl d={o.w * 0.6} d2={o.w * 0.44} h={o.h * 0.25} m={white} p={[0, o.h * 0.42, 0]} />
        <Cyl d={o.w * 0.36} d2={o.w * 0.28} h={o.h * 0.13} m={white} p={[0, o.h * 0.71, 0]} />
      </>)}
      {o.type === 'cylinder' && (<>
        <Cyl d={o.w} h={o.h} m={M('#c23a2a', 0.45, 0.1)} p={[0, o.h / 2, 0]} seg={36} />
        {[0.06, 0.5, 0.94].map((k) => <Cyl key={k} d={o.w * 1.04} h={0.006} m={M('#8d9196', 0.4, 0.7)} p={[0, o.h * k, 0]} seg={36} />)}
        <Cyl d={o.w * 0.92} h={0.003} m={M('#7e2a20', 0.5)} p={[0, o.h, 0]} seg={36} />
      </>)}
      {o.type === 'box' && (<>
        <RBox s={[o.l, o.h, o.w]} rad={0.003} m={M('#a9824f', 0.9)} p={[0, o.h / 2, 0]} />
        <Box s={[o.l * 0.16, o.h + 0.001, o.w + 0.001]} m={M('#c9ad7d', 0.35)} p={[0, o.h / 2, 0]} cast={false} />
      </>)}
      {o.type === 'wall' && (<>
        <mesh material={tm} position={[0, o.h * 0.7, 0]} castShadow receiveShadow><boxGeometry args={[o.l, o.h * 0.4, o.w]} /></mesh>
        {[-1, 1].map((s) => <Box key={s} s={[0.02, o.h, Math.max(o.w, 0.06)]} m={M('#2a2d31', 0.6, 0.4)} p={[s * o.l * 0.42, o.h / 2, 0]} />)}
      </>)}
    </group>
  );
}
