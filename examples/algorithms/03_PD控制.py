# 名称：PD 寻迹
# 数据来源：gray
# 赛道：sbend
"""比例项决定回正力度，微分项抑制摆动。"""

SPEED = 0.45
KP = 0.50
KD = 0.015
TAU = 0.01          # 微分低通时间常数

last_error = 0.0
d_filtered = 0.0


def control(sensor, dt):
    global last_error, d_filtered
    error = sensor.line_error
    derivative = (error - last_error) / dt
    d_filtered += (derivative - d_filtered) * dt / (TAU + dt)
    last_error = error

    turn = KP * error + KD * d_filtered
    turn = max(-0.5, min(0.5, turn))
    base = 0.0 if sensor.line_state == "lost" else SPEED * (1 - 0.6 * abs(error))
    watch("P 项", KP * error)
    watch("D 项", KD * d_filtered)
    return base + turn, base - turn
