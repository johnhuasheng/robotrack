# 智能小车竞赛仿真 · RoboTrack

设计赛道，调整循迹算法和车辆参数，再通过模拟比赛、视觉反馈和实验报告比较小车的运行表现。

[手机与电脑浏览](https://johnhuasheng.github.io/project-gallery/robotrack/) · [作品目录](https://johnhuasheng.github.io/project-gallery/)

## 从这里开始

- [使用教程](https://github.com/johnhuasheng/robotrack/blob/main/docs/%E4%BD%BF%E7%94%A8%E6%95%99%E7%A8%8B.md)
- [赛道样例](https://github.com/johnhuasheng/robotrack/tree/main/examples/tracks)
- [实车测量](https://github.com/johnhuasheng/robotrack/blob/main/docs/%E5%AE%9E%E8%BD%A6%E6%B5%8B%E9%87%8F.md)

手机可阅读说明并查看项目资料。完整功能需要在电脑上安装依赖或连接相应设备。

[MIT 许可](./LICENSE) · MIT 仅适用于 johnhuasheng 有权许可的原创程序代码。第三方代码、教程与示例、课程文档、数据、模型、硬件设计、字体和影音图片均保留各自权利及原许可。

---

## 原项目文档

# RoboTrack 智能小车竞赛仿真实验室

在一台电脑上完成智能小车的赛道设计、算法开发、参数整定、模拟竞赛和实验报告。小车由电机、轮胎和车体的动力学方程驱动，寻迹结果来自真实运行的控制算法，没有预设路径。

## 启动（Windows 10 / 11，64 位）

1. 解压 `RoboTrack-win64.zip` 到任意目录，例如 `D:\RoboTrack`。
2. 双击 `start.bat`。浏览器会自动打开 `http://127.0.0.1:8765`。
3. 点击左上方的“开始”，小车出发。关闭黑色命令行窗口即退出程序。

安装包自带 Python 与全部依赖，不需要安装其他软件，也不需要联网。双击 `install.bat` 可检查运行环境并在桌面创建快捷方式。

请使用新版 Edge 或 Chrome。双显卡笔记本请在“Windows 设置 → 系统 → 屏幕 → 显示卡”中把浏览器设为“高性能”，这样才会使用独立显卡。

## 功能

| 模块 | 内容 |
| --- | --- |
| 仿真 | 6 个 3D 场景，5 种车型，7 种视角，倍速、单步、拖动回放 |
| 赛道编辑 | 直线、圆弧、S 弯、回环、直角、十字、T 型、环岛、岔路、断线等元素，钢笔与手绘，撤销，JSON / SVG，20 条内置赛道，随机生成 |
| 传感器 | 灰度阵列、编码器、超声波、IMU、摄像头，均可调噪声与误差 |
| 机器视觉 | 对车载摄像头画面做 OpenCV 处理，逐步显示灰度、二值化、边缘、鸟瞰和识别结果 |
| 算法 | 12 种内置算法，附原理、公式、参数说明和优缺点 |
| 算法代码 | Python 编辑器，独立进程运行，热重载、版本管理、变量监视，STM32 HAL 模板导出 |
| 自动调参 | 网格、随机、遗传、粒子群、贝叶斯，多赛道多种子评估，并用未见过的种子验证 |
| 竞赛 | 计时、同场竞速、算法对比、障碍、停车、幽灵车、积分赛，最多 8 辆车 |
| 实验报告 | 多组实验对比，导出 PDF、Word、Excel、CSV、PNG、JSON |

## 文档

- [使用教程](docs/使用教程.md)：从第一次启动到完成一份实验报告
- [架构说明](ARCHITECTURE.md)、[测试报告](TEST_REPORT.md)、[开发进度](PROGRESS.md)、[待办与已知限制](TODO.md)
- 示例代码在 `examples/algorithms`，示例赛道在 `examples/tracks`

## 从源码运行

需要 Node.js 22 和 Python 3.12 以上。

```bash
cd frontend && npm ci && npm run build && cd ..
python -m venv .venv
.venv\Scripts\python -m pip install -r backend\requirements.txt   # Linux / macOS：.venv/bin/python
.venv\Scripts\python backend\main.py
```

开发界面时，在 `frontend` 目录运行 `npm run dev`，后端保持运行。
