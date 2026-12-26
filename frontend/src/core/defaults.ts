import { defaultParams } from './algorithms';
import { DEFAULT_SENSORS, type SensorSuite } from './sensors';
import type { Track } from './track';
import { VEHICLE_PRESETS, type VehicleType } from './vehicle';
import { DEFAULT_RACE, type CarConfig, type SimConfig } from './world';

export const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

/** 按车型给出合理的传感器安装位置 */
export function sensorsFor(type: VehicleType, count = 8): SensorSuite {
  const s = clone(DEFAULT_SENSORS);
  const v = VEHICLE_PRESETS[type];
  s.gray.count = count;
  s.gray.forward = Math.round((v.length / 2 + (type === 'agv' ? -0.02 : 0.012)) * 1000) / 1000;
  if (type === 'agv') s.gray.pitch = 0.016;
  if (count > 8) s.gray.pitch = 0.0065;
  if (count === 5) s.gray.pitch = 0.016;
  s.sonar.mounts[0].x = v.length / 2;
  s.sonar.mounts[1].y = v.width / 2;
  s.sonar.mounts[2].y = -v.width / 2;
  s.encoder.cpr = 104 * v.gearRatio;
  s.camera.forward = v.length / 2 - 0.03;
  s.camera.mountHeight = type === 'agv' ? 0.22 : 0.15;
  return s;
}
/** 自行规划速度的算法，不受赛道建议速度限制 */
export const selfPaced = (algo: string) => ['bang', 'pursuit', 'stanley', 'lqr'].includes(algo);
/** 某算法在某赛道上的默认参数：基础速度取算法默认值与赛道建议速度中较小的一个 */
export function trackParams(algo: string, track?: Track): Record<string, number> {
  const p = defaultParams(algo);
  if (track && p.speed !== undefined && !selfPaced(algo)) p.speed = Math.min(p.speed, track.suggestSpeed);
  return p;
}
export function makeCar(id: string, name: string, type: VehicleType, algo: string, track?: Track, params: Record<string, number> = {}): CarConfig {
  const p = { ...trackParams(algo, track), ...params };
  const sensors = sensorsFor(type);
  if (algo === 'vision') sensors.camera.enabled = true;
  return { id, name, vehicle: clone(VEHICLE_PRESETS[type]), sensors, algo, params: p, speedLoop: 'closed' };
}
export function makeSim(track: Track, cars: CarConfig[], over: Partial<SimConfig['race']> = {}, seed = 1, ideal = false, groundMu = 0.9): SimConfig {
  return { track, env: { groundMu, ideal, seed }, cars, race: { ...DEFAULT_RACE, laps: track.laps, ...over } };
}
