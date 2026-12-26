/** 浏览器截图检查：tsx tools/shot.ts 输出目录 步骤... ；步骤形如 scene=lab view=chase track=oval play wait=3 shot=名称 ws=track quality=low eval=JS */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const [dir, ...steps] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), args: process.platform === 'linux' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] : [] });
const p = await b.newPage({ viewport: { width: +(process.env.W ?? 1600), height: +(process.env.H ?? 900) } });
p.on('console', (m) => { if (m.type() === 'error' || process.env.VERBOSE) console.log(`[${m.type()}]`, m.text().slice(0, 400)); });
p.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 600)));
await p.goto(process.env.URL ?? 'http://127.0.0.1:8765/?debug=1');
await p.waitForFunction('window.__rt', null, { timeout: 30000 });
await p.waitForTimeout(1500);
for (const s of steps) {
  const i = s.indexOf('=');
  const [k, v] = i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)];
  if (k === 'wait') await p.waitForTimeout(+v * 1000);
  else if (k === 'shot') { await p.screenshot({ path: `${dir}/${v}.png`, timeout: 60000 }); console.log('截图', v); }
  else if (k === 'eval') console.log(JSON.stringify(await p.evaluate(v))?.slice(0, 1500));
  else if (k === 'until') await p.waitForFunction(v, null, { timeout: 110000, polling: 200 });
  else if (k === 'click') await p.locator(v).first().click({ timeout: 15000 });
  else if (k === 'fill') { const [q, t] = v.split('=>'); await p.locator(q).first().fill(t); }
  else await p.evaluate(`window.__rt.do(${JSON.stringify(k)}, ${JSON.stringify(v)})`);
}
await b.close();
