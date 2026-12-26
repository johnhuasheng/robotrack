import type { SimConfig, SimEvent, Metrics, CarStatus, Params, SensorSuite, VisionResult, ControlOutput, EnvConfig, Vec2 } from '../core';

export interface CarSnap {
  id: string;
  x: number; y: number; yaw: number; roll: number; pitch: number;
  steer: number;
  wheels: number[];
  v: number; w: number;
  gray: number[]; digital: number[];
  sonar: number[];
  imu: { ax: number; ay: number; az: number; gz: number; yaw: number; roll: number; pitch: number };
  enc: { counts: number[]; speeds: number[] };
  out: ControlOutput;
  dev: number; batt: number; current: number; slip: number;
  status: CarStatus;
  prog: number; lap: number; cp: number; penalty: number;
  metrics: Metrics;
  sectors: number[]; lapTimes: number[];
  rows: number[];
  vars?: Record<string, unknown>;
}
export interface Snapshot {
  gen: number;
  t: number;
  clock: number;
  cars: CarSnap[];
  events: SimEvent[];
  obstacles: Vec2[];
  rank: string[];
  done: boolean;
  /** 实际达到的倍速 */
  rate: number;
}
export interface CamPose { x: number; y: number; yaw: number; roll: number; pitch: number; carId: string; seq: number; t: number }

export type ToWorker =
  | { type: 'load'; cfg: SimConfig; gen: number; wsBase: string }
  | { type: 'play' } | { type: 'pause' }
  | { type: 'stepFrame' }
  | { type: 'speed'; speed: number }
  | { type: 'params'; carId: string; params: Params }
  | { type: 'sensors'; carId: string; sensors: SensorSuite }
  | { type: 'code'; carId: string; code: string }
  | { type: 'env'; env: Partial<EnvConfig> }
  | { type: 'vision'; seq: number; carId: string; result: VisionResult | null };

export type FromWorker =
  | { type: 'snap'; snap: Snapshot }
  | { type: 'camera'; pose: CamPose; snap: Snapshot }
  | { type: 'console'; carId: string; level: 'log' | 'error' | 'info'; text: string }
  | { type: 'state'; playing: boolean }
  | { type: 'ready'; length: number; minRadius: number };
