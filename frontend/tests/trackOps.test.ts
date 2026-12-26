import { describe, expect, it } from 'vitest';
import { BUILTIN_TRACKS, builtinTrack, clone, compileTrack, makeCar, makeSim, project, randomTrack, runHeadless, samplePath, trackToSvg, validateTrack } from '../src/core';
import { appendElement, ELEMENTS, freehand, insertPoint, MIRROR_X, MIRROR_Y, newTrack, reversePath, rotM, smooth, toggleGap, xformTrack } from '../src/lib/trackOps';

const run = (t: ReturnType<typeof newTrack>) => { const w = runHeadless(makeSim(t, [makeCar('c', 'c', 'diff2', 'pid', t)], { timeLimit: 60 })); return w.cars[0].metrics(w.t, w.go); };
describe('赛道编辑操作', () => {
  it.each(ELEMENTS.map((e) => e[0]))('追加元素 %s 后路径连续且可通行', (el) => {
    const t = newTrack();
    t.board = { w: 8, h: 7 };
    t.paths = [{ id: 'm', role: 'main', closed: false, points: [{ x: -2.5, y: 0, k: 'corner' }, { x: -1.5, y: 0, k: 'corner' }] }];
    const n0 = t.paths[0].points.length;
    const r = appendElement(t.paths[0], el, 0.5);
    expect(r.path.points.length).toBeGreaterThan(n0);
    t.paths = [r.path, ...r.branches];
    // 岔路元素中主路线走右侧
    if (el === 'fork' || el === 'roundabout') t.forkHint = 'right';
    if (el === 'tee') t.forkHint = 'right';
    const tail = appendElement(t.paths[0], 'line', 0.6);
    t.paths[0] = tail.path;
    const pl = samplePath(t.paths[0]);
    for (let i = 1; i < pl.n; i++) expect(Math.hypot(pl.x[i] - pl.x[i - 1], pl.y[i] - pl.y[i - 1])).toBeLessThan(0.03);
    expect(run(t).finished).toBe(true);
  });
  it('插入控制点不改变曲线形状', () => {
    const p = builtinTrack('gp')!.paths[0];
    const a = samplePath(p, 0.02);
    const q = insertPoint(p, a.x[200], a.y[200]);
    expect(q.points.length).toBe(p.points.length + 1);
    const b = samplePath(q, 0.02);
    expect(b.length).toBeCloseTo(a.length, 2);
    for (let i = 0; i < b.n; i += 25) expect(Math.abs(project(a, b.x[i], b.y[i]).d)).toBeLessThan(0.004);
  });
  it('断线切换两次后还原', () => {
    const p = builtinTrack('oval')!.paths[0];
    const { x, y } = { x: samplePath(p).x[100], y: samplePath(p).y[100] };
    const g = toggleGap(p, x, y);
    expect(g.gaps!.length).toBe((p.gaps?.length ?? 0) + 1);
    expect(toggleGap(g, x, y).gaps!.length).toBe(p.gaps?.length ?? 0);
  });
  it.each([['旋转 90°', rotM(90)], ['左右镜像', MIRROR_X], ['上下镜像', MIRROR_Y]] as const)('%s 后长度不变且可通行', (_, m) => {
    for (const id of ['sbend', 'island']) { const t = builtinTrack(id)!; const q = xformTrack(t, m); expect(compileTrack(q).main.length).toBeCloseTo(compileTrack(t).main.length, 2); expect(run(q).finished).toBe(true); }
  });
  it('旋转四次还原', () => {
    const t = builtinTrack('avoid')!;
    let q = clone(t);
    for (let i = 0; i < 4; i++) q = xformTrack(q, rotM(90));
    q.obstacles.forEach((o, i) => { expect(o.x).toBeCloseTo(t.obstacles[i].x, 9); expect(o.y).toBeCloseTo(t.obstacles[i].y, 9); });
    expect(q.board).toEqual(t.board);
  });
  it('手绘闭环识别并可通行', () => {
    const raw = Array.from({ length: 300 }, (_, i) => { const a = (i / 299) * 2 * Math.PI; return [1.5 * Math.cos(a), 1.0 * Math.sin(a) * (1 + 0.15 * Math.cos(3 * a))] as [number, number]; });
    const p = freehand(raw)!;
    expect(p.closed).toBe(true);
    const t = newTrack();
    t.paths = [{ ...smooth(p), role: 'main' }];
    expect(run(t).finished).toBe(true);
    t.paths = [reversePath(t.paths[0])];
    expect(run(t).finished).toBe(true);
  });
  it('过短的笔迹被忽略', () => { expect(freehand([[0, 0], [0.01, 0]])).toBeNull(); });
  it('JSON 往返与 SVG 导出', () => {
    for (const t of BUILTIN_TRACKS) { expect(validateTrack(JSON.parse(JSON.stringify(t)))).toEqual([]); const s = trackToSvg(t); expect(s).toMatch(/^<\?xml|^<svg/); expect(s).toContain('mm'); }
    expect(validateTrack({ name: 1 }).length).toBeGreaterThan(0);
    expect(() => validateTrack(null)).not.toThrow();
  });
  it('随机赛道同种子一致', () => { expect(randomTrack(5, 3)).toEqual(randomTrack(5, 3)); });
});
