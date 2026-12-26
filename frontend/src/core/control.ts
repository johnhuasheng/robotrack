/** 控制基础组件：PID（位置式/增量式）与寻迹检测。只依赖传感器读数，不引用赛道或车辆真值。 */
import { clamp } from './math';

export interface PidGains {
  kp: number;
  ki: number;
  kd: number;
  /** 积分项输出限幅 */
  iLimit: number;
  outMax: number;
  /** 微分低通时间常数 s，0 为不滤波 */
  dTau: number;
}
export interface PidTerms { p: number; i: number; d: number; u: number }

export class Pid {
  private integ = 0;
  private prevE: number | null = null;
  private prevE2 = 0;
  private dF = 0;
  private uInc = 0;
  terms: PidTerms = { p: 0, i: 0, d: 0, u: 0 };
  constructor(public g: PidGains, public mode: 'position' | 'increment' = 'position') {}
  reset() {
    this.integ = this.dF = this.uInc = this.prevE2 = 0;
    this.prevE = null;
    this.terms = { p: 0, i: 0, d: 0, u: 0 };
  }
  update(e: number, dt: number): number {
    const g = this.g;
    const pe = this.prevE ?? e;
    if (this.mode === 'position') {
      const p = g.kp * e;
      const raw = dt > 0 ? (e - pe) / dt : 0;
      this.dF += (raw - this.dF) * (g.dTau > 0 ? dt / (g.dTau + dt) : 1);
      const d = g.kd * this.dF;
      // 条件积分抗饱和：输出已饱和且误差同向时停止积分
      const uTry = p + this.integ + d;
      if (Math.abs(uTry) < g.outMax || Math.sign(uTry) !== Math.sign(e)) this.integ = clamp(this.integ + g.ki * e * dt, -g.iLimit, g.iLimit);
      const u = clamp(p + this.integ + d, -g.outMax, g.outMax);
      this.terms = { p, i: this.integ, d, u };
    } else {
      // Δu = Kp(e-e1) + Ki e dt + Kd (e-2e1+e2)/dt
      const pe2 = this.prevE === null ? e : this.prevE2;
      const dp = this.prevE === null ? g.kp * e : g.kp * (e - pe);
      const di = g.ki * e * dt;
      const raw = dt > 0 ? (g.kd * (e - 2 * pe + pe2)) / dt : 0;
      this.dF += (raw - this.dF) * (g.dTau > 0 ? dt / (g.dTau + dt) : 1);
      this.uInc = clamp(this.uInc + dp + di + this.dF, -g.outMax, g.outMax);
      this.prevE2 = pe;
      this.terms = { p: this.terms.p + dp, i: this.terms.i + di, d: this.dF, u: this.uInc };
    }
    this.prevE = e;
    return this.terms.u;
  }
}

export interface LineConfig {
  count: number;
  pitch: number;
  lineWidth: number;
  /** 引导线比底色深 */
  lineDark: boolean;
  forkHint: 'left' | 'right' | 'straight';
  stopOnBar: boolean;
  /** 断线时允许直行保持的距离 m */
  gapHold: number;
}
export type LineState = 'line' | 'cross' | 'corner' | 'fork' | 'gap' | 'lost' | 'stop';
export const LINE_STATE_CN: Record<LineState, string> = { line: '循线', cross: '路口', corner: '直角', fork: '岔路', gap: '断线直行', lost: '丢线搜索', stop: '停车' };

/** 从一帧灰度读数中提取引导线位置，并处理路口、直角、岔路、断线。 */
export class LineTracker {
  /** 归一化偏差，引导线在车右侧为正，范围 -1..1 */
  error = 0;
  state: LineState = 'line';
  /** 丢线时的搜索方向：1 右，-1 左 */
  searchDir = 1;
  private last = 0;
  private lostDist = 0;
  private barDist = 0;
  private pending = 0;
  private cleanDist = 0;
  /** 距上次离开横线（十字或 T 型）的行驶距离 */
  private sinceCross = 1;
  constructor(readonly c: LineConfig) {}

