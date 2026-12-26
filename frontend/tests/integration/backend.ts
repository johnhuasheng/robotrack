import { createServer, type AddressInfo } from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
/** 启动一个独立后端供测试使用 */
export async function startBackend(): Promise<{ base: string; proc: ChildProcess }> {
  const port = await new Promise<number>((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => r(p)); }); });
  const py = [join(root, '.venv/bin/python'), join(root, '.venv/Scripts/python.exe'), join(root, 'runtime/python.exe')].find(existsSync) ?? 'python';
  const proc = spawn(py, [join(root, 'backend/main.py'), '--port', String(port), '--no-browser'], { env: { ...process.env, ROBOTRACK_DATA: mkdtempSync(join(tmpdir(), 'rtdb-')) }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return { base: `ws://127.0.0.1:${port}`, proc }; } catch { /* 等待启动 */ } await new Promise((r) => setTimeout(r, 200)); }
  proc.kill();
  throw new Error('后端未能启动');
}
