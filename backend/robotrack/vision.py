"""机器视觉寻迹：灰度 -> 高斯滤波 -> 二值化 -> 边缘 -> 透视变换 -> 中心线 -> 偏差/方向/曲率。

输入只有摄像头像素和摄像头自身的安装参数（高度、俯仰、视场角），不接触赛道数据。
地面坐标：X 为摄像头正前方，Y 向左，单位米。
"""
from __future__ import annotations

import base64
import math
import time

import cv2
import numpy as np

RES = 0.0025        # 俯视图分辨率 米/像素
HALF_W = 0.26       # 俯视图半宽
DEPTH = 0.55        # 俯视图纵深
START_JUMP = 0.04   # 相邻两帧之间线的横向位置允许的跳变，米
START_CONE = 0.3    # 越远处允许的横向偏离越大，米/米


def ground_to_pixel(cam: dict, w: int, h: int) -> np.ndarray:
    """地面 (X, Y, 1) 到像素的单应矩阵，由针孔模型与安装姿态得到。"""
    f = (h / 2) / math.tan(math.radians(cam["fov"]) / 2)
    p = math.radians(cam["pitch"])
    c, s, hh = math.cos(p), math.sin(p), cam["height"]
    # 相机系：xr 右，yd 下，zf 前
    ext = np.array([[0, -1, 0], [-s, 0, hh * c], [c, 0, hh * s]], float)
    k = np.array([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]], float)
    return k @ ext


def near_x(cam: dict) -> float:
    a = math.radians(min(88.0, cam["pitch"] + cam["fov"] / 2))
    return max(0.005, cam["height"] / math.tan(a)) + 0.004


def _runs(row: np.ndarray) -> list[tuple[int, int]]:
    d = np.diff(np.concatenate(([0], (row > 0).astype(np.int8), [0])))
    return list(zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1) - 1))


