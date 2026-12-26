# 名称：超声波动态避障
# 数据来源：gray,encoder,imu,sonar
# 赛道：avoid
"""循线行驶，前方出现障碍时从左侧绕过再回到线上。只使用传感器。"""
import math

SPEED = 0.40
KP, KD = 0.50, 0.015
TRIGGER = 0.26          # 触发绕行的距离，米
SIDE = 0.24             # 横向绕行距离
TURN = 0.95             # 绕行转角，弧度

mode = "循线"
yaw0 = 0.0
mark = 0.0
seen = False
clear_from = 0.0
hits = 0
last_error = 0.0
t_wait = 0.0


def wrap(a):
    return math.atan2(math.sin(a), math.cos(a))


def follow(sensor, dt):
    global last_error
    e = sensor.line_error
    if sensor.line_state == "lost":
        turn = 0.22 if e > 0 else -0.22
        return turn, -turn
    turn = KP * e + KD * (e - last_error) / dt * 0.4
    last_error = e
    v = SPEED * (1 - 0.6 * abs(e))
    return v + turn, v - turn


def rotate(target, yaw):
    """原地转向目标航向，返回 (轮速, 是否到位)"""
    e = wrap(target - yaw)
    u = max(-0.3, min(0.3, -e * 0.45)) - math.copysign(0.03, e)
    return (u, -u), abs(e) < 0.05


def control(sensor, dt):
    global mode, yaw0, mark, seen, clear_from, hits, t_wait
    yaw = sensor.yaw
    moved = abs(sensor.distance - mark)

    if mode == "循线":
        hits = hits + 1 if sensor.front < TRIGGER else 0
        if hits < 3:
            return follow(sensor, dt)
        mode, yaw0, t_wait = "等待", yaw, sensor.t
    if mode == "等待":                      # 移动障碍可能自行离开
        if sensor.front > TRIGGER * 1.4 and sensor.t - t_wait > 0.15:
            mode, hits = "循线", 0
        elif sensor.t - t_wait > 0.6:
            mode = "转出"
        return 0.0, 0.0
    if mode == "转出":
        cmd, ok = rotate(yaw0 + TURN, yaw)
        if ok:
            mode, mark = "侧移", sensor.distance
        return cmd
    if mode == "侧移":
        if moved > SIDE / math.sin(TURN):
            mode = "回正"
        return 0.28, 0.28
    if mode == "回正":
        cmd, ok = rotate(yaw0, yaw)
        if ok:
            mode, mark, seen, clear_from = "平行", sensor.distance, False, sensor.distance
        return cmd
    if mode == "平行":
        if sensor.right < SIDE + 0.12:
            seen, clear_from = True, sensor.distance
        if (seen and sensor.distance - clear_from > 0.13) or moved > 0.9:
            mode = "转回"
        fix = max(-0.1, min(0.1, -wrap(yaw0 - yaw) * 0.4))
        return 0.28 + fix, 0.28 - fix
    if mode == "转回":
        cmd, ok = rotate(yaw0 - TURN, yaw)
        if ok:
            mode, mark = "找线", sensor.distance
        return cmd
    if mode == "找线":
        if moved > 0.06 and any(sensor.digital):
            mode, mark = "入线", sensor.distance
        return 0.22, 0.22
    if mode == "入线":
        if moved < 0.05:
            return 0.2, 0.2
        e = wrap(yaw0 - yaw)
        if (any(sensor.digital) and abs(e) < 0.35) or abs(e) < 0.03:
            mode, hits = "循线", 0
        return -0.2, 0.2
    return 0.0, 0.0
