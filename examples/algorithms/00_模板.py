# 名称：空白模板
# 数据来源：gray,encoder
# 赛道：rounded
"""
control 函数每个控制周期调用一次，返回左右轮目标速度（米/秒）。

常用读数
  sensor.line_error    线偏差，-1 到 1，线在车右侧为正
  sensor.analog        各路灰度，0 到 1，越小越黑，下标 0 在最左
  sensor.digital       各路数字量，1 表示检测到深色
  sensor.encoder_left / encoder_right / speed / distance
print 输出到控制台，watch("名称", 数值) 加入变量监视。
"""


def control(sensor, dt):
    left_speed = 0.3
    right_speed = 0.3
    return left_speed, right_speed
