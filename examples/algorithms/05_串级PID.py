# 名称：串级 PID 寻迹
# 数据来源：gray,imu
# 赛道：fast
"""外环由线偏差得到目标角速度，内环用陀螺仪跟踪该角速度。"""

SPEED = 0.55
KP_OUT, KD_OUT = 7.0, 0.22       # 外环：偏差 -> 角速度 rad/s
KP_IN, KI_IN = 0.015, 0.15       # 内环：角速度误差 -> 差速
HALF_TRACK = 0.07                # 半轮距，米

last_error = 0.0
d_filtered = 0.0
integral = 0.0


def control(sensor, dt):
    global last_error, d_filtered, integral
    error = sensor.line_error
    if sensor.line_state == "lost":
        integral = 0.0
        turn = 0.22 if error > 0 else -0.22
        return turn, -turn

    d_filtered += ((error - last_error) / dt - d_filtered) * dt / (0.01 + dt)
    last_error = error
    # 线在右侧需要右转，右转时角速度为负
    target_w = -(KP_OUT * error + KD_OUT * d_filtered)
    target_w = max(-9.0, min(9.0, target_w))

    e_w = target_w - sensor.gyro_z
    integral = max(-0.1, min(0.1, integral + KI_IN * e_w * dt))
    turn = -(target_w * HALF_TRACK + KP_IN * e_w + integral)
    speed = SPEED * (1 - 0.55 * min(1.0, abs(error)))
    watch("目标角速度", target_w)
    watch("实测角速度", sensor.gyro_z)
    return speed + turn, speed - turn
