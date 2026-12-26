# 名称：摄像头视觉寻迹
# 数据来源：camera
# 赛道：rounded
"""使用 OpenCV 从车载画面识别出的偏差与方向角。不读取灰度和地图。"""

SPEED = 0.35
KP = 0.45
KH = 0.10

last_error = 0.0


def control(sensor, dt):
    global last_error
    if not sensor.vision_ok:
        turn = 0.10 if last_error > 0 else -0.10
        return turn, -turn
    error = sensor.vision_error
    heading = sensor.vision_heading
    last_error = error
    turn = max(-0.4, min(0.4, KP * error + KH * heading))
    speed = SPEED * max(0.35, 1 - 0.6 * min(1.0, abs(error) + abs(heading) * 0.5))
    watch("置信度", sensor.vision_confidence)
    return speed + turn, speed - turn
