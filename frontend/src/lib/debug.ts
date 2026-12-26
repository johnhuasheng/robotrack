/** 自动化检查接口：仅在网址带 ?debug=1 时启用 */
import { builtinTrack, makeCar, trackParams, type VehicleType } from '../core';
import { sim } from '../sim/client';
import { useApp } from '../store';

export function installDebug() {
  if (!new URLSearchParams(location.search).has('debug')) return;
  (window as unknown as Record<string, unknown>).__rt = {
    three: {} as Record<string, unknown>,
    app: useApp, sim,
    do(k: string, v: string) {
      const s = useApp.getState();
      switch (k) {
        case 'play': return s.play();
        case 'pause': return s.pause();
        case 'speed': return s.setSpeed(+v);
        case 'view': return s.set({ view: v as never });
        case 'scene': return s.set({ scene: v as never });
        case 'ws': return s.set({ ws: v as never });
        case 'zen': return s.set({ zen: true });
        case 'quality': return s.setGfx({ quality: v as never });
        case 'gfx': return s.setGfx(JSON.parse(v));
        case 'track': return s.setTrack(builtinTrack(v)!);
        case 'car': return s.setCars([makeCar('c1', '一号车', v as VehicleType, 'pid', s.track)]);
        case 'algo': return s.patchCar(s.sel, (c) => { c.algo = v; c.params = trackParams(v, s.track); if (v === 'vision') c.sensors.camera.enabled = true; });
        default: throw new Error(`未知步骤 ${k}`);
      }
    },
  };
}
