# 名称：A* 路径规划
# 数据来源：map,pose
# 赛道：slalom
"""A* 用到终点的直线距离作为启发，优先展开朝向目标的格子。
每 0.3 秒在车前方建立局部栅格重新规划，再用 Pure Pursuit 跟踪。"""
import heapq
import math

import numpy as np

SPEED = 0.35
CELL = 0.035            # 栅格边长，米
INFLATE = 0.13          # 障碍膨胀半径：半车宽加余量
HORIZON = 1.0           # 规划距离，米
LOOK = 0.14
HALF_TRACK = 0.07
KEEP = 5.0              # 偏离上次路径的代价，避免在障碍两侧来回换边

path = []
next_plan = 0.0


def heuristic(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def plan(sx, sy, gx, gy, ref):
    size = int((HORIZON + 0.5) * 2 / CELL)
    ox, oy = sx - size * CELL / 2, sy - size * CELL / 2
    # 每个格子的代价：离参考线越远越高，障碍内不可通行
    c = (np.arange(size) + 0.5) * CELL
    xx, yy = np.meshgrid(ox + c, oy + c, indexing="ij")
    off = np.full((size, size), np.inf)
    for rx, ry in ref:
        off = np.minimum(off, np.hypot(xx - rx, yy - ry))
    cost = 1 + 12 * off
    if path:
        last = np.full((size, size), 0.2)
        for rx, ry in path[::2]:
            last = np.minimum(last, np.hypot(xx - rx, yy - ry))
        cost += KEEP * last
    for o in track.obstacles:
        hit = np.hypot(xx - o["x"], yy - o["y"]) < o["r"] + INFLATE
        cost[hit] = np.inf
    cost = cost.tolist()
    cell = lambda x, y: (min(size - 1, max(0, int((x - ox) / CELL))), min(size - 1, max(0, int((y - oy) / CELL))))
    start, goal = cell(sx, sy), cell(gx, gy)
    best, parent, closed = {start: 0.0}, {}, set()
    heap = [(heuristic(start, goal), start)]
    while heap:
        _, node = heapq.heappop(heap)
        if node in closed:
            continue
        closed.add(node)
        if node == goal:
            out = [node]
            while node in parent:
                node = parent[node]
                out.append(node)
            watch("展开节点", len(closed))
            return [(ox + (i + 0.5) * CELL, oy + (j + 0.5) * CELL) for i, j in reversed(out)]
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                i, j = node[0] + di, node[1] + dj
                if (di or dj) and 0 <= i < size and 0 <= j < size and cost[i][j] != np.inf:
                    g = best[node] + math.hypot(di, dj) * cost[i][j]
                    if g < best.get((i, j), np.inf):
                        best[(i, j)] = g
                        parent[(i, j)] = node
                        heapq.heappush(heap, (g + heuristic((i, j), goal), (i, j)))
    return []


def blocked(x, y):
    return any(math.hypot(x - o["x"], y - o["y"]) < o["r"] + INFLATE + CELL for o in track.obstacles)


def control(sensor, dt):
    global path, next_plan
    if sensor.t >= next_plan:
        next_plan = sensor.t + 0.3
        px, py = track.x, track.y
        n = len(px)
        i = int(np.argmin((np.asarray(px) - sensor.x) ** 2 + (np.asarray(py) - sensor.y) ** 2))
        ref, s = [], 0.0
        while s < HORIZON or blocked(px[i], py[i]):
            j = (i + 1) % n
            if j == 0 and not track.closed:
                break
            s += math.hypot(px[j] - px[i], py[j] - py[i])
            i = j
            ref.append((px[i], py[i]))
            if s > HORIZON + 0.4:
                break
        new = plan(sensor.x, sensor.y, ref[-1][0], ref[-1][1], ref[::3]) if ref else []
        if new:
            path = new
    if not path:
        return 0.0, 0.0
    # 跟踪规划结果
    d = [math.hypot(x - sensor.x, y - sensor.y) for x, y in path]
    k = d.index(min(d))
    while k < len(path) - 1 and d[k] < LOOK:
        k += 1
    gx, gy = path[k]
    a = math.atan2(gy - sensor.y, gx - sensor.x) - sensor.pose_yaw
    a = math.atan2(math.sin(a), math.cos(a))
    speed = SPEED * max(0.35, 1 - 0.8 * abs(a))
    turn = -2 * speed * math.sin(a) / max(0.05, d[k]) * HALF_TRACK
    return speed + turn, speed - turn
