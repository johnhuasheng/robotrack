# 名称：基础逻辑判断寻迹
# 数据来源：gray
# 赛道：oval
"""只看哪几路探头压线，分档给出固定转向量。探头编号从左到右。"""

SPEED = 0.30
SMALL = 0.08
BIG = 0.20

last_turn = 0.0


def control(sensor, dt):
    global last_turn
    d = sensor.digital
    n = len(d)
    black = [i for i in range(n) if d[i]]

    if not black:                       # 丢线：朝最后一次转向的方向继续找
        turn = BIG if last_turn > 0 else -BIG
        return SPEED * 0.3 + turn, SPEED * 0.3 - turn

    center = sum(black) / len(black) - (n - 1) / 2
    if abs(center) < 0.6:
        turn = 0.0
    elif abs(center) < 2.0:
        turn = SMALL if center > 0 else -SMALL
    else:
        turn = BIG if center > 0 else -BIG
    if turn:
        last_turn = turn
    speed = SPEED * (0.6 if abs(turn) == BIG else 1.0)
    return speed + turn, speed - turn
