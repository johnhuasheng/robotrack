import { useApp } from '../store';
import { download } from './api';

const WARMUP_MAX = 12000; // 等待编码器启动的最长时间，毫秒
let mr: MediaRecorder | null = null;
let chunks: Blob[] = [];
let warm = false;

function create(c: HTMLCanvasElement, type: string): MediaRecorder {
  return new MediaRecorder(c.captureStream(60), { mimeType: type, videoBitsPerSecond: 16e6 });
}
function release(m: MediaRecorder) { m.stream.getTracks().forEach((t) => t.stop()); }

/**
 * 网页打开后第一次录像时，浏览器启动编码器需要数秒，期间的画面会全部丢失。
 * 因此先试录到编码器有输出为止，丢弃试录内容后再正式开始。
 */
function warmUp(c: HTMLCanvasElement, type: string): Promise<boolean> {
  return new Promise((res) => {
    const m = create(c, type);
    const end = (ok: boolean) => {
      clearTimeout(timer);
      m.ondataavailable = m.onerror = null;
      if (m.state !== 'inactive') m.stop();
      release(m);
      res(ok);
    };
    const timer = setTimeout(() => end(false), WARMUP_MAX);
    m.ondataavailable = (e) => { if (e.data.size) end(true); };
    m.onerror = () => end(false);
    m.start(100);
  });
}

/** 录制三维画布为视频文件 */
export async function startRecording(): Promise<boolean> {
  const c = document.querySelector<HTMLCanvasElement>('#viewport canvas');
  if (!c) return false;
  const { notify } = useApp.getState();
  const type = ['video/mp4;codecs=avc1.640028', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) { notify('当前浏览器不支持录像', 'bad'); return false; }
  if (!warm) {
    notify('正在准备录像，请稍候');
    warm = await warmUp(c, type);
    if (!warm) { notify('录像启动失败，请稍后重试', 'bad'); return false; }
  }
  chunks = [];
  mr = create(c, type);
  mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  mr.start(500);
  notify('录像已开始');
  return true;
}
export function stopRecording(): Promise<void> {
  return new Promise((res) => {
    if (!mr) return res();
    const m = mr;
    m.onstop = () => {
      const ext = m.mimeType.includes('mp4') ? 'mp4' : 'webm';
      if (chunks.length) download(`比赛录像-${Date.now()}.${ext}`, new Blob(chunks, { type: m.mimeType }));
      else useApp.getState().notify('没有录到画面，未保存录像', 'bad');
      release(m);
      chunks = [];
      mr = null;
      res();
    };
    m.stop();
  });
}
