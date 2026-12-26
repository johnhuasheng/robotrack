/** 实验记录的保存与读取。数据取自仿真记录本身。 */
import { clone, REC_FIELDS, type Metrics, type SimConfig, type SimEvent } from '../core';
import { sim } from '../sim/client';
import { api } from './api';

export interface RunCar { id: string; metrics: Metrics; status: string; sectors: number[]; lapTimes: number[]; stride: number; gray: number; rows: number[] }
export interface RunRecord { id?: number; name: string; created?: string; config: SimConfig; events: SimEvent[]; rank: string[]; cars: RunCar[]; fields: readonly string[] }
export interface RunBrief { id: number; name: string; created: string; track: string; summary: { id: string; name: string; algo: string; params: Record<string, number>; status: string; metrics: Metrics }[] }

export function currentRun(name?: string): RunRecord {
  const s = sim.cur;
  if (!s || !sim.cfg || s.t < 0.1) throw new Error('还没有可保存的运行数据');
  const cfg = clone(sim.cfg);
  return {
    name: name ?? `${cfg.track.name} ${cfg.cars.map((c) => c.name).join('、')}`, config: cfg, events: sim.events, rank: s.rank, fields: REC_FIELDS,
    cars: s.cars.map((c) => { const r = sim.recs.get(c.id)!; return { id: c.id, metrics: c.metrics, status: c.status, sectors: c.sectors, lapTimes: c.lapTimes, stride: r.stride, gray: r.gray, rows: r.rows.map((v) => Math.round(v * 1e5) / 1e5) }; }),
  };
}
export const saveRun = (name?: string) => api<{ id: number }>('/runs', currentRun(name));
export const listRuns = () => api<RunBrief[]>('/runs');
export const getRun = (id: number) => api<RunRecord>(`/runs/${id}`);
