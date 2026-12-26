/** 竞赛流程：赛制预设、成绩入库、幽灵车、多赛道积分赛、历史实验回放 */
import { create } from 'zustand';
import { builtinTrack, clone, DEFAULT_RACE, makeCar, trackParams, type CarConfig, type RaceConfig, type RaceMode, type VehicleType } from '../core';
import { sim, type Rec } from '../sim/client';
import { useApp } from '../store';
import { api } from './api';
import { getRun, saveRun, type RunRecord } from './runs';

export const MODES: { id: Exclude<RaceMode, 'free'>; name: string; desc: string; race: Partial<RaceConfig> }[] = [
  { id: 'time', name: '单车计时赛', desc: '一辆车独立计时，成绩进入排行榜。', race: { collide: false, onLost: 'rescue' } },
  { id: 'multi', name: '多车同场竞速', desc: '最多 8 辆车依次排位发车，车与车之间会碰撞。', race: { collide: true, onLost: 'rescue', laps: 2 } },
  { id: 'algo', name: '算法对比赛', desc: '相同车辆、不同算法，同时同地出发，互不碰撞。', race: { collide: false, onLost: 'stop' } },
  { id: 'obstacle', name: '障碍挑战赛', desc: '赛道上有固定和移动障碍，碰撞罚时。', race: { collide: false, onLost: 'rescue', hitPenalty: 2 } },
  { id: 'parking', name: '限时自动停车', desc: '沿线行驶并停入车位，60 秒内完成。', race: { collide: false, onLost: 'stop', timeLimit: 60, laps: 1 } },
  { id: 'ghost', name: '无碰撞幽灵车', desc: '与本赛道历史最佳成绩的真实记录同场对比。', race: { collide: false, onLost: 'rescue' } },
  { id: 'series', name: '多赛道积分赛', desc: '依次在多条赛道比赛，按名次累计积分。', race: { collide: false, onLost: 'rescue' } },
];
export const POINTS = [10, 8, 6, 5, 4, 3, 2, 1];
export const COLORS = ['#e8751a', '#2f7fe0', '#c8342b', '#3b8f5a', '#e0b01f', '#8b5bb5', '#dfe3e6', '#23a5a5'];
const NAMES = ['一号车', '二号车', '三号车', '四号车', '五号车', '六号车', '七号车', '八号车'];
export interface Score { id: number; track_id: string; track: string; car: string; algo: string; mode: string; laps: number; time: number; penalty: number; total: number; run_id: number | null; car_id: string; created: string }
interface SeriesState { tracks: string[]; round: number; active: boolean; points: Record<string, number>; rounds: { track: string; rank: string[] }[] }
interface R { series: SeriesState; board: Score[]; lastRun: number | null; saving: boolean; autosave: boolean }
export const useRace = create<R>(() => ({ series: { tracks: ['rounded', 'sbend', 'fast'], round: 0, active: false, points: {}, rounds: [] }, board: [], lastRun: null, saving: false, autosave: true }));

export const newCar = (i: number, algo: string, type: VehicleType = 'diff2', name?: string): CarConfig => {
  const c = makeCar(`c${Date.now().toString(36)}${i}`, name ?? NAMES[i], type, algo, useApp.getState().track);
  c.vehicle.color = COLORS[i % 8];
  return c;
};
export function loadBoard() { const s = useApp.getState(); return api<Score[]>(`/scores?track=${encodeURIComponent(s.track.id)}&laps=${s.race.laps}`).then((board) => useRace.setState({ board })).catch(() => {}); }

export function chooseMode(id: RaceMode) {
  const s = useApp.getState();
  const m = MODES.find((q) => q.id === id)!;
  s.set({ ghost: null, view: s.view === 'split' ? 'chase' : s.view });
  const race = { ...DEFAULT_RACE, countdown: 3, laps: s.race.laps, ...m.race, mode: id } as RaceConfig;
  let cars = s.cars;
  let track = s.track;
  if (id === 'time' || id === 'ghost') cars = [s.cars.find((c) => c.id === s.sel) ?? s.cars[0]];
  if (id === 'algo') {
    const base = clone(s.cars.find((c) => c.id === s.sel) ?? s.cars[0]);
    cars = (['bang', 'weighted', 'pd', 'pid', 'cascade', 'pursuit'] as const).map((a, i) => { const c = clone(base); return { ...c, id: `a${i}`, name: ['逻辑判断', '加权平均', 'PD', 'PID', '串级 PID', 'Pure Pursuit'][i], algo: a, params: trackParams(a, track), vehicle: { ...c.vehicle, color: COLORS[i] } }; });
  }
  if (id === 'multi' && cars.length < 2) cars = [cars[0], ...['pd', 'cascade', 'weighted'].map((a, i) => newCar(i + 1, a))];
  if (id === 'obstacle') { if (!track.obstacles.length) track = builtinTrack('avoid')!; if (!cars.some((c) => ['avoid', 'astar', 'dijkstra'].includes(c.algo))) cars = [newCar(0, 'avoid', 'diff2', '超声波避障'), newCar(1, 'astar', 'diff2', 'A* 规划'), newCar(2, 'dijkstra', 'diff2', 'Dijkstra 规划')]; }
  if (id === 'parking') { if (!track.parking.length) track = builtinTrack('parking')!; race.laps = 1; }
  if (id !== 'obstacle' && id !== 'parking' && (track.obstacles.length || track.parking.length)) track = builtinTrack('rounded')!;
  if (id === 'series') { const q = useRace.getState().series; if (cars.length < 2) cars = [cars[0], newCar(1, 'pd'), newCar(2, 'cascade')]; useRace.setState({ series: { ...q, round: 0, active: false, points: {}, rounds: [] } }); track = builtinTrack(q.tracks[0]) ?? track; }
  s.set({ race, cars, track, sel: cars.some((c) => c.id === s.sel) ? s.sel : cars[0].id });
  s.reload();
  void loadBoard().then(() => { if (id === 'ghost') void bestGhost(); });
}

