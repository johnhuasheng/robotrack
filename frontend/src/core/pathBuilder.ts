/** 海龟式路径构造器：直线、圆弧、环岛等元素的精确贝塞尔表示。内置赛道与编辑器元素共用。 */
import { DEG, type Vec2 } from './math';
import type { PathPoint, TrackPath } from './track';

export class PathBuilder {
  pts: PathPoint[] = [];
  branches: TrackPath[] = [];
  x: number;
  y: number;
  /** 朝向（弧度） */
  h: number;
  private static uid = 0;

  constructor(x: number, y: number, headingDeg = 0) {
    this.x = x;
    this.y = y;
    this.h = headingDeg * DEG;
    this.pts.push({ x, y, k: 'bezier', in: [0, 0], out: [0, 0] });
  }

  private push(x: number, y: number, out: Vec2, inn: Vec2) {
    this.pts[this.pts.length - 1].out = out;
    this.pts.push({ x, y, k: 'bezier', in: inn, out: [0, 0] });
    this.x = x;
    this.y = y;
  }

  line(d: number) {
    if (Math.abs(d) < 1e-9) return this;
    const c = Math.cos(this.h);
    const s = Math.sin(this.h);
    const k = d / 3;
    this.push(this.x + c * d, this.y + s * d, [c * k, s * k], [-c * k, -s * k]);
    return this;
  }
  /** 沿当前方向走到指定 x */
  toX(x: number) {
    return this.line((x - this.x) / Math.cos(this.h));
  }
  toY(y: number) {
    return this.line((y - this.y) / Math.sin(this.h));
  }
  /** 原地转向（形成折角），左转为正 */
  turn(deg: number) {
    this.h += deg * DEG;
    return this;
  }
  /** 圆弧，左转为正 */
  arc(r: number, deg: number) {
    const n = Math.max(1, Math.ceil(Math.abs(deg) / 45 - 1e-9));
    const a = (deg * DEG) / n;
    const sg = Math.sign(a);
    const k = (4 / 3) * Math.tan(Math.abs(a) / 4) * r;
    for (let i = 0; i < n; i++) {
      const cx = this.x - Math.sin(this.h) * r * sg;
      const cy = this.y + Math.cos(this.h) * r * sg;
      const h2 = this.h + a;
      const nx = cx + Math.sin(h2) * r * sg;
      const ny = cy - Math.cos(h2) * r * sg;
      const o: Vec2 = [Math.cos(this.h) * k, Math.sin(this.h) * k];
      const ii: Vec2 = [-Math.cos(h2) * k, -Math.sin(h2) * k];
      this.h = h2;
      this.push(nx, ny, o, ii);
    }
    return this;
  }
  /** S 弯 */
  s(r: number, deg: number) {
    return this.arc(r, deg).arc(r, -2 * deg).arc(r, deg);
  }
  /**
   * 环岛。主路径走右侧（逆时针绕行），另一侧弧线与入口作为岔路绘制。
   * R 环岛半径，f 入口圆角半径。
   */
  roundabout(R: number, f: number) {
    const d = Math.sqrt((R + f) ** 2 - f ** 2);
    const alpha = Math.atan2(f, d) / DEG;
    const mirror = new PathBuilder(this.x, this.y, this.h / DEG);
    mirror.arc(f, 90 - alpha);
    mirror.arc(R, -(180 - 2 * alpha));
    mirror.arc(f, 90 - alpha);
    this.branches.push(mirror.path('branch', false));
    this.arc(f, -(90 - alpha));
    const side = new PathBuilder(this.x, this.y, this.h / DEG);
    this.arc(R, 180 - 2 * alpha);
    const side2 = new PathBuilder(this.x, this.y, this.h / DEG);
    side2.arc(R, 2 * alpha);
    this.branches.push(side2.path('branch', false));
    side.h += Math.PI;
    side.arc(R, -2 * alpha);
    this.branches.push(side.path('branch', false));
    this.arc(f, -(90 - alpha));
    return this;
  }
  static roundaboutLength(R: number, f: number) {
    return 2 * Math.sqrt((R + f) ** 2 - f ** 2);
  }
  path(role: 'main' | 'branch' = 'main', closed = true): TrackPath {
    const pts = this.pts.map((p) => ({ ...p }));
    if (closed && pts.length > 2) {
      const a = pts[0];
      const b = pts[pts.length - 1];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-3) {
        a.in = b.in;
        pts.pop();
      } else {
        // 直线闭合
        const v: Vec2 = [(a.x - b.x) / 3, (a.y - b.y) / 3];
        b.out = v;
        a.in = [-v[0], -v[1]];
      }
    }
    return { id: `p${++PathBuilder.uid}`, role, points: pts, closed };
  }
}

/** 圆角多边形：顶点 [x, y, 圆角半径]，半径 0 为直角折线。始终闭合。 */
export function roundedPoly(v: [number, number, number][]): TrackPath {
  const n = v.length;
  // 起点取首边中点
  const pts: PathPoint[] = [];
  for (let i = 0; i < n; i++) {
    const a = v[(i + n - 1) % n];
    const b = v[i];
    const c = v[(i + 1) % n];
    const h1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const h2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let da = h2 - h1;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    const r = b[2];
    if (r <= 0 || Math.abs(da) < 1e-6) {
      pts.push({ x: b[0], y: b[1], k: 'bezier', in: [0, 0], out: [0, 0] });
      continue;
    }
    const t = r * Math.tan(Math.abs(da) / 2);
    const pb = new PathBuilder(b[0] - Math.cos(h1) * t, b[1] - Math.sin(h1) * t, h1 / DEG);
    pb.arc(r, da / DEG);
    pts.push(...pb.pts);
  }
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (!Math.hypot(...a.out!) && !Math.hypot(...b.in!)) {
      const d: Vec2 = [(b.x - a.x) / 3, (b.y - a.y) / 3];
      a.out = d;
      b.in = [-d[0], -d[1]];
    }
  }
  return { id: 'main', role: 'main', points: pts, closed: true };
}
