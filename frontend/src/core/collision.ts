/** 凸多边形/圆碰撞检测（分离轴）与冲量求解 */
import type { RayTarget } from './sensors';
import type { Vehicle } from './vehicle';
import type { Vec2 } from './math';

export interface Contact { nx: number; ny: number; depth: number; px: number; py: number }

export function corners(x: number, y: number, h: number, hx: number, hy: number): Vec2[] {
  const c = Math.cos(h);
  const s = Math.sin(h);
  return [[hx, hy], [-hx, hy], [-hx, -hy], [hx, -hy]].map(([a, b]) => [x + a * c - b * s, y + a * s + b * c]);
}
const inside = (p: Vec2, x: number, y: number, h: number, hx: number, hy: number) => {
  const c = Math.cos(h), s = Math.sin(h), dx = p[0] - x, dy = p[1] - y;
  return Math.abs(dx * c + dy * s) <= hx + 1e-9 && Math.abs(-dx * s + dy * c) <= hy + 1e-9;
};

/** 法线从 B 指向 A（A 为车辆矩形） */
export function boxBox(a: RayTarget, b: RayTarget): Contact | null {
  const A = corners(a.x, a.y, a.heading, a.hx, a.hy);
  const B = corners(b.x, b.y, b.heading, b.hx, b.hy);
  let depth = Infinity, nx = 0, ny = 0;
  for (const h of [a.heading, a.heading + Math.PI / 2, b.heading, b.heading + Math.PI / 2]) {
    const ax = Math.cos(h), ay = Math.sin(h);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const p of A) { const d = p[0] * ax + p[1] * ay; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
    for (const p of B) { const d = p[0] * ax + p[1] * ay; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
    const o = Math.min(a1, b1) - Math.max(a0, b0);
    if (o <= 0) return null;
    if (o < depth) {
      depth = o;
      const sg = a0 + a1 > b0 + b1 ? 1 : -1;
      nx = ax * sg; ny = ay * sg;
    }
  }
  let px = 0, py = 0, n = 0;
  for (const p of A) if (inside(p, b.x, b.y, b.heading, b.hx, b.hy)) { px += p[0]; py += p[1]; n++; }
  for (const p of B) if (inside(p, a.x, a.y, a.heading, a.hx, a.hy)) { px += p[0]; py += p[1]; n++; }
  if (!n) { px = (a.x + b.x) / 2; py = (a.y + b.y) / 2; n = 1; }
  return { nx, ny, depth, px: px / n, py: py / n };
}
export function boxCircle(a: RayTarget, c: RayTarget): Contact | null {
  const co = Math.cos(a.heading), s = Math.sin(a.heading);
  const lx = (c.x - a.x) * co + (c.y - a.y) * s;
  const ly = -(c.x - a.x) * s + (c.y - a.y) * co;
  let qx = Math.max(-a.hx, Math.min(a.hx, lx));
  let qy = Math.max(-a.hy, Math.min(a.hy, ly));
  let dx = qx - lx, dy = qy - ly;
  let d = Math.hypot(dx, dy);
  let depth: number;
  if (d > 1e-9) {
    if (d >= c.hx) return null;
    depth = c.hx - d;
    dx /= d; dy /= d;
  } else {
    // 圆心在矩形内：沿最近面推出
    const ex = a.hx - Math.abs(lx), ey = a.hy - Math.abs(ly);
    if (ex < ey) { dx = -Math.sign(lx) || -1; dy = 0; d = ex; } else { dx = 0; dy = -Math.sign(ly) || -1; d = ey; }
    depth = c.hx + d;
    qx = lx; qy = ly;
  }
  return { nx: dx * co - dy * s, ny: dx * s + dy * co, depth, px: a.x + qx * co - qy * s, py: a.y + qx * s + qy * co };
}

export function vehicleBox(v: Vehicle): RayTarget {
  const [x, y] = v.center();
  return { kind: 'box', x, y, heading: v.st.yaw, hx: v.p.length / 2, hy: v.p.width / 2 };
}

/** 对接触点求解法向与摩擦冲量，b 为空表示固定物体。返回法向冲量大小。 */
export function resolve(a: Vehicle, b: Vehicle | null, k: Contact, vb: Vec2 = [0, 0]): number {
  const e = 0.15, mu = 0.35;
  const im = (v: Vehicle, nx: number, ny: number) => { const r = (k.px - v.st.x) * ny - (k.py - v.st.y) * nx; return 1 / v.p.mass + (r * r) / v.inertia; };
  const va = a.velAt(k.px, k.py);
  const v2 = b ? b.velAt(k.px, k.py) : vb;
  const rx = va[0] - v2[0], ry = va[1] - v2[1];
  const vn = rx * k.nx + ry * k.ny;
  let J = 0;
  if (vn < 0) {
    J = (-(1 + e) * vn) / (im(a, k.nx, k.ny) + (b ? im(b, k.nx, k.ny) : 0));
    const tx = -k.ny, ty = k.nx;
    const vt = rx * tx + ry * ty;
    let jt = -vt / (im(a, tx, ty) + (b ? im(b, tx, ty) : 0));
    jt = Math.max(-mu * J, Math.min(mu * J, jt));
    const jx = J * k.nx + jt * tx, jy = J * k.ny + jt * ty;
    a.impulse(jx, jy, k.px, k.py);
    b?.impulse(-jx, -jy, k.px, k.py);
  }
  const push = Math.max(0, k.depth - 0.0005) * 0.6;
  const f = b ? 0.5 : 1;
  a.st.x += k.nx * push * f;
  a.st.y += k.ny * push * f;
  if (b) { b.st.x -= k.nx * push * f; b.st.y -= k.ny * push * f; }
  return J;
}