const toRec = (r: { rows: number[]; stride: number; gray: number }): Rec => ({ rows: r.rows, stride: r.stride, gray: r.gray });
/** 把一条历史记录设为幽灵车 */
export async function setGhost(runId: number, carId: string) {
  const r = await getRun(runId);
  const c = r.cars.find((q) => q.id === carId) ?? r.cars[0];
  const cfg = r.config.cars.find((q) => q.id === c.id)!;
  useApp.getState().set({ ghost: { id: `ghost-${runId}`, name: cfg.name, rec: toRec(c), cfg, time: c.metrics.time } });
}
export async function bestGhost() {
  const b = useRace.getState().board.find((q) => q.run_id);
  if (b) await setGhost(b.run_id!, b.car_id).catch(() => {});
  else useApp.getState().notify('本赛道还没有历史成绩，先完成一次计时赛');
}
/** 载入历史实验并进入回放 */
export async function openReplay(runId: number) {
  const r: RunRecord = await getRun(runId);
  const s = useApp.getState();
  s.set({ track: r.config.track, cars: r.config.cars, env: r.config.env, race: { ...r.config.race }, sel: r.rank[0] ?? r.config.cars[0].id, ghost: null, ws: 'sim', playing: false });
  s.reload();
  await new Promise((f) => setTimeout(f, 250));
  sim.recs = new Map(r.cars.map((c) => [c.id, toRec(c)]));
  const end = Math.max(...r.cars.map((c) => c.rows[c.rows.length - c.stride] ?? 0));
  sim.replay = { t: 0, playing: true, speed: 1, recs: sim.recs, end };
  useApp.setState({ replaying: true, events: r.events });
}
export function startSeries() {
  const q = useRace.getState().series;
  if (!q.tracks.length) return;
  useRace.setState({ series: { ...q, round: 0, active: true, points: {}, rounds: [] } });
  go(0);
}
function go(i: number) {
  const t = builtinTrack(useRace.getState().series.tracks[i]);
  if (!t) return;
  useApp.getState().setTrack(t);
  setTimeout(() => useApp.getState().play(), 400);
}

/** 比赛结束后保存实验记录，成绩由后端从记录中提取 */
let handled = -1;
useApp.subscribe((s) => {
  if (s.finishedGen === handled || s.finishedGen < 0 || !s.snap?.done || s.replaying) return;
  handled = s.finishedGen;
  if (s.race.mode === 'free') return;
  const rank = s.snap.rank;
  if (s.race.mode === 'series') {
    const q = useRace.getState().series;
    if (q.active) {
      const points = { ...q.points };
      rank.forEach((id, i) => { const ok = s.snap!.cars.find((c) => c.id === id)!.status === 'finished'; points[id] = (points[id] ?? 0) + (ok ? POINTS[i] ?? 0 : 0); });
      const round = q.round + 1;
      const active = round < q.tracks.length;
      useRace.setState({ series: { ...q, points, round, active, rounds: [...q.rounds, { track: s.track.name, rank }] } });
      if (active) setTimeout(() => { if (useApp.getState().race.mode === 'series' && useRace.getState().series.active) go(round); }, 3500);
    }
  }
  if (!s.backend || !useRace.getState().autosave) return;
  useRace.setState({ saving: true });
  saveRun(`${MODES.find((m) => m.id === s.race.mode)?.name} ${s.track.name}`)
    .then((r) => { useRace.setState({ lastRun: r.id }); return api('/scores', { run_id: r.id }); })
    .then(loadBoard)
    .catch((e: Error) => s.notify(`成绩保存失败：${e.message}`, 'bad'))
    .finally(() => useRace.setState({ saving: false }));
});
