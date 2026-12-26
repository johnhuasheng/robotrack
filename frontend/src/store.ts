import { create } from 'zustand';
import { builtinTrack, clone, DEFAULT_RACE, makeCar, selfPaced, trackParams, type CarConfig, type EnvConfig, type RaceConfig, type SimEvent, type Track, type CarSnapLike } from './storeTypes';
import { sim, type Rec } from './sim/client';
import type { Snapshot } from './sim/protocol';

export type Workspace = 'sim' | 'track' | 'code' | 'tune' | 'race' | 'report';
export type ViewMode = 'free' | 'top' | 'chase' | 'fpv' | 'wheel' | 'cine' | 'split';
export type SceneId = 'lab' | 'arena' | 'factory' | 'plain' | 'outdoor' | 'parking';
export interface GfxConfig { light: number; warmth: number; shadows: boolean; ao: boolean; detail: number; quality: 'low' | 'medium' | 'high'; showSensors: boolean; showTrail: boolean; showCenter: boolean; showPlan: boolean; showStats: boolean }
export interface GhostCar { id: string; name: string; rec: Rec; cfg: CarConfig; time: number }
export interface LogLine { t: number; level: 'log' | 'error' | 'info'; text: string; car: string }

interface App {
  ws: Workspace;
  zen: boolean;
  panels: { left: boolean; right: boolean; bottom: boolean };
  scene: SceneId;
  gfx: GfxConfig;
  view: ViewMode;
  track: Track;
  env: EnvConfig;
  cars: CarConfig[];
  race: RaceConfig;
  sel: string;
  playing: boolean;
  speed: number;
  snap: Snapshot | null;
  info: { length: number; minRadius: number };
  logs: LogLine[];
  events: SimEvent[];
  ghost: GhostCar | null;
  replaying: boolean;
  backend: boolean;
  finishedGen: number;
  toast: { text: string; kind: 'ok' | 'bad' } | null;
  set: (p: Partial<App>) => void;
  setGfx: (p: Partial<GfxConfig>) => void;
  setTrack: (t: Track, keepCars?: boolean) => void;
  setCars: (c: CarConfig[], sel?: string) => void;
  patchCar: (id: string, f: (c: CarConfig) => void, live?: 'params' | 'sensors') => void;
  setEnv: (e: Partial<EnvConfig>) => void;
  setRace: (r: Partial<RaceConfig>) => void;
  reload: () => void;
  play: () => void;
  pause: () => void;
  setSpeed: (s: number) => void;
  notify: (text: string, kind?: 'ok' | 'bad') => void;
}
export type { CarSnapLike };

const track0 = builtinTrack('rounded')!;
let reloadTimer = 0;
let pendingPlay = false;

export const useApp = create<App>((set, get) => ({
  ws: 'sim',
  zen: false,
  panels: { left: innerWidth >= 1200, right: true, bottom: true },
  scene: 'lab',
  gfx: { light: 1, warmth: 0.5, shadows: true, ao: true, detail: 2, quality: 'high', showSensors: true, showTrail: true, showCenter: false, showPlan: true, showStats: false },
  view: 'chase',
  track: track0,
  env: { groundMu: 0.9, ideal: false, seed: 1 },
  cars: [makeCar('c1', '一号车', 'diff2', 'pid', track0)],
  race: { ...DEFAULT_RACE },
  sel: 'c1',
  playing: false,
  speed: 1,
  snap: null,
  info: { length: 0, minRadius: 0 },
  logs: [],
  events: [],
  ghost: null,
  replaying: false,
  backend: false,
  finishedGen: -1,
  toast: null,
  set: (p) => set(p),
  setGfx: (p) => set((s) => ({ gfx: { ...s.gfx, ...p } })),
  setTrack: (track) => {
    set((s) => ({
      track,
      race: { ...s.race, laps: Math.max(1, s.race.laps) },
      cars: s.cars.map((c) => (c.params.speed === undefined || selfPaced(c.algo) ? c : { ...c, params: { ...c.params, speed: trackParams(c.algo, track).speed } })),
    }));
    get().reload();
  },
  setCars: (cars, sel) => {
    set((s) => ({ cars, sel: sel ?? (cars.some((c) => c.id === s.sel) ? s.sel : (cars[0]?.id ?? '')) }));
    get().reload();
  },
  patchCar: (id, f, live) => {
    const cars = get().cars.map((c) => { if (c.id !== id) return c; const n = clone(c); f(n); return n; });
    set({ cars });
    const c = cars.find((q) => q.id === id)!;
    if (live === 'params') sim.send({ type: 'params', carId: id, params: c.params });
    else if (live === 'sensors') sim.send({ type: 'sensors', carId: id, sensors: c.sensors });
    else get().reload();
  },
  setEnv: (e) => {
    set((s) => ({ env: { ...s.env, ...e } }));
    if (Object.keys(e).length === 1 && e.groundMu !== undefined) sim.send({ type: 'env', env: e });
    else get().reload();
  },
  setRace: (r) => { set((s) => ({ race: { ...s.race, ...r } })); get().reload(); },
  reload: () => {
    // 合并同一帧内的多次修改
    clearTimeout(reloadTimer);
    set({ playing: false, replaying: false });
    reloadTimer = window.setTimeout(() => {
      reloadTimer = 0;
      const s = get();
      set({ snap: null, events: [], logs: [] });
      sim.load(clone({ track: s.track, env: s.env, cars: s.cars, race: s.race }));
      sim.send({ type: 'speed', speed: s.speed });
      if (pendingPlay) { pendingPlay = false; sim.send({ type: 'play' }); }
    }, 30);
  },
  play: () => {
    if (get().replaying) { sim.replay = null; set({ replaying: false }); }
    if (get().snap?.done) get().reload();
    // 重新载入尚未完成时，等载入后再开始
    if (reloadTimer) pendingPlay = true;
    else sim.send({ type: 'play' });
  },
  pause: () => { pendingPlay = false; sim.send({ type: 'pause' }); },
  setSpeed: (speed) => { set({ speed }); sim.send({ type: 'speed', speed }); },
  notify: (text, kind = 'ok') => {
    const t = { text, kind };
    set({ toast: t });
    setTimeout(() => { if (get().toast === t) set({ toast: null }); }, 3200);
  },
}));

let lastUi = 0;
sim.subscribe((s) => {
  const now = performance.now();
  const st = useApp.getState();
  if (s.events.length) useApp.setState({ events: [...st.events, ...s.events].slice(-400) });
  if (now - lastUi > 66 || s.done || !st.snap || !st.playing) {
    lastUi = now;
    useApp.setState({ snap: s });
  }
  if (s.done && st.finishedGen !== s.gen) useApp.setState({ finishedGen: s.gen });
});
sim.onState = (playing) => useApp.setState({ playing });
sim.onReady = (length, minRadius) => useApp.setState({ info: { length, minRadius } });
sim.onConsole = (car, level, text) => useApp.setState((s) => ({ logs: [...s.logs, { t: s.snap?.clock ?? 0, level, text, car }].slice(-500) }));
export const selCar = (s: App) => s.cars.find((c) => c.id === s.sel) ?? s.cars[0];
