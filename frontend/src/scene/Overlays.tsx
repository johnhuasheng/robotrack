/** 传感器探测可视化、行驶轨迹与规划路径 */
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { grayLayout, REC, REC_FIELDS, type CarConfig } from '../core';
import { recGet, recIndex, sim } from '../sim/client';

/** 探头落点：颜色表示读数，位置由真实车体位姿与安装参数算出 */
export function SensorGizmo({ cfg }: { cfg: CarConfig }) {
  const root = useRef<THREE.Group>(null);
  const dots = useRef<THREE.InstancedMesh>(null);
  const cones = useRef<(THREE.Mesh | null)[]>([]);
  const g = cfg.sensors.gray;
  const pos = useMemo(() => grayLayout(g), [g]);
  const c = useMemo(() => new THREE.Color(), []);
  const o = useMemo(() => new THREE.Object3D(), []);
  const cone = useMemo(() => {
    const h = cfg.sensors.sonar.halfAngle;
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    for (let i = -8; i <= 8; i++) s.lineTo(Math.cos((i / 8) * h), Math.sin((i / 8) * h));
    return new THREE.ShapeGeometry(s);
  }, [cfg.sensors.sonar.halfAngle]);
  useFrame(() => {
    const p = sim.pose(cfg.id);
    if (!p || !root.current) return;
    root.current.position.set(p.x, 0, -p.y);
    root.current.rotation.y = p.yaw;
    let vals: number[] | undefined;
    let sr: number[] | undefined;
    if (sim.replay) {
      const r = sim.replay.recs.get(cfg.id);
      if (r) { const i = recIndex(r, sim.replay.t); const b = i * r.stride; vals = r.rows.slice(b + REC_FIELDS.length, b + r.stride); sr = [recGet(r, i, 'sF'), recGet(r, i, 'sL'), recGet(r, i, 'sR')]; }
    } else { const s = sim.car(cfg.id); vals = s?.gray; sr = s?.sonar; }
    const m = dots.current;
    if (m && vals) {
      pos.forEach(([x, y], i) => {
        const v = vals![i] ?? 1;
        o.position.set(x, 0.0056, -y);
        o.scale.setScalar(1);
        o.rotation.set(-Math.PI / 2, 0, 0);
        o.updateMatrix();
        m.setMatrixAt(i, o.matrix);
        m.setColorAt(i, v < g.threshold ? c.set('#ff7a1a') : c.set('#2f9bff'));
      });
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    cones.current.forEach((q, i) => {
      if (!q) return;
      const r = sr?.[i] ?? 0;
      q.visible = r < cfg.sensors.sonar.maxRange * 0.98;
      q.scale.setScalar(Math.max(0.01, r));
    });
  });
  return (
    <group ref={root}>
      {g.enabled && <instancedMesh key={g.count} ref={dots} args={[undefined, undefined, g.count]} frustumCulled={false} renderOrder={5}>
        <circleGeometry args={[Math.min(0.0045, g.pitch * 0.4), 16]} /><meshBasicMaterial toneMapped={false} transparent opacity={0.95} depthTest={false} />
      </instancedMesh>}
      {cfg.sensors.sonar.enabled && cfg.sensors.sonar.mounts.map((m, i) => (
        <mesh key={i} ref={(q) => { cones.current[i] = q; }} geometry={cone} position={[m.x, 0.05, -m.y]} rotation={[-Math.PI / 2, 0, m.angle]} renderOrder={4}>
          <meshBasicMaterial color="#3a8dde" transparent opacity={0.22} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

const MAX = 12000;
/** 行驶轨迹，来自记录数据 */
export function Trail({ id, color, get }: { id: string; color: string; get?: () => { rows: number[]; stride: number } | undefined }) {
  const line = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX * 3), 3));
    g.setDrawRange(0, 0);
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85, toneMapped: false }));
    l.frustumCulled = false;
    return l;
  }, [color]);
  const n = useRef(0);
  const src = useRef<unknown>(null);
  useFrame(() => {
    const r = get ? get() : (sim.replay?.recs.get(id) ?? sim.recs.get(id));
    if (!r) { line.geometry.setDrawRange(0, 0); return; }
    if (src.current !== r.rows) { src.current = r.rows; n.current = 0; }
    const len = Math.min(MAX, Math.floor(r.rows.length / r.stride));
    const a = line.geometry.attributes.position as THREE.BufferAttribute;
    if (len > n.current) {
      for (let i = n.current; i < len; i++) a.setXYZ(i, r.rows[i * r.stride + REC.x], 0.0075, -r.rows[i * r.stride + REC.y]);
      n.current = len;
      a.needsUpdate = true;
    }
    line.geometry.setDrawRange(0, sim.replay ? Math.min(len, recIndex(r as never, sim.replay.t) + 1) : len);
  });
  return <primitive object={line} />;
}
export function PlanPath({ id }: { id: string }) {
  const line = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(400 * 3), 3));
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: '#46d07a', toneMapped: false }));
    l.frustumCulled = false;
    return l;
  }, []);
  useFrame(() => {
    const p = sim.replay ? undefined : sim.car(id)?.out.path;
    const n = Math.min(400, p?.length ?? 0);
    const a = line.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < n; i++) a.setXYZ(i, p![i][0], 0.012, -p![i][1]);
    a.needsUpdate = true;
    line.geometry.setDrawRange(0, n);
  });
  return <primitive object={line} />;
}
