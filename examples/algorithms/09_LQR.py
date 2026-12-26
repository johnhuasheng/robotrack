# 名称：LQR 控制
# 数据来源：map,pose
# 赛道：gp
"""以横向误差和航向误差为状态，求解离散黎卡提方程得到反馈增益。"""
import math

import numpy as np

SPEED = 0.45
Q = np.diag([60.0, 4.0])
R = 0.12
HALF_TRACK = 0.07

gain = None


def solve(v, dt):
    a = np.array([[1.0, v * dt], [0.0, 1.0]])
    b = np.array([[0.0], [dt]])
    p = Q.copy()
    for _ in range(300):
        k = (b.T @ p @ a) / (R + (b.T @ p @ b).item())
        p = Q + a.T @ p @ (a - b @ k)
    return k.ravel()


def control(sensor, dt):
    global gain
    if gain is None:
        gain = solve(SPEED, dt)
        print("LQR 增益", gain.round(2))
    px, py = np.asarray(track.x), np.asarray(track.y)
    n = len(px)
    i = int(np.argmin((px - sensor.x) ** 2 + (py - sensor.y) ** 2))
    j = (i + 4) % n if track.closed else min(i + 4, n - 1)
    k = (i - 4) % n if track.closed else max(i - 4, 0)
    heading = math.atan2(py[j] - py[k], px[j] - px[k])
    e = -(sensor.x - px[i]) * math.sin(heading) + (sensor.y - py[i]) * math.cos(heading)
    psi = math.atan2(math.sin(sensor.pose_yaw - heading), math.cos(sensor.pose_yaw - heading))

    omega = -gain[0] * e - gain[1] * psi
    turn = max(-0.4, min(0.4, -omega * HALF_TRACK))
    speed = SPEED * max(0.45, 1 - abs(turn) * 1.2)
    return speed + turn, speed - turn
