/** OpenCV 视觉服务客户端 */
import { create } from 'zustand';
import type { VisionResult } from '../core';
import type { CamPose } from '../sim/protocol';

export interface VisionParams {
  blur: number;
  method: 'fixed' | 'otsu' | 'adaptive';
  threshold: number;
  adaptBlock: number;
  adaptC: number;
  invertLine: boolean;
  canny1: number;
  canny2: number;
  lookahead: number;
  minArea: number;
  forkSide: 'left' | 'right' | 'straight';
  /** 赛规含停车时识别停止带 */
  stopBar: boolean;
}
export const DEFAULT_VISION: VisionParams = { blur: 5, method: 'otsu', threshold: 110, adaptBlock: 41, adaptC: 9, invertLine: false, canny1: 60, canny2: 150, lookahead: 0.06, minArea: 60, forkSide: 'straight', stopBar: false };
export const STAGES: [string, string][] = [['raw', '原始画面'], ['gray', '灰度与高斯滤波'], ['binary', '二值化'], ['edges', '边缘检测'], ['bird', '透视变换'], ['result', '识别结果']];

interface VS {
  params: VisionParams;
  stages: Record<string, string>;
  last: (VisionResult & { threshold?: number; radius?: number }) | null;
  status: 'idle' | 'ok' | 'down';
  set: (p: Partial<VisionParams>) => void;
  process: (im: { w: number; h: number; rgba: Uint8Array }, p: CamPose) => Promise<VisionResult | null>;
}
let ws: WebSocket | null = null;
let opening: Promise<WebSocket> | null = null;
const waits = new Map<number, (r: Reply) => void>();
type Reply = VisionResult & { stages?: Record<string, string>; threshold?: number; radius?: number; id: number; err?: string };
let nextId = 1;
let lastDebug = 0;

function connect(): Promise<WebSocket> {
  if (ws && ws.readyState === 1) return Promise.resolve(ws);
  if (opening) return opening;
  opening = new Promise((res, rej) => {
    const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/vision`);
    s.binaryType = 'arraybuffer';
    s.onopen = () => { ws = s; opening = null; res(s); };
    s.onmessage = (e) => { const r = JSON.parse(e.data as string) as Reply; waits.get(r.id)?.(r); waits.delete(r.id); };
    const down = () => {
      opening = null;
      ws = null;
      useVision.setState({ status: 'down' });
      waits.forEach((f, id) => f({ id, err: '连接断开' } as Reply));
      waits.clear();
      rej(new Error('视觉服务未连接，请确认后端已启动'));
    };
    s.onerror = down;
    s.onclose = down;
  });
  return opening;
}

export const useVision = create<VS>((set, get) => ({
  params: DEFAULT_VISION,
  stages: {},
  last: null,
  status: 'idle',
  set: (p) => set((s) => ({ params: { ...s.params, ...p } })),
  process: async (im, pose) => {
    const { useApp } = await import('../store');
    const st = useApp.getState();
    const cam = st.cars.find((c) => c.id === pose.carId)!.sensors.camera;
    const s = await connect();
    const id = nextId++;
    const now = performance.now();
    const debug = now - lastDebug > 90;
    if (debug) lastDebug = now;
    const head = new TextEncoder().encode(JSON.stringify({ id, w: im.w, h: im.h, debug, params: get().params, line_width: st.track.lineWidth, cam: { fov: cam.fov, height: cam.mountHeight, pitch: cam.pitch, forward: cam.forward }, car: pose.carId, reset: pose.seq === 1 }));
    const buf = new Uint8Array(4 + head.length + im.rgba.length);
    new DataView(buf.buffer).setUint32(0, head.length, true);
    buf.set(head, 4);
    buf.set(im.rgba, 4 + head.length);
    const r = await new Promise<Reply>((res) => { waits.set(id, res); s.send(buf); });
    if (r.err) throw new Error(r.err);
    r.seq = pose.seq;
    set((q) => ({ status: 'ok', last: r, stages: r.stages ?? q.stages }));
    return r;
  },
}));
