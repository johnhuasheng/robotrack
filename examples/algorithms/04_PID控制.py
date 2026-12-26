# 名称：PID 寻迹
# 数据来源：gray
# 赛道：right
"""位置式 PID，带积分限幅和微分滤波。"""

SPEED = 0.42
KP, KI, KD = 0.50, 0.30, 0.015
I_LIMIT = 0.12
OUT_MAX = 0.5

integral = 0.0
last_error = 0.0
d_filtered = 0.0


def control(sensor, dt):
    global integral, last_error, d_filtered
    error = sensor.line_error

    if sensor.line_state == "lost":
        integral = 0.0                       # 丢线时清积分，原地搜索
        turn = 0.22 if error > 0 else -0.22
        return turn, -turn

    integral = max(-I_LIMIT, min(I_LIMIT, integral + KI * error * dt))
    d_filtered += ((error - last_error) / dt - d_filtered) * dt / (0.01 + dt)
    last_error = error

    turn = KP * error + integral + KD * d_filtered
    turn = max(-OUT_MAX, min(OUT_MAX, turn))
    speed = SPEED * (1 - 0.6 * min(1.0, abs(error)))
    return speed + turn, speed - turn