  /** 所有超过阈值的连续探头段 */
  clusters(analog: number[]) {
    const { count, pitch, lineDark } = this.c;
    const half = ((count - 1) / 2) * pitch;
    const d = analog.map((a) => clamp(((lineDark ? 1 - a : a) - 0.08) / 0.84, 0, 1));
    const out: { a: number; b: number; pos: number; width: number }[] = [];
    let i = 0;
    while (i < count) {
      if (d[i] < 0.42) { i++; continue; }
      let j = i;
      while (j + 1 < count && d[j + 1] >= 0.42) j++;
      let sw = 0;
      let sp = 0;
      for (let k = Math.max(0, i - 1); k <= Math.min(count - 1, j + 1); k++) {
        const w = d[k] > 0.12 ? d[k] : 0;
        sw += w;
        sp += w * (k * pitch - half);
      }
      out.push({ a: i, b: j, pos: sp / sw / half, width: (j - i + 1) * pitch });
      i = j + 1;
    }
    return out;
  }

  update(analog: number[], ds: number): void {
    const { count, pitch, lineWidth, forkHint } = this.c;
    if (this.state === 'stop') return;
    const cl = this.clusters(analog);
    this.sinceCross += ds;
    const half = ((count - 1) / 2) * pitch;
    const hintSign = forkHint === 'right' ? 1 : forkHint === 'left' ? -1 : 0;
    if (!cl.length) {
      this.lostDist += ds;
      this.barDist = 0;
      if (this.sinceCross < 0.08 && this.lostDist > 0.03 && hintSign) {
        // 横线之后前方无线：T 型路口，按规则方向转
        this.pending = hintSign;
        this.searchDir = hintSign;
        this.state = 'lost';
      } else if (this.pending !== 0) {
        this.searchDir = this.pending;
        this.state = 'lost';
      } else if (this.lostDist < this.c.gapHold && Math.abs(this.last) < 0.6) {
        this.state = 'gap';
        this.error = this.last * Math.exp(-this.lostDist / 0.05);
        return;
      } else {
        if (this.state !== 'lost') this.searchDir = Math.abs(this.last) > 0.25 ? Math.sign(this.last) : hintSign || Math.sign(this.last) || 1;
        this.state = 'lost';
      }
      this.error = this.searchDir;
      return;
    }
    this.lostDist = 0;
    let e: number;
    if (cl.length === 1) {
      const c = cl[0];
      const wide = c.width > lineWidth * 1.9 + pitch * 0.5;
      const L = c.a === 0;
      const R = c.b === count - 1;
      if (c.b - c.a + 1 >= count - 1 || (wide && L && R)) {
        this.state = 'cross';
        this.sinceCross = 0;
        this.barDist += ds;
        if (this.barDist > 0.2) {
          // 全黑持续过长，不可能是路口，视为离开场地
          this.state = 'lost';
          this.error = this.searchDir;
          return;
        }
        if (this.c.stopOnBar && this.barDist > lineWidth * 2.2) {
          this.state = 'stop';
          this.error = 0;
          return;
        }
        this.pending = 0;
        this.cleanDist = 0;
        e = this.last * 0.7;
      } else if (wide) {
        this.barDist = 0;
        this.cleanDist = 0;
        const lo = (c.a * pitch - half) / half;
        const hi = (c.b * pitch - half) / half;
        const lw = lineWidth / 2 / half;
        if (L || R) {
          this.state = 'corner';
          if (this.sinceCross > 0.06) this.pending = R ? 1 : -1;
          e = clamp(this.last, lo + lw, hi - lw);
        } else {
          this.state = 'fork';
          e = hintSign > 0 ? hi - lw : hintSign < 0 ? lo + lw : clamp(this.last, lo + lw, hi - lw);
        }
      } else {
        this.barDist = 0;
        this.cleanDist += ds;
        if (this.cleanDist > 0.03) this.pending = 0;
        this.state = 'line';
        e = c.pos;
      }
    } else {
      this.barDist = 0;
      this.cleanDist = 0;
      this.state = 'fork';
      const pick = hintSign > 0 ? cl[cl.length - 1] : hintSign < 0 ? cl[0] : cl.reduce((a, b) => (Math.abs(b.pos - this.last) < Math.abs(a.pos - this.last) ? b : a));
      e = pick.pos;
    }
    this.error = clamp(e, -1, 1);
    this.last = this.error;
  }
}