class LineVision:
    """保留上一帧位置用于岔路与断线时的连续性判断"""

    def __init__(self) -> None:
        self.last_y = 0.0
        self._key = None
        self._maps = None

    def reset(self) -> None:
        self.last_y = 0.0

    def _bird(self, cam: dict, w: int, h: int):
        key = (cam["fov"], cam["pitch"], cam["height"], w, h)
        if key != self._key:
            hg = ground_to_pixel(cam, w, h)
            x0 = near_x(cam)
            bw, bh = int(2 * HALF_W / RES), int(DEPTH / RES)
            # 俯视图像素 (u, v)：v=bh-1 为最近处，u=0 为最左
            a = np.array([[0, -RES, x0 + (bh - 1) * RES], [-RES, 0, HALF_W], [0, 0, 1]], float)
            m = hg @ a
            u, v = np.meshgrid(np.arange(bw), np.arange(bh))
            q = np.einsum("ij,jkl->ikl", m, np.stack([u, v, np.ones_like(u)]).astype(float))
            z = np.where(q[2] > 1e-6, q[2], np.nan)
            mx, my = (q[0] / z).astype(np.float32), (q[1] / z).astype(np.float32)
            ok = (mx > 1) & (mx < w - 2) & (my > 1) & (my < h - 2)
            mx[~ok] = -10
            my[~ok] = -10
            self._maps = (mx, my, cv2.erode(ok.astype(np.uint8), np.ones((3, 3), np.uint8)), x0, np.linalg.inv(m), m)
            self._key = key
        return self._maps

    def process(self, rgb: np.ndarray, p: dict, cam: dict, line_width: float = 0.02, debug: bool = False) -> dict:
        t0 = time.perf_counter()
        h, w = rgb.shape[:2]
        gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
        k = max(1, int(p.get("blur", 5)) | 1)
        blur = cv2.GaussianBlur(gray, (k, k), 0) if k > 1 else gray
        inv = bool(p.get("invertLine"))
        kind = cv2.THRESH_BINARY if inv else cv2.THRESH_BINARY_INV
        method = p.get("method", "otsu")
        thr = float(p.get("threshold", 110))

        mx, my, valid, x0, minv, mfwd = self._bird(cam, w, h)
        # 只在俯视图覆盖的地面范围内计算自动阈值，避免背景影响
        roi = np.zeros((h, w), np.uint8)
        vy = my[valid > 0]
        top = int(max(0, vy.min())) if vy.size else 0
        roi[top:, :] = 1
        if method == "adaptive":
            blk = max(3, int(p.get("adaptBlock", 41)) | 1)
            c = float(p.get("adaptC", 9))
            binary = cv2.adaptiveThreshold(blur, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, kind, blk, -c if inv else c)
        else:
            low_contrast = False
            if method == "otsu":
                px = blur[top:, :]
                thr, _ = cv2.threshold(px, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
                # 画面内没有线时 Otsu 会把噪声切成两半，用类间差判断
                a, b = px[px <= thr], px[px > thr]
                low_contrast = a.size == 0 or b.size == 0 or float(b.mean() - a.mean()) < 45
            _, binary = cv2.threshold(blur, thr, 255, kind)
            if low_contrast:
                binary[:] = 0
        binary = cv2.bitwise_and(binary, binary, mask=roi)
        edges = cv2.Canny(blur, float(p.get("canny1", 60)), float(p.get("canny2", 150)))

        bird = cv2.remap(binary, mx, my, cv2.INTER_NEAREST, borderValue=0)
        bird = cv2.bitwise_and(bird, bird, mask=valid)
        n, lab, st, _ = cv2.connectedComponentsWithStats(bird, connectivity=8)
        for i in range(1, n):
            if st[i, cv2.CC_STAT_AREA] < p.get("minArea", 60):
                bird[lab == i] = 0

        # 停止带是唯一能容纳直径 6 厘米圆的实心色块；先取出它，剩下的才用于循线
        stop = None
        if p.get("stopBar"):
            blob = cv2.morphologyEx(bird, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(0.06 / RES) | 1,) * 2))
            rows = np.nonzero(blob.any(axis=1))[0]
            if len(rows):
                stop = float(x0 + (bird.shape[0] - 1 - rows[-1]) * RES)
                bird[:rows[-1] + 1] = 0
        res = self._extract(bird, valid, x0, p, line_width)
        if stop is not None:
            res.update(stop=stop, junction="停止带")
        res["threshold"] = float(thr)
        res["ms"] = (time.perf_counter() - t0) * 1000
        if debug:
            res["stages"] = self._draw(rgb, blur, binary, edges, bird, res, mfwd, x0)
        res.pop("pts", None)
        res.pop("bounds", None)
        res.pop("fit", None)
        res.pop("target", None)
        return res

    def _start(self, bird: np.ndarray, x0: float, side: int, lwp: float) -> tuple[float, float] | None:
        """在近端若干行内寻找起始点，优先与上一帧位置连续的一段"""
        bh = bird.shape[0]
        first = None
        ahead = []
        for v in range(bh - 2, int(bh * 0.45), -3):
            rs = [r for r in _runs(bird[v]) if r[1] - r[0] + 1 >= 0.35 * lwp]
            if not rs:
                continue
            x = x0 + (bh - 1 - v) * RES
            c = []
            for a, b in rs:
                # 过宽的一段是横线，取离上一帧位置最近的点
                ya, yb = HALF_W - a * RES, HALF_W - b * RES
                wide = b - a + 1 > 3 * lwp
                c.append(min(max(self.last_y, yb), ya) if wide else (ya + yb) / 2)
                if not wide:
                    ahead.append((x, c[-1], abs(c[-1] - self.last_y)))
            if first is None:
                y = min(c, key=lambda q: abs(q - self.last_y) - side * 0.3 * q)
                first = (x, y)
                if abs(y - self.last_y) <= START_JUMP + START_CONE * (x - x0):
                    return first
        # 最近的色块与上一帧的线不连续，可能是断线处旁边的起终点格纹等图案；前方有位置连续的线时以它为准
        ahead = [q for q in ahead if q[2] <= START_JUMP + START_CONE * (q[0] - x0)]
        if ahead:
            best = min(q[2] for q in ahead)
            return next(q[:2] for q in ahead if q[2] <= best + 0.01)
        return first

    def _extract(self, bird: np.ndarray, valid: np.ndarray, x0: float, p: dict, lw: float) -> dict:
        """沿线追踪：每步在前方圆弧上寻找线的截面，因此直角、U 弯和路口与普通弯道用同一套方法处理。"""
        bh, bw = bird.shape
        side = {"left": 1, "right": -1}.get(p.get("forkSide"), 0)
        lwp = lw / RES
        out = dict(ok=False, error=0.0, heading=0.0, curvature=0.0, confidence=0.0, junction="丢线", pts=[], bounds=[], fit=None, target=None, radius=0.0)
        st = self._start(bird, x0, side, lwp)
        if st is None:
            return out
        x, y = st
        self.last_y = y
        th = 0.0
        step = max(0.02, 1.4 * lw)
        ang = np.radians(np.arange(-110, 111, 2.5))
        need = max(1.0, 0.4 * lw / step / math.radians(2.5))
        pts = [(x, y)]
        bounds = []
        branches: list[tuple[int, int, int]] = []   # (步序, 左侧分支, 右侧分支)
        gap = 0
        gaps = 0
        sharp = 0.0
        look = float(p.get("lookahead", 0.35)) * DEPTH
        for i in range(int(DEPTH * 1.3 / step)):
            r = step * (gap + 1)
            a = th + ang
            u = np.rint((HALF_W - (y + r * np.sin(a))) / RES).astype(int)
            v = np.rint(bh - 1 - (x + r * np.cos(a) - x0) / RES).astype(int)
            ok = (u >= 0) & (u < bw) & (v >= 0) & (v < bh)
            hit = np.zeros(len(a), bool)
            hit[ok] = bird[v[ok], u[ok]] > 0
            rs = [((ang[q] + ang[w]) / 2, ang[q], ang[w]) for q, w in _runs(hit) if w - q + 1 >= need / (gap + 1)]
            if gap:
                rs = [c for c in rs if abs(c[0]) < 0.5]
            if not rs:
                mid = len(a) // 2
                if not ok[mid] or not valid[v[mid], u[mid]] or r > 0.16:
                    break
                gap += 1
                continue
            straight = min(rs, key=lambda c: abs(c[0]))
            pick = straight
            wide = [c for c in rs if abs(c[0]) < 1.05]
            if side and len(wide) > 1 and not gap:
                pick = max(wide, key=lambda c: c[0] * side)
            if len(rs) > 1:
                branches.append((i, int(any(c[0] > straight[0] + 0.3 for c in rs)), int(any(c[0] < straight[0] - 0.3 for c in rs))))
            gaps += gap > 0
            da = pick[0]
            if i > 0 or abs(da) > 1.0:
                sharp = max(sharp, abs(da)) if len(pts) > 1 else sharp
            t2 = th + da
            x, y = x + r * math.cos(t2), y + r * math.sin(t2)
            half = lw / 2
            bounds.append((x, y + half * math.cos(t2), y - half * math.cos(t2), x - half * math.sin(t2), x + half * math.sin(t2)))
            # 方向取平滑值，避免线宽造成的锯齿被放大；大转角立即跟随
            th = t2 if abs(da) > 0.7 else th + 0.75 * da
            pts.append((x, y))
            gap = 0
        out["pts"], out["bounds"] = pts, bounds
        if len(pts) < 3:
            # 只看到近端一小段：仍可给出偏差，但置信度低
            out.update(ok=True, error=float(np.clip(-pts[-1][1] / 0.1, -1.6, 1.6)), confidence=0.15, junction="线端", target=pts[-1])
            return out
        arr = np.array(pts)
        s = np.concatenate(([0.0], np.cumsum(np.hypot(*np.diff(arr, axis=0).T))))
        # 平滑中心线
        sm = arr.copy()
        sm[1:-1] = (arr[:-2] + 2 * arr[1:-1] + arr[2:]) / 4
        st = min(look, s[-1])
        xt, yt = float(np.interp(st, s, sm[:, 0])), float(np.interp(st, s, sm[:, 1]))
        d = np.diff(sm, axis=0)
        hd = np.unwrap(np.arctan2(d[:, 1], d[:, 0]))
        sc = (s[:-1] + s[1:]) / 2
        head = float(np.interp(st, sc, hd))
        curv = float(np.polyfit(sc, hd, 1)[0]) if len(sc) >= 4 else 0.0
        both = sum(1 for b in branches if b[1] and b[2])
        if both:
            name = "十字路口"
        elif len(branches) >= 2:
            name = "岔路"
        elif gaps:
            name = "断线"
        elif sharp > 0.95:
            name = "左直角" if hd[-1] > hd[0] else "右直角"
        else:
            name = "直线" if abs(curv) < 0.8 else "弯道"
        out.update(
            ok=True, error=float(np.clip(-yt / 0.1, -1.6, 1.6)), heading=-head, curvature=-curv, confidence=float(min(1.0, s[-1] / 0.3)), junction=name,
            fit=sm.tolist(), target=(xt, yt), radius=float(1 / curv) if abs(curv) > 1e-3 else 0.0,
        )
        return out

    def _draw(self, rgb, blur, binary, edges, bird, r, mfwd, x0) -> dict[str, str]:
        bh = bird.shape[0]
        uv = lambda x, y: (int((HALF_W - y) / RES), int(bh - 1 - (x - x0) / RES))
        b3 = cv2.cvtColor((bird * 0.75).astype(np.uint8), cv2.COLOR_GRAY2RGB)
        over = rgb.copy()

        def px(x, y):
            u, v = (HALF_W - y) / RES, bh - 1 - (x - x0) / RES
            q = mfwd @ np.array([u, v, 1.0])
            return int(q[0] / q[2]), int(q[1] / q[2])

        for _, a, b, xa, xb in r["bounds"]:
            for f, im in ((uv, b3), (px, over)):
                cv2.circle(im, f(xa, a), 1, (58, 141, 222), -1)
                cv2.circle(im, f(xb, b), 1, (58, 141, 222), -1)
        if r["fit"]:
            for f, im in ((uv, b3), (px, over)):
                cv2.polylines(im, [np.array([f(a, b) for a, b in r["fit"]], np.int32)], False, (69, 200, 122), 2, cv2.LINE_AA)
        if r["target"]:
            for f, im in ((uv, b3), (px, over)):
                cv2.circle(im, f(*r["target"]), 5, (240, 128, 30), 2, cv2.LINE_AA)
        return {k: _jpg(v) for k, v in dict(raw=rgb, gray=blur, binary=binary, edges=edges, bird=b3, result=over).items()}


def _jpg(im: np.ndarray) -> str:
    if im.ndim == 3:
        im = cv2.cvtColor(im, cv2.COLOR_RGB2BGR)
    if im.shape[1] > 320:
        im = cv2.resize(im, (320, int(im.shape[0] * 320 / im.shape[1])), interpolation=cv2.INTER_AREA)
    _, b = cv2.imencode(".jpg", im, [cv2.IMWRITE_JPEG_QUALITY, 80])
    return "data:image/jpeg;base64," + base64.b64encode(b.tobytes()).decode()
