import type { ChildProcess } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pythonRun } from '../../tools/pythonSim';
import { startBackend } from './backend';

let b: { base: string; proc: ChildProcess };
beforeAll(async () => { b = await startBackend(); }, 40000);
afterAll(() => { b?.proc.kill(); });
const dir = resolve(import.meta.dirname, '../../../examples/algorithms');
const code = (f: string) => readFileSync(`${dir}/${f}`, 'utf8');
describe('Python 控制器闭环', () => {
  it.concurrent.each(readdirSync(dir).filter((f) => f.endsWith('.py') && !f.startsWith('00')))('示例 %s 能跑完示例赛道', async (f) => {
    const w = await pythonRun(code(f), undefined, 1, b.base);
    const m = w.cars[0].metrics(w.t, w.go);
    expect(w.events.filter((e) => e.kind === 'error')).toEqual([]);
    expect(m.finished).toBe(true);
    expect(m.collisions).toBe(0);
  }, 115000);
  it('同一种子两次运行结果逐位一致', async () => {
    const r = await Promise.all([1, 2].map(() => pythonRun(code('03_PD控制.py'), 'oval', 5, b.base)));
    expect(r[0].cars[0].rec.rows).toEqual(r[1].cars[0].rec.rows);
  }, 60000);
  it('未勾选的数据来源不可读取', async () => {
    const w = await pythonRun('# 数据来源：gray\ndef control(sensor, dt):\n    return sensor.x, 0', 'oval', 1, b.base);
    expect(w.cars[0].status).toBe('dnf');
    expect(w.events.some((e) => e.kind === 'error' && e.msg.includes('不可用'))).toBe(true);
    const m = await pythonRun('# 数据来源：gray\ndef control(sensor, dt):\n    return track.x[0], 0', 'oval', 1, b.base);
    expect(m.events.some((e) => e.kind === 'error' && e.msg.includes('NameError'))).toBe(true);
  });
  it('死循环只终止该小车', async () => {
    const w = await pythonRun('# 数据来源：gray\ndef control(sensor, dt):\n    while sensor.t > 0.05: pass\n    return 0.2, 0.2', 'oval', 1, b.base);
    expect(w.events.map((e) => e.msg).join()).toContain('执行超时');
  }, 20000);
});
