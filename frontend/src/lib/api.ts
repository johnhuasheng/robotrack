/** 后端 REST 接口；后端不可用时抛出中文错误 */
export async function api<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api${path}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Error('后端服务未连接');
  }
  if (!r.ok) {
    let d = `请求失败 (${r.status})`;
    try { const j = await r.json(); if (typeof j.detail === 'string') d = j.detail; } catch { /* 非 JSON 响应 */ }
    throw new Error(d);
  }
  return r.json() as Promise<T>;
}
export function download(name: string, data: BlobPart | Blob, type = 'application/octet-stream') {
  const b = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export function pickFile(accept: string): Promise<string> {
  return new Promise((res, rej) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.onchange = () => { const f = i.files?.[0]; if (!f) rej(new Error('未选择文件')); else f.text().then(res, rej); };
    i.click();
  });
}
