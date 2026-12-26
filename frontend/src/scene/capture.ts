/**
 * 车载摄像头：从摄像头实际安装位姿离屏渲染，读回像素后交给 OpenCV 服务。
 * 仿真线程在收到识别结果前保持等待，因此图像与物理状态严格对应。
 */
import * as THREE from 'three';
import { Rng, type VisionResult } from '../core';
import { sim } from '../sim/client';
import type { CamPose } from '../sim/protocol';
import { useApp } from '../store';
import { useVision } from '../lib/vision';

const rng = new Rng(20240601);

export function renderCamera(gl: THREE.WebGLRenderer, scene: THREE.Scene, p: CamPose): { w: number; h: number; rgba: Uint8Array } | null {
  const st = useApp.getState();
  const cfg = st.cars.find((c) => c.id === p.carId);
  if (!cfg) return null;
  const c = cfg.sensors.camera;
  const w = Math.round(c.width);
  const h = Math.round(c.height);
  const cam = new THREE.PerspectiveCamera(c.fov, w / h, 0.012, 12);
  const f = new THREE.Vector3(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
  const pos = new THREE.Vector3(p.x, c.mountHeight + 0.004, -p.y).addScaledVector(f, c.forward + 0.012);
  const pitch = (c.pitch * Math.PI) / 180 - p.pitch;
  cam.position.copy(pos);
  cam.lookAt(pos.clone().addScaledVector(f, Math.cos(pitch)).add(new THREE.Vector3(0, -Math.sin(pitch), 0)));
  const rt = target(w, h);
  // 辅助显示不应出现在摄像头画面里
  const ov = scene.getObjectByName('overlay');
  const vis = ov?.visible;
  if (ov) ov.visible = false;
  // 三维模型的位姿有一帧插值延迟，隐藏本车避免穿帮
  const own = scene.getObjectByName(`car-${p.carId}`);
  if (own) own.visible = false;
  const old = { rt: gl.getRenderTarget(), tm: gl.toneMapping, su: gl.shadowMap.autoUpdate };
  gl.setRenderTarget(rt);
  gl.toneMapping = THREE.NoToneMapping;
  // 阴影贴图沿用主画面最近一次的结果，避免每帧图像重复计算
  gl.shadowMap.autoUpdate = false;
  gl.render(scene, cam);
  const buf = new Uint8Array(w * h * 4);
  gl.readRenderTargetPixels(rt, 0, 0, w, h, buf);
  gl.setRenderTarget(old.rt);
  gl.toneMapping = old.tm;
  gl.shadowMap.autoUpdate = old.su;
  if (ov) ov.visible = vis!;
  if (own) own.visible = true;
  // WebGL 图像自下而上，翻转并施加曝光与噪声
  const out = new Uint8Array(w * h * 4);
  const ideal = st.env.ideal;
  const ex = c.exposure * (ideal ? 1 : 1 + c.exposureDrift * Math.sin(p.t * 1.7));
  const ns = ideal ? 0 : c.noise * 255;
  const table = noiseTable;
  let k = Math.floor(rng.next() * table.length);
  for (let y = 0; y < h; y++) {
    const s = (h - 1 - y) * w * 4;
    const d = y * w * 4;
    for (let x = 0; x < w * 4; x += 4) {
      const n = ns * table[k++ % table.length];
      for (let q = 0; q < 3; q++) out[d + x + q] = Math.max(0, Math.min(255, buf[s + x + q] * ex + n));
      out[d + x + 3] = 255;
    }
  }
  return { w, h, rgba: out };
}
const noiseTable = Float32Array.from({ length: 65521 }, () => rng.gauss());
let rtCache: THREE.WebGLRenderTarget | null = null;
function target(w: number, h: number) {
  if (!rtCache || rtCache.width !== w || rtCache.height !== h) {
    rtCache?.dispose();
    rtCache = new THREE.WebGLRenderTarget(w, h, { colorSpace: THREE.SRGBColorSpace, samples: 4 });
  }
  return rtCache;
}

export function installCapture(gl: THREE.WebGLRenderer, scene: THREE.Scene) {
  sim.onCamera = async (p) => {
    let r: VisionResult | null = null;
    try {
      const im = renderCamera(gl, scene, p);
      if (im) r = await useVision.getState().process(im, p);
    } catch (e) {
      sim.onConsole(p.carId, 'error', `视觉处理失败：${(e as Error).message}`);
    }
    sim.send({ type: 'vision', carId: p.carId, seq: p.seq, result: r });
  };
  previewer = (id) => {
    const q = sim.car(id);
    return q ? renderCamera(gl, scene, { carId: id, x: q.x, y: q.y, yaw: q.yaw, roll: q.roll, pitch: q.pitch, seq: 0, t: sim.cur?.t ?? 0 }) : null;
  };
  return () => { sim.onCamera = null; previewer = null; };
}
export let previewer: ((id: string) => ReturnType<typeof renderCamera>) | null = null;
