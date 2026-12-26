# 名称：灰度加权平均寻迹
# 数据来源：gray
# 赛道：rounded
"""偏差 = Σ(黑度 × 位置) / Σ黑度，再乘比例系数。"""

SPEED = 0.40
KP = 0.45

error = 0.0


def line_position(analog, dark):
    n = len(analog)
    total = moment = 0.0
    for i, a in enumerate(analog):
        w = (1 - a) if dark else a
        w = w if w > 0.2 else 0.0           # 去掉底色
        total += w
        moment += w * (2 * i / (n - 1) - 1)  # 位置归一化到 -1..1
    return moment / total if total > 0.3 else None


def control(sensor, dt):
    global error
    p = line_position(sensor.analog, sensor.line_dark)
    if p is None:
        turn = 0.25 if error > 0 else -0.25  # 丢线后原方向搜索
        return turn, -turn
    error = p
    turn = KP * error
    speed = SPEED * (1 - 0.5 * abs(error))
    return speed + turn, speed - turn
