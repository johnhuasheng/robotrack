import { useMemo, type ReactNode } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Material } from 'three';

type V3 = [number, number, number];
interface P { p?: V3; r?: V3; m: Material; cast?: boolean; recv?: boolean; children?: ReactNode }

const geo = new Map<string, THREE.BufferGeometry>();
const G = (k: string, f: () => THREE.BufferGeometry) => { let g = geo.get(k); if (!g) { g = f(); geo.set(k, g); } return g; };

export function Box({ s, p, r, m, cast = true, recv = true, children }: P & { s: V3 }) {
  return <mesh geometry={G(`b${s}`, () => new THREE.BoxGeometry(...s))} material={m} position={p} rotation={r} castShadow={cast} receiveShadow={recv}>{children}</mesh>;
}
export function RBox({ s, rad = 0.004, p, r, m, cast = true, recv = true, children }: P & { s: V3; rad?: number }) {
  return <mesh geometry={G(`r${s}${rad}`, () => new RoundedBoxGeometry(...s, 3, Math.min(rad, Math.min(...s) / 2 - 1e-5)))} material={m} position={p} rotation={r} castShadow={cast} receiveShadow={recv}>{children}</mesh>;
}
/** 圆柱，默认轴向为 y */
export function Cyl({ d, h, d2, seg = 24, p, r, m, cast = true, recv = true, children }: P & { d: number; h: number; d2?: number; seg?: number }) {
  return <mesh geometry={G(`c${d},${d2},${h},${seg}`, () => new THREE.CylinderGeometry((d2 ?? d) / 2, d / 2, h, seg))} material={m} position={p} rotation={r} castShadow={cast} receiveShadow={recv}>{children}</mesh>;
}
export function Wire({ pts, d = 0.0016, m }: { pts: V3[]; d?: number; m: Material }) {
  const g = useMemo(() => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(...q))), 20, d / 2, 6), [JSON.stringify(pts), d]);
  return <mesh geometry={g} material={m} castShadow />;
}
export function Lathe({ prof, seg = 40, m, r, p }: { prof: [number, number][]; seg?: number; m: Material; r?: V3; p?: V3 }) {
  return <mesh geometry={G(`l${prof.join()}${seg}`, () => new THREE.LatheGeometry(prof.map((q) => new THREE.Vector2(...q)), seg))} material={m} rotation={r} position={p} castShadow receiveShadow />;
}
/** 实例化重复物体 */
export function Repeat({ geometry, m, at, cast = true }: { geometry: THREE.BufferGeometry; m: Material; at: { p: V3; r?: V3; s?: V3 }[]; cast?: boolean }) {
  return (
    <instancedMesh key={at.length} args={[geometry, m, at.length]} castShadow={cast} receiveShadow frustumCulled={false}
      ref={(q) => {
        if (!q) return;
        const o = new THREE.Object3D();
        at.forEach((a, i) => { o.position.set(...a.p); o.rotation.set(...(a.r ?? [0, 0, 0])); o.scale.set(...(a.s ?? [1, 1, 1])); o.updateMatrix(); q.setMatrixAt(i, o.matrix); });
        q.instanceMatrix.needsUpdate = true;
      }} />
  );
}
export const boxGeo = (s: V3) => G(`b${s}`, () => new THREE.BoxGeometry(...s));
export const cylGeo = (d: number, h: number, seg = 16, d2 = d) => G(`c${d},${d2},${h},${seg}`, () => new THREE.CylinderGeometry(d2 / 2, d / 2, h, seg));
export type { V3 };
