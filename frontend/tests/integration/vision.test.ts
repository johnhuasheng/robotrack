import type { ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { builtinTrack } from '../../src/core';
import { visionRun } from '../../tools/visionSim';
import { startBackend } from './backend';

let b: { base: string; proc: ChildProcess };
beforeAll(async () => { b = await startBackend(); process.env.BACKEND = b.base; }, 40000);
afterAll(() => { b?.proc.kill(); });
describe('OpenCV 视觉闭环', () => {
  it.concurrent.each([['oval', 'diff2'], ['right', 'diff2'], ['island', 'diff2'], ['parking', 'diff2'], ['night', 'diff2'], ['rounded', 'ackermann']] as const)('%s 赛道 %s 车型能跑完', async (id, type) => {
    const w = await visionRun(builtinTrack(id)!, type, 9, {});
    const m = w.cars[0].metrics(w.t, w.go);
    expect(m.finished, JSON.stringify(w.events.at(-1)) + w.cars[0].out.state).toBe(true);
    expect(m.offTrack).toBe(0);
  }, 115000);
});
