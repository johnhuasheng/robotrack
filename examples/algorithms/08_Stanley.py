# 名称：Stanley 路径跟踪
# 数据来源：map,pose
# 赛道：gp
"""转角 = 航向误差 + atan(k·横向误差 / 速度)，以车头位置计算。"""
import math

import numpy as np

SPEED = 0.45
K = 3.0
SOFT = 0.2
FRONT = 0.06            # 车体中心到参考点的距离
HALF_TRACK = 0.07


def control(sensor, dt):
    px, py = np.asarray(track.x), np.asarray(track.y)
    yaw = sensor.pose_yaw
    x = sensor.x + math.cos(yaw) * FRONT
    y = sensor.y + math.sin(yaw) * FRONT
    i = int(np.argmin((px - x) ** 2 + (py - y) ** 2))
    j = (i + 3) % len(px) if track.closed else min(i + 3, len(px) - 1)
    k = (i - 3) % len(px) if track.closed else max(i - 3, 0)
    heading = math.atan2(py[j] - py[k], px[j] - px[k])

    psi = math.atan2(math.sin(heading - yaw), math.cos(heading - yaw))
    lateral = -(x - px[i]) * math.sin(heading) + (y - py[i]) * math.cos(heading)
    delta = psi + math.atan2(-K * lateral, SPEED + SOFT)
    delta = max(-1.2, min(1.2, delta))

    speed = SPEED * max(0.4, 1 - 0.5 * abs(delta))
    omega = speed * math.tan(delta) / (2 * FRONT)
    turn = max(-0.5, min(0.5, -omega * HALF_TRACK))
    watch("横向误差 mm", lateral * 1000)
    return speed + turn, speed - turn
