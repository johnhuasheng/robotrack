# RoboTrack 开发约定

界面与文档一律使用简体中文，单位使用国际单位制。**第一次接手先读 `docs/项目交接.md`**，里面有项目的来龙去脉、用户的要求、Windows 上的操作步骤和后续计划。用户的原始需求在 `docs/原始需求.md`。架构见 ARCHITECTURE.md，进度见 PROGRESS.md，已知限制见 TODO.md。

## 命令

下面是 Linux 写法。Windows 上用 `runtime\python.exe` 代替 `.venv/bin/python`，用 `npm.cmd`、`npx.cmd`，见交接文档第 5 节。

```bash
cd frontend
npm ci
npm run build              # 类型检查并构建到 dist，由后端提供
npm test                   # 单元测试，约 20 秒
npm run test:integration   # 自动启动后端，约 50 秒，需要 .venv
npx tsx tools/headless.ts  # 无渲染运行
npx tsx tools/visionSim.ts island diff2 7   # 视觉闭环：赛道 车型 种子（后端需在 8765 运行）
npx tsx tools/pythonSim.ts 文件.py          # Python 控制程序闭环
npx tsx tools/uiCheck.ts   # 浏览器交互检查，需要 Chrome
npx tsx tools/calibrate.ts 测量表.csv 起步记录.csv   # 实车数据换算为仿真参数，见 docs/实车测量.md
npx tsx tools/visionUi.ts gap all 1   # 用 3D 画面做视觉寻迹：赛道 场景 种子
cd ../backend && ../.venv/bin/python -m pytest -q
.venv/bin/python backend/main.py --no-browser
bash scripts/save.sh 目标目录            # 打包源码
bash scripts/build_release.sh 目标目录   # 生成 Windows 免安装包
```

## 与用户合作

- 用简体中文回复，说明直白。
- 常规技术问题自行解决，不要每个小任务都询问。删除用户文件、改系统设置、安装软件、对外发布之前要先问。
- 每次改动后运行相关测试，更新进度文档，并用 git 提交。
- `data/` 是用户的成绩、赛道和代码，不得删除或覆盖。

## 必须遵守

- 不得用预设路径移动小车或把小车吸附到中心线，运动只能来自 `vehicle.ts` 的力学积分。
- 算法只能读取 `requires` 声明的数据。只用传感器的算法不得读取地图或真实位姿。
- `core/` 不得引用浏览器、React 或 three.js，不得使用 `Math.random` 和系统时间，随机数用 `Rng`。
- 显示和导出的数值必须来自仿真记录。
- 没有完成或没有验证的内容写入 TODO.md，不得标为完成。
- 修改控制或视觉默认参数后，用多个新种子验证，单个种子通过不能说明稳定。
