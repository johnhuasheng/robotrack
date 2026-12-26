import { describe, expect, it } from 'vitest';
import { BUILTIN_TRACKS, builtinTrack, clone, compileTrack, PathBuilder, project, randomTrack, rasterize, roundedPoly, samplePath, sampleRaster, trackStats, trackToSvg, validateTrack, WHITE_LEVEL, BLACK_LEVEL } from '../src/core';

describe('赛道几何', () => {
  it('圆弧长度与曲率', () => {
    const p = samplePath(new PathBuilder(0, 0).arc(0.5, 90).path('main', false));
    expect(p.length).toBeCloseTo((Math.PI / 2) * 0.5, 4);
    expect(p.curvature[Math.floor(p.n / 2)]).toBeCloseTo(2, 1);
  });
  it('圆角矩形周长等于解析值', () => {
    const p = samplePath(roundedPoly([[-1, -1, 0.3], [1, -1, 0.3], [1, 1, 0.3], [-1, 1, 0.3]]));
    expect(p.length).toBeCloseTo(8 - 8 * 0.3 + 2 * Math.PI * 0.3, 2);
  });
  it('环岛入口与出口在同一直线上且切线连续', () => {
    const b = new PathBuilder(0, 0).roundabout(0.4, 0.3);
    expect(b.y).toBeCloseTo(0, 6);
    expect(b.x).toBeCloseTo(PathBuilder.roundaboutLength(0.4, 0.3), 6);
    expect(Math.cos(b.h)).toBeCloseTo(1, 6);
  });
  it('投影给出左正右负的偏差，窗口搜索不会跳到交叉的另一条线', () => {
    const ct = compileTrack(builtinTrack('eight')!);
    const L = ct.main.length;
    const pr = project(ct.main, 0, 0.0, 0.02);
    expect(Math.min(pr.s, L - pr.s)).toBeLessThan(0.1);
    const o = compileTrack(builtinTrack('oval')!);
    expect(project(o.main, 0, -0.75).d).toBeCloseTo(0.05, 3);
    expect(project(o.main, 0, -0.85).d).toBeCloseTo(-0.05, 3);
  });
});
describe('反射率图', () => {
  it('线上为黑、线外为白、线宽正确', () => {
    const t = builtinTrack('oval')!;
    const r = rasterize(t);
    expect(sampleRaster(r, 0, -0.8) * 255).toBeCloseTo(BLACK_LEVEL, 0);
    expect(sampleRaster(r, 0, -0.7) * 255).toBeCloseTo(WHITE_LEVEL, 0);
    let w = 0;
    for (let y = -0.85; y < -0.75; y += 0.0005) if (sampleRaster(r, 0, y) < 0.5) w += 0.0005;
    expect(w).toBeCloseTo(t.lineWidth, 2);
  });
  it('反相赛道', () => {
    const r = rasterize({ ...builtinTrack('oval')!, invert: true });
    expect(sampleRaster(r, 0, -0.8)).toBeGreaterThan(0.8);
    expect(sampleRaster(r, 0, 0)).toBeLessThan(0.1);
  });
  it('断线处没有线', () => {
    const t = clone(builtinTrack('oval')!);
    t.paths[0].gaps = [{ s: 0.5, len: 0.2 }];
    expect(sampleRaster(rasterize(t), -0.3, -0.8)).toBeGreaterThan(0.8);
  });
});
describe('内置与随机赛道', () => {
  it('至少 15 条且编号唯一、都能编译、都在场地内', () => {
    expect(BUILTIN_TRACKS.length).toBeGreaterThanOrEqual(15);
    expect(new Set(BUILTIN_TRACKS.map((t) => t.id)).size).toBe(BUILTIN_TRACKS.length);
    for (const t of BUILTIN_TRACKS) {
      expect(validateTrack(JSON.parse(JSON.stringify(t)))).toEqual([]);
      const p = samplePath(t.paths[0]);
      expect(p.length).toBeGreaterThan(5);
      for (let i = 0; i < p.n; i++) { expect(Math.abs(p.x[i])).toBeLessThan(t.board.w / 2 - 0.15); expect(Math.abs(p.y[i])).toBeLessThan(t.board.h / 2 - 0.15); }
    }
  });
  it('随机赛道可复现并满足最小半径', () => {
    for (let s = 1; s <= 8; s++) {
      const a = randomTrack(s);
      expect(randomTrack(s)).toEqual(a);
      expect(trackStats(a).minRadius).toBeGreaterThan(0.3);
    }
  });
  it('无效 JSON 会被拒绝，SVG 导出包含全部路径', () => {
    expect(validateTrack({}).length).toBeGreaterThan(0);
    const t = builtinTrack('island')!;
    expect(trackToSvg(t).match(/<path /g)!.length).toBe(t.paths.length);
  });
});
