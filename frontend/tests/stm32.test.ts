import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinTrack, makeCar } from '../src/core';
import { C_ALGOS, stm32Files, zip } from '../src/lib/stm32';

const root = resolve(import.meta.dirname, '../..');
const py = (process.platform === 'win32' ? ['runtime/python.exe', '.venv/Scripts/python.exe'] : ['.venv/bin/python']).map((q) => join(root, q)).find(existsSync) ?? '';
const gcc = spawnSync('gcc', ['--version']).status === 0;
/** 仅用于语法检查的 HAL 桩 */
const HAL = `#include <stdint.h>
typedef struct {int a;} ADC_HandleTypeDef, TIM_HandleTypeDef, GPIO_TypeDef;
typedef enum {GPIO_PIN_RESET, GPIO_PIN_SET} GPIO_PinState;
extern GPIO_TypeDef gpiob;
#define GPIOB (&gpiob)
#define GPIO_PIN_12 1
#define GPIO_PIN_13 2
#define GPIO_PIN_14 4
#define GPIO_PIN_15 8
#define TIM_CHANNEL_1 0
#define TIM_CHANNEL_2 4
#define TIM_CHANNEL_ALL 60
int HAL_ADC_Start_DMA(ADC_HandleTypeDef*, uint32_t*, uint32_t); int HAL_TIM_PWM_Start(TIM_HandleTypeDef*, uint32_t); int HAL_TIM_Encoder_Start(TIM_HandleTypeDef*, uint32_t);
void HAL_GPIO_WritePin(GPIO_TypeDef*, uint16_t, GPIO_PinState);
#define __HAL_TIM_GET_COUNTER(h) ((void)(h), 0u)
#define __HAL_TIM_SET_COMPARE(h, c, v) ((void)(h), (void)(c), (void)(v))
`;
const MAIN = `#include <stdio.h>
#include "line_ctrl.h"
int main(void){ float r[8]={1,1,1,1,1,0,1,1}, l[8]={1,1,0,1,1,1,1,1}, n[8]={1,1,1,1,1,1,1,1}, a, b; int i;
 LineCtrl_Init(); for(i=0;i<5;i++) LineCtrl_Update(r,0,&a,&b); printf("%f %f\\n",a,b);
 LineCtrl_Update(n,0,&a,&b); printf("%f %f\\n",a,b);
 LineCtrl_Init(); for(i=0;i<5;i++) LineCtrl_Update(l,0,&a,&b); printf("%f %f\\n",a,b); return 0; }`;
describe('STM32 模板', () => {
  it.each(C_ALGOS)('%s 能以 C99 严格模式编译，转向方向正确', (a) => {
    const t = builtinTrack('rounded')!;
    const f = stm32Files(makeCar('c', '一号车', 'diff2', a, t), a, t, 'def control(s, dt): ...');
    expect(Object.values(f).join('')).not.toMatch(/undefined|NaN/);
    expect(f['Core/Src/bsp.c']).toContain('【需适配】');
    if (!gcc) return;
    const d = mkdtempSync(join(tmpdir(), 'rt-'));
    for (const [n, s] of Object.entries({ ...f, 'Core/Inc/main.h': HAL, 'test.c': MAIN })) { mkdirSync(dirname(join(d, n)), { recursive: true }); writeFileSync(join(d, n), s); }
    const src = (...n: string[]) => n.map((q) => join(d, 'Core/Src', q));
    const flags = ['-std=c99', '-Wall', '-Wextra', '-Werror', `-I${join(d, 'Core/Inc')}`];
    for (const s of src('app.c', 'bsp.c')) execFileSync('gcc', [...flags, '-c', s, '-o', join(d, 'x.o')]);
    execFileSync('gcc', [...flags, join(d, 'test.c'), ...src('line_ctrl.c', 'pid.c'), '-o', join(d, 't')]);
    const [r, lost, l] = execFileSync(join(d, 't')).toString().trim().split('\n').map((q) => q.split(' ').map(Number));
    expect(r[0]).toBeGreaterThan(r[1]); // 线在右侧应右转：左轮更快
    expect(lost[0]).toBeGreaterThan(lost[1]); // 丢线后继续向右搜索
    expect(l[0]).toBeLessThan(l[1]);
  });
  it.skipIf(!py)('ZIP 可被标准工具解压', () => {
    const d = mkdtempSync(join(tmpdir(), 'rt-'));
    writeFileSync(join(d, 'a.zip'), zip({ '说明.txt': '内容', 'b/c.h': '#x' }));
    const r = spawnSync(py, ['-X', 'utf8', '-c', `import zipfile;z=zipfile.ZipFile(r"${join(d, 'a.zip')}");assert z.testzip() is None;print(z.read("说明.txt").decode())`]);
    expect(r.stdout.toString().trim()).toBe('内容');
  });
});
