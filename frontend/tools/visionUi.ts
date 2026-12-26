/**
 * 浏览器视觉寻迹检查：用三维场景实际渲染的摄像头画面跑完整圈（后端需已启动）。
 * 用法：npx tsx tools/visionUi.ts [赛道,赛道|all] [场景,场景|all] [种子,种子]
 * 环境变量：URL 网址，CHROME 浏览器路径，OUT 截图目录，JOBS 同时运行的页面数（默认 4）。
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { BUILTIN_TRACKS } from '../src/core';
const [tk = 'all', sc = 'lab', sd = '1'] = process.argv.slice(2);
const scenes = sc === 'all' ? ['lab', 'arena', 'factory', 'plain', 'outdoor', 'parking'] : sc.split(',');
const list = BUILTIN_TRACKS.filter((t) => (tk === 'all' ? !t.obstacles.length : tk.split(',').includes(t.id)));
const out = process.env.OUT;
if (out) mkdirSync(out, { recursive: true });
let bad = 0;
async function lap([id, scene, seed]: string[]) {
  // 每条赛道使用独立的浏览器，避免页面在后台被降速
  const b = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), args: process.platform === 'linux' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] : [] });
  const errs: string[] = [];
  try {
    const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
    p.on('pageerror', (e) => errs.push(e.message.slice(0, 200)));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
    await p.goto(process.env.URL ?? 'http://127.0.0.1:8765/?debug=1');
    await p.waitForFunction('window.__rt', null, { timeout: 30000 });
    await p.evaluate(`__rt.do('scene','${scene}');__rt.do('track','${id}');__rt.do('algo','vision');__rt.app.getState().setEnv({seed:${+seed}})`);
    await p.waitForTimeout(2500);
    const t0 = Date.now();
    await p.evaluate(`__rt.do('speed','4');__rt.do('play','')`);
    await p.waitForFunction(`__rt.app.getState().snap?.done || __rt.app.getState().logs.some((l) => l.level === 'error')`, null, { timeout: 900000, polling: 250 }).catch(() => errs.push('等待超时'));
    const r = await p.evaluate(`(()=>{const s=__rt.app.getState();const c=s.snap.cars[0];return {done:s.snap.done,m:c.metrics,state:c.out.state,x:c.x,y:c.y,t:s.snap.t,ev:s.events.filter((e)=>e.kind!=='checkpoint').slice(-3).map((e)=>e.msg),logs:s.logs.filter((l)=>l.level==='error').map((l)=>l.text)}})()`) as any;
    if (out) await p.screenshot({ path: `${out}/${id}-${scene}-${seed}.png` });
    errs.push(...r.logs);
    const m = r.m;
    const ok = m.finished && !m.offTrack && !m.collisions && !errs.length;
    if (!ok) bad++;
    console.log(`${ok ? '通过' : '失败'} ${id.padEnd(9)} ${scene.padEnd(7)} 种子${seed} t=${m.time.toFixed(2)}s v=${m.avgSpeed.toFixed(2)} MAE=${(m.mae * 1000).toFixed(1)}mm max=${(m.maxDev * 1000).toFixed(0)}mm 脱轨=${m.offTrack} [实际 ${((Date.now() - t0) / 1000).toFixed(0)}s]${ok ? '' : ` ${r.state} @(${r.x.toFixed(2)},${r.y.toFixed(2)}) ${r.ev.join('；')} ${errs.join('；')}`}`);
  } catch (e) { bad++; console.log('异常', id, scene, seed, String(e).slice(0, 300)); } finally { await b.close(); }
}
const q = scenes.flatMap((s) => sd.split(',').flatMap((k) => list.map((t) => [t.id, s, k])));
const total = q.length;
await Promise.all(Array.from({ length: +(process.env.JOBS ?? 4) }, async (_, i) => { await new Promise((r) => setTimeout(r, i * 1500)); while (q.length) await lap(q.shift()!); }));
console.log(`${total - bad} / ${total} 次通过`);
process.exit(bad ? 1 : 0);
