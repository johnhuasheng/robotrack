/** 浏览器交互检查：npx tsx tools/uiCheck.ts [code|editor|run|report]  （后端需已启动） */
import { chromium, type Page } from 'playwright-core';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const b = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), args: process.platform === 'linux' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] : [] });
const out = process.env.OUT ?? join(tmpdir(), 'robotrack-shots');
mkdirSync(out, { recursive: true });
let bad = 0;
const check = (n: string, ok: unknown, x: unknown = '') => { if (!ok) bad++; console.log(ok ? '通过' : '失败', n, x); };
async function page() {
  const p = await b.newPage({ viewport: { width: 1280, height: 760 }, acceptDownloads: true });
  p.on('pageerror', (e) => { bad++; console.log('[pageerror]', e.message.slice(0, 300)); });
  p.on('console', (m) => { if (m.type() === 'error') console.log('[error]', m.text().slice(0, 300)); });
  await p.goto(process.env.URL ?? 'http://127.0.0.1:8765/?debug=1');
  await p.waitForFunction('window.__rt', null, { timeout: 30000 });
  await p.evaluate(`__rt.do('quality','low');__rt.do('gfx','{"shadows":false,"ao":false}');__rt.do('scene','plain')`);
  return p;
}
const ev = (p: Page, s: string) => p.evaluate(s) as Promise<any>;
const tests: Record<string, () => Promise<void>> = {
  async code() {
    const p = await page();
    await ev(p, `__rt.do('ws','code')`);
    await p.locator('[data-testid=monaco] .view-lines').waitFor({ timeout: 30000 });
    const set = (s: string) => p.evaluate((q) => { const e = (window as any).monaco?.editor.getEditors?.()[0]; if (e) { e.setValue(q); return true; } return false; }, s);
    const src = (v: number) => `# 名称：测试\n# 数据来源：gray\nV = ${v}\ndef control(sensor, dt): watch("设定", V); return V + 0.5 * sensor.line_error, V - 0.5 * sensor.line_error`;
    if (!(await set(src(0.2)))) { await p.locator('[data-testid=monaco] .view-lines').click(); await p.keyboard.press('Control+A'); await p.keyboard.insertText(src(0.2)); }
    await p.waitForTimeout(1200);
    await p.getByTestId('run-code').click();
    await p.waitForFunction(`__rt.app.getState().snap?.t > 1`, null, { timeout: 60000 });
    const a = await ev(p, `(()=>{const s=__rt.app.getState().snap;return [s.t,s.cars[0].vars]})()`);
    check('Python 代码运行与变量监视', a[1]?.['设定'] === 0.2, JSON.stringify(a));
    if (!(await set(src(0.35)))) { await p.locator('[data-testid=monaco] .view-lines').click(); await p.keyboard.press('Control+A'); await p.keyboard.insertText(src(0.35)); }
    await p.waitForFunction(`__rt.app.getState().snap?.cars[0].vars?.['设定'] === 0.35`, null, { timeout: 30000 }).catch(() => {});
    const c = await ev(p, `(()=>{const s=__rt.app.getState().snap;return [s.t,s.cars[0].vars]})()`);
    check('热重载保持小车位置与时间', c[1]?.['设定'] === 0.35 && c[0] > a[0], JSON.stringify(c));
    await p.getByRole('button', { name: '停止' }).first().click();
    await p.getByRole('tab', { name: '我的代码' }).or(p.getByText('我的代码', { exact: true })).first().click();
    await p.getByLabel('算法名称').fill('界面测试算法');
    await p.getByRole('button', { name: '保存新版本' }).click();
    await p.getByText('版本 ').first().waitFor({ timeout: 8000 }).catch(() => {});
    check('版本保存', (await p.getByText('界面测试算法').count()) > 0);
    await p.getByText('导出', { exact: true }).first().click();
    const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'PID 寻迹', exact: true }).click()]);
    await d.saveAs(`${out}/stm32_pid.zip`);
    check('STM32 模板下载', readFileSync(`${out}/stm32_pid.zip`).subarray(0, 2).toString() === 'PK');
    await p.screenshot({ path: `${out}/code.png` });
  },
  async editor() {
    const p = await page();
    await ev(p, `__rt.do('track','sbend');__rt.do('ws','track')`);
    await p.getByTestId('editor').waitFor({ timeout: 30000 });
    const n = () => p.locator('[data-testid=editor] [data-kind=obstacles]').count();
    const box = (await p.getByTestId('editor').boundingBox())!;
    const n0 = await n();
    await p.locator('[data-tool]', { has: p.locator('svg') }).evaluateAll((els) => els.map((e) => (e as HTMLElement).title));
    await p.getByRole('button', { name: '锥桶' }).click();
    if ((await n()) === n0) await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await p.waitForTimeout(300);
    check('放置锥桶', (await n()) === n0 + 1);
    await p.keyboard.press('Escape');
    await p.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await p.keyboard.press('Control+z'); await p.waitForTimeout(200);
    check('撤销', (await n()) === n0);
    await p.keyboard.press('Control+y'); await p.waitForTimeout(200);
    check('重做', (await n()) === n0 + 1);
    await p.keyboard.press('Control+z');
    const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: '导出 JSON' }).click()]);
    await d.saveAs(`${out}/t.json`);
    const t = JSON.parse(readFileSync(`${out}/t.json`, 'utf8'));
    t.name = '界面导入测试';
    writeFileSync(`${out}/t2.json`, JSON.stringify(t));
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: '导入 JSON' }).click()]);
    await fc.setFiles(`${out}/t2.json`);
    await p.waitForTimeout(600);
    check('导入 JSON', (await p.getByLabel('赛道名称').inputValue()) === '界面导入测试');
    await p.getByRole('button', { name: '保存', exact: true }).click();
    await p.getByText('赛道已保存').waitFor({ timeout: 8000 }).then(() => check('赛道保存到数据库', true), () => check('赛道保存到数据库', false));
    await p.getByRole('button', { name: '试跑' }).first().click();
    const msg = await p.getByText(/可通行：用时|未能跑完/).first().textContent({ timeout: 30000 }).catch(() => null);
    check('试跑', msg?.includes('可通行'), msg);
    await p.screenshot({ path: `${out}/editor.png` });
  },
  async run() {
    const p = await page();
    // 先选赛道与先选算法必须得到相同的参数
    const par = `JSON.stringify(__rt.app.getState().cars[0].params)`;
    for (const a of ['vision', 'pid', 'pursuit']) {
      const x = await ev(p, `(()=>{__rt.do('track','right');__rt.do('algo','${a}');__rt.do('track','oval');return ${par}})()`);
      const y = await ev(p, `(()=>{__rt.do('track','right');__rt.do('track','oval');__rt.do('algo','${a}');return ${par}})()`);
      check(`${a} 参数与选择顺序无关`, x === y, `speed ${JSON.parse(x).speed}`);
    }
    await ev(p, `__rt.do('algo','pid')`);
    await ev(p, `__rt.do('track','oval');__rt.do('view','chase')`);
    const [d] = await Promise.all([
      p.waitForEvent('download', { timeout: 60000 }).catch(() => null),
      (async () => { await p.getByLabel('录像').click(); await p.getByTitle('停止并保存录像').waitFor({ timeout: 20000 }); await p.keyboard.press('Escape'); await p.evaluate(() => (document.activeElement as HTMLElement)?.blur()); await p.keyboard.press('Space'); await p.waitForFunction(`__rt.app.getState().snap?.t > 2`, null, { timeout: 40000 }); await p.getByLabel('录像').click(); })(),
    ]);
    const rec = `${out}/rec.${d?.suggestedFilename().split('.').pop()}`;
    if (d) await d.saveAs(rec);
    check('空格键开始、录像保存', d && readFileSync(rec).length > 5000, d && `${rec.split('.').pop()} ${readFileSync(rec).length} 字节`);
    await p.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await p.keyboard.press('Space');
    await p.waitForTimeout(400);
    check('空格键暂停', !(await ev(p, `__rt.app.getState().playing`)));
    await p.getByText('时间轴与回放').click();
    await p.getByRole('button', { name: '进入回放' }).click();
    await p.waitForTimeout(500);
    const t0 = await ev(p, `__rt.sim.replay?.t`);
    await p.getByRole('button', { name: '下一帧' }).click();
    const t1 = await ev(p, `__rt.sim.replay?.t`);
    await p.getByRole('button', { name: '回到开头' }).click();
    check('回放逐帧与跳转', t0 !== undefined && (await ev(p, `__rt.sim.replay?.t`)) <= 0.03, `${t0} → ${t1}`);
    await p.getByRole('button', { name: '退出回放' }).click();
    await p.getByLabel('全屏比赛模式').click();
    await p.waitForTimeout(800);
    check('全屏比赛模式隐藏面板', (await p.getByText('实时曲线').count()) === 0);
    await p.screenshot({ path: `${out}/zen.png` });
    await p.keyboard.press('Escape');
    await p.waitForTimeout(500);
    check('Esc 退出全屏', !(await ev(p, `__rt.app.getState().zen`)));
    await p.keyboard.press('r');
    await p.waitForTimeout(800);
    check('R 键重置', (await ev(p, `__rt.app.getState().snap?.t ?? 0`)) <= 0);
  },
  async report() {
    const p = await page();
    await ev(p, `__rt.do('track','oval');__rt.do('algo','pid');__rt.do('speed','16');__rt.do('play','')`);
    await p.waitForFunction(`__rt.app.getState().snap?.done`, null, { timeout: 60000 });
    const m = await ev(p, `__rt.app.getState().snap.cars[0].metrics`);
    await p.getByRole('button', { name: '保存本次实验' }).click();
    await p.getByText('实验已保存').waitFor({ timeout: 10000 });
    await ev(p, `__rt.do('ws','report')`);
    await p.locator('[data-fmt]').first().waitFor({ timeout: 15000 });
    const shown = `${m.time.toFixed(3)} s`;
    await p.getByTestId('report').getByText(shown).first().waitFor({ timeout: 10000 }).then(() => check('保存实验并显示成绩', true, shown), () => check('保存实验并显示成绩', false, shown));
    for (const f of await p.locator('[data-fmt]').evaluateAll((e) => e.map((q) => (q as HTMLElement).dataset.fmt!))) {
      const [d] = await Promise.all([p.waitForEvent('download', { timeout: 40000 }).catch(() => null), p.locator(`[data-fmt=${f}]`).click()]);
      if (d) await d.saveAs(`${out}/report.${d.suggestedFilename().split('.').pop()}`);
      const n = d ? readFileSync(`${out}/report.${d.suggestedFilename().split('.').pop()}`).length : 0;
      check(`导出 ${f}`, n > 1000, `${d?.suggestedFilename() ?? '没有下载'} ${n} 字节`);
      await p.waitForFunction(() => !document.querySelector('[data-fmt]:disabled'), null, { timeout: 10000 });
    }
    await p.screenshot({ path: `${out}/report.png` });
  },
};
const k = process.argv[2];
for (const n of k ? [k] : Object.keys(tests)) await tests[n]().catch((e) => { bad++; console.log('异常', n, String(e).slice(0, 500)); });
await b.close();
process.exit(bad ? 1 : 0);
