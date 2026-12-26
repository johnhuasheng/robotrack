/** Monaco 编辑器（离线打包，仅含 Python 与 C 语法） */
import 'monaco-editor/nls/lang/zh-cn.js';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';

(self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = { getWorker: () => new EditorWorker() };

monaco.editor.defineTheme('robotrack', {
  base: 'vs-dark', inherit: true,
  rules: [{ token: 'keyword', foreground: '6db3f2' }, { token: 'comment', foreground: '6f7c87' }, { token: 'string', foreground: 'd9a05f' }, { token: 'number', foreground: 'f0a35e' }],
  colors: { 'editor.background': '#111417', 'editorGutter.background': '#111417', 'editor.lineHighlightBackground': '#181c20', 'editorLineNumber.foreground': '#4a535b', 'editorWidget.background': '#1b1f23', 'editorSuggestWidget.background': '#1b1f23' },
});

export const FIELDS: [string, string, string][] = [
  ['t', 'float', '仿真时间，秒'],
  ['line_error', 'float', '线偏差 -1 至 1，线在车右侧为正（灰度）'], ['line_state', 'str', 'line cross corner fork gap lost（灰度）'], ['line_dark', 'bool', '引导线是否为深色'], ['fork_hint', 'str', '规则要求的岔路方向：straight left right'],
  ['analog', 'list[float]', '各路灰度模拟量 0 至 1，下标 0 为最左'], ['digital', 'list[int]', '各路数字量，1 表示深色'],
  ['encoder_left', 'float', '左轮速度 m/s'], ['encoder_right', 'float', '右轮速度 m/s'], ['encoder_counts', 'list[int]', '各轮脉冲累计值'], ['speed', 'float', '编码器测得车速 m/s'], ['distance', 'float', '编码器累计里程 m'],
  ['ax', 'float', '纵向加速度 m/s²'], ['ay', 'float', '横向加速度 m/s²'], ['az', 'float', '垂向加速度 m/s²'], ['gyro_z', 'float', '偏航角速度 rad/s，左转为正'], ['yaw', 'float', '陀螺积分航向 rad'], ['roll', 'float', '横滚角 rad'], ['pitch', 'float', '俯仰角 rad'],
  ['front', 'float', '前方超声波距离 m'], ['left', 'float', '左侧超声波距离 m'], ['right', 'float', '右侧超声波距离 m'],
  ['vision_ok', 'bool', '图像中是否找到引导线'], ['vision_error', 'float', '视觉横向偏差，线在右为正'], ['vision_heading', 'float', '引导线方向角 rad，向右为正'], ['vision_curvature', 'float', '引导线曲率 1/m'], ['vision_confidence', 'float', '识别置信度 0 至 1'],
  ['x', 'float', '定位 x，米（需勾选定位系统）'], ['y', 'float', '定位 y，米（需勾选定位系统）'], ['pose_yaw', 'float', '定位航向 rad（需勾选定位系统）'],
];
const TRACK: [string, string, string][] = [['x', 'list[float]', '参考路径各点 x'], ['y', 'list[float]', '参考路径各点 y'], ['closed', 'bool', '是否闭环'], ['obstacles', 'list[dict]', '障碍物列表，键为 x y r']];

monaco.languages.registerCompletionItemProvider('python', {
  triggerCharacters: ['.'],
  provideCompletionItems(model, pos) {
    const w = model.getWordUntilPosition(pos);
    const range = { startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: w.startColumn, endColumn: w.endColumn };
    const before = model.getValueInRange({ startLineNumber: pos.lineNumber, startColumn: 1, endLineNumber: pos.lineNumber, endColumn: w.startColumn });
    const K = monaco.languages.CompletionItemKind;
    const f = (l: typeof FIELDS) => ({ suggestions: l.map(([label, detail, documentation]) => ({ label, kind: K.Field, detail, documentation, insertText: label, range })) });
    if (/\bsensor\.$/.test(before)) return f(FIELDS);
    if (/\btrack\.$/.test(before)) return f(TRACK);
    if (/\bmath\.$/.test(before)) return { suggestions: ['sin', 'cos', 'tan', 'atan2', 'atan', 'sqrt', 'hypot', 'exp', 'log', 'copysign', 'degrees', 'radians', 'pi', 'fabs', 'isfinite'].map((label) => ({ label, kind: K.Function, insertText: label, range })) };
    if (/\.$/.test(before)) return { suggestions: [] };
    const S = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
    return { suggestions: [
      { label: 'control', kind: K.Snippet, detail: '控制函数', insertText: 'def control(sensor, dt):\n    error = sensor.line_error\n    ${1:turn = 0.5 * error}\n    return ${2:0.4} + turn, ${2:0.4} - turn\n', insertTextRules: S, range },
      { label: 'watch', kind: K.Function, detail: '加入变量监视', insertText: 'watch("${1:名称}", ${2:数值})', insertTextRules: S, range },
      { label: 'clamp', kind: K.Snippet, detail: '限幅', insertText: 'max(${1:-1.0}, min(${2:1.0}, ${3:value}))', insertTextRules: S, range },
      ...['sensor', 'track', 'params', 'global', 'return', 'print', 'abs', 'min', 'max', 'sum', 'len', 'range', 'enumerate', 'import math', 'import numpy as np'].map((label) => ({ label, kind: K.Keyword, insertText: label, range })),
    ] };
  },
});
monaco.languages.registerHoverProvider('python', {
  provideHover(model, pos) {
    const w = model.getWordAtPosition(pos);
    const h = w && FIELDS.find((q) => q[0] === w.word && /sensor\.$/.test(model.getLineContent(pos.lineNumber).slice(0, w.startColumn - 1)));
    return h ? { contents: [{ value: `**sensor.${h[0]}**　${h[1]}` }, { value: h[2] }] } : null;
  },
});
export { monaco };
