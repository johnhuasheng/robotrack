/** 程序化 PBR 材质与贴图，全部本地生成，离线可用。 */
import * as THREE from 'three';
import { Rng } from '../core';

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, n: number, r: Rng) => void, rep = 1, srgb = true) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  draw(g, size, new Rng(size + draw.length * 7 + 5));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rep, rep);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** 可平铺的多尺度噪声 */
function noise(g: CanvasRenderingContext2D, n: number, r: Rng, base: [number, number, number], amp: number, octaves = 5, first = 8) {
  const H = new Float32Array(n * n);
  let a = 1, sum = 0;
  for (let o = 0; o < octaves; o++) {
    const m = first << o;
    if (m > n) break;
    const v = Float32Array.from({ length: m * m }, () => r.next() - 0.5);
    for (let y = 0; y < n; y++) {
      const fy = (y / n) * m, y0 = fy | 0, ty = fy - y0, sy = ty * ty * (3 - 2 * ty), y1 = (y0 + 1) % m;
      for (let x = 0; x < n; x++) {
        const fx = (x / n) * m, x0 = fx | 0, tx = fx - x0, sx = tx * tx * (3 - 2 * tx), x1 = (x0 + 1) % m;
        const p = v[y0 * m + x0] * (1 - sx) + v[y0 * m + x1] * sx, q = v[y1 * m + x0] * (1 - sx) + v[y1 * m + x1] * sx;
        H[y * n + x] += (p * (1 - sy) + q * sy) * a;
      }
    }
    sum += a * 0.5;
    a *= 0.6;
  }
  const im = g.createImageData(n, n);
  for (let i = 0; i < n * n; i++) {
    const h = (H[i] / sum) * amp;
    for (let k = 0; k < 3; k++) im.data[i * 4 + k] = Math.max(0, Math.min(255, base[k] + h));
    im.data[i * 4 + 3] = 255;
  }
  g.putImageData(im, 0, 0);
}
const cache = new Map<string, unknown>();
const memo = <T,>(k: string, f: () => T): T => { if (!cache.has(k)) cache.set(k, f()); return cache.get(k) as T; };

export const M = (color: string, rough = 0.6, metal = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
  memo(`m${color}|${rough}|${metal}|${JSON.stringify(extra)}`, () => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra }));
export const glow = (color: string, k = 1.6) => memo(`g${color}${k}`, () => new THREE.MeshStandardMaterial({ color: '#111', emissive: color, emissiveIntensity: k, roughness: 0.4 }));
export const glass = () => memo('glass', () => new THREE.MeshStandardMaterial({ color: '#9fb4bd', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false }));

type Surf = 'epoxy' | 'epoxyGreen' | 'concrete' | 'asphalt' | 'wood' | 'wall' | 'court' | 'grass' | 'plain';
export function surface(kind: Surf, rep: number): THREE.MeshStandardMaterial {
  return memo(`s${kind}${rep}`, () => {
    const base: Record<Surf, [[number, number, number], number, number, number]> = {
      epoxy: [[128, 134, 138], 16, 0.32, 0.12], epoxyGreen: [[74, 104, 88], 14, 0.34, 0.1], concrete: [[142, 140, 134], 46, 0.82, 0.3],
      asphalt: [[66, 67, 69], 50, 0.94, 0.5], wood: [[168, 128, 84], 26, 0.42, 0.15], wall: [[206, 205, 199], 9, 0.92, 0.1],
      court: [[176, 134, 88], 18, 0.3, 0.08], grass: [[70, 96, 44], 70, 1, 0.6], plain: [[104, 109, 114], 7, 0.62, 0.05],
    };
    const [col, amp, rough, bump] = base[kind];
    const map = canvasTex(1024, (g, n, r) => {
      noise(g, n, r, col, amp, 7, kind === 'grass' ? 32 : 4);
      if (kind === 'wood' || kind === 'court') {
        const rows = 8, h = n / rows;
        for (let i = 0; i < rows; i++) {
          const o = r.next() * n;
          for (const x of [o, (o + n / 2) % n]) { g.fillStyle = `rgba(${r.next() < 0.5 ? '40,20,5' : '255,220,170'},${0.05 + r.next() * 0.1})`; g.fillRect(x, i * h, n / 2, h); g.fillRect(x - n, i * h, n / 2, h); }
          g.fillStyle = 'rgba(30,16,6,.55)';
          g.fillRect(0, i * h, n, 1.5);
          g.fillRect(o, i * h, 1.5, h);
          g.fillRect((o + n / 2) % n, i * h, 1.5, h);
          for (let k = 0; k < 26; k++) { g.strokeStyle = `rgba(70,38,14,${r.next() * 0.13})`; const y = i * h + r.next() * h; g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(n / 3, y + r.range(-3, 3), (2 * n) / 3, y + r.range(-3, 3), n, y); g.stroke(); }
        }
      }
      if (kind === 'asphalt' || kind === 'concrete') for (let i = 0; i < 5000; i++) { const v = r.next(); g.fillStyle = `rgba(${v > 0.5 ? '220,215,205' : '15,15,15'},${r.next() * 0.22})`; g.fillRect(r.next() * n, r.next() * n, 1.6, 1.6); }
      if (kind === 'epoxy') for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${r.next() > 0.5 ? '230,232,235' : '40,44,48'},${r.next() * 0.25})`; g.fillRect(r.next() * n, r.next() * n, 2, 2); }
      if (kind === 'grass') for (let i = 0; i < 16000; i++) { const x = r.next() * n, y = r.next() * n; g.strokeStyle = `rgba(${50 + r.next() * 70},${85 + r.next() * 70},${25 + r.next() * 30},.55)`; g.beginPath(); g.moveTo(x, y); g.lineTo(x + r.range(-4, 4), y - r.range(3, 9)); g.stroke(); }
    }, rep);
    const rmap = canvasTex(512, (g, n, r) => noise(g, n, r, [255 * rough, 255 * rough, 255 * rough], 60, 6, 4), rep, false);
    return new THREE.MeshStandardMaterial({ map, roughnessMap: rmap, roughness: 1, metalness: 0, bumpMap: map, bumpScale: bump });
  });
}

/** 文字/图形面板贴图 */
export function panelTex(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
  return memo(`p${key}`, () => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d')!, w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  });
}
export const FONT = '"Microsoft YaHei UI","PingFang SC","WenQuanYi Zen Hei",sans-serif';
