# 名称：Pure Pursuit 路径跟踪
# 数据来源：map,pose
# 赛道：gp
"""在参考路径上取前视点，按圆弧驶向该点。需要地图和定位。"""
import math

import numpy as np

SPEED = 0.6
LOOK = 0.12
HALF_TRACK = 0.07

index = 0


def nearest(px, py, x, y):
    d = (px - x) ** 2 + (py - y) ** 2
    return int(np.argmin(d))


def control(sensor, dt):
    global index
    px, py = np.asarray(track.x), np.asarray(track.y)
    index = nearest(px, py, sensor.x, sensor.y)

    # 沿路径累加距离，找到前视点
    i, s = index, 0.0
    while s < LOOK:
        j = (i + 1) % len(px)
        if j == 0 and not track.closed:
            break
        s += math.hypot(px[j] - px[i], py[j] - py[i])
        i = j
    angle = math.atan2(py[i] - sensor.y, px[i] - sensor.x) - sensor.pose_yaw
    angle = math.atan2(math.sin(angle), math.cos(angle))
    dist = max(0.03, math.hypot(px[i] - sensor.x, py[i] - sensor.y))

    speed = SPEED * max(0.35, 1 - 1.1 * abs(angle))
    omega = 2 * speed * math.sin(angle) / dist
    turn = -omega * HALF_TRACK
    watch("前视角", math.degrees(angle))
    return speed + turn, speed - turn
