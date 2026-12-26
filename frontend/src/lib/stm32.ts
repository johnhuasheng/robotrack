/** 导出 STM32 HAL 风格的 C 工程模板。算法与参数来自当前小车，标有【需适配】的位置必须按实际电路修改。 */
import { algoById, grayLayout, type CarConfig, type Track } from '../core';

export const C_ALGOS = ['bang', 'weighted', 'pd', 'pid', 'cascade'] as const;
export type CAlgo = (typeof C_ALGOS)[number];
const f = (v: number) => { const s = String(Math.round(v * 1e6) / 1e6); return `${/[.e]/.test(s) ? s : `${s}.0`}f`; };

export function stm32Files(car: CarConfig, algo: CAlgo, track: Track, userCode = ''): Record<string, string> {
  const a = algoById(algo)!;
  const p = { ...Object.fromEntries(a.params.map((q) => [q.key, q.def])), ...(car.algo === algo ? car.params : {}) };
  const g = car.sensors.gray;
  const v = car.vehicle;
  const pos = grayLayout(g).map(([, y]) => -y);
  const half = Math.max(...pos.map(Math.abs));
  const head = (t: string) => `/**\n * ${t}\n * 由 RoboTrack 导出。算法：${a.name}；小车：${car.name}；赛道：${track.name}\n * 标有【需适配】的位置请按实际电路与 CubeMX 配置修改。\n */\n`;
  const ki = p.ki ?? 0;
  const kd = p.kd ?? 0;
  const config = `${head('参数配置')}#ifndef ROBOTRACK_CONFIG_H
#define ROBOTRACK_CONFIG_H

/* 控制周期 */
#define CTRL_DT            ${f(p.period ?? 0.01)}   /* 秒，定时器中断周期须与此一致 */
#define SPEED_DT           0.005f   /* 轮速环周期，秒 */

/* 车体与传动，取自仿真车型，【需适配】按实车测量 */
#define TRACK_WIDTH        ${f(v.trackWidth)}   /* 轮距，米 */
#define WHEEL_RADIUS       ${f(v.wheelRadius)}   /* 车轮半径，米 */
#define ENCODER_CPR        ${Math.round(car.sensors.encoder.cpr)}   /* 车轮每转脉冲数（含减速比与倍频） */
#define PWM_MAX            1000   /* 【需适配】等于定时器 ARR + 1 */

/* 灰度阵列：探头横向位置归一化到 -1（最左）至 1（最右） */
#define GRAY_COUNT         ${g.count}
#define GRAY_POS           { ${pos.map((q) => f(q / half)).join(', ')} }
#define LINE_IS_DARK       ${track.invert ? 0 : 1}

/* 控制参数 */
#define BASE_SPEED         ${f(p.speed)}   /* m/s */
#define SLOW_GAIN          ${f(p.slow ?? 0.5)}   /* 偏差越大越减速 */
${algo === 'bang' ? `#define TURN_SMALL         ${f(p.small)}\n#define TURN_BIG           ${f(p.big)}` : `#define LINE_KP            ${f(p.kp)}\n#define LINE_KI            ${f(ki)}\n#define LINE_KD            ${f(kd)}\n#define LINE_I_LIMIT       ${f(p.iLimit ?? 0.15)}\n#define LINE_D_TAU         ${f(p.dTau ?? 0.01)}`}
${algo === 'cascade' ? `#define GYRO_KP            ${f(p.kpw)}\n#define GYRO_KI            ${f(p.kiw)}\n#define W_MAX              ${f(p.wMax ?? 9)}   /* 目标角速度上限 rad/s */\n` : ''}#define TURN_MAX           ${f(p.outMax ?? 0.5)}   /* 差速上限 m/s */
#define SEARCH_TURN        ${f(((p.search ?? 3) * v.trackWidth) / 2)}   /* 丢线后原地搜索的轮速 */

/* 轮速环，【需适配】电机不同需要重新整定 */
#define WHEEL_KP           900.0f
#define WHEEL_KI           6000.0f
#define WHEEL_KFF          ${f(Math.round(1000 / ((v.wheelRadius * v.motorRpm * 2 * Math.PI) / 60 / v.gearRatio)))}   /* 前馈：PWM / (m/s)，由空载转速估算 */

#endif
`;
  const pidH = `${head('PID 控制器')}#ifndef PID_H
#define PID_H

typedef struct {
    float kp, ki, kd;
    float i_limit;      /* 积分项输出限幅 */
    float out_max;
    float d_tau;        /* 微分低通时间常数 */
    float integral, last_error, d_filtered;
    unsigned char started;
} Pid_t;

void  Pid_Reset(Pid_t *pid);
float Pid_Update(Pid_t *pid, float error, float dt);
float Clampf(float x, float lo, float hi);

#endif
`;
  const pidC = `${head('PID 控制器')}#include "pid.h"

float Clampf(float x, float lo, float hi)
{
    return x < lo ? lo : (x > hi ? hi : x);
}

void Pid_Reset(Pid_t *pid)
{
    pid->integral = 0.0f;
    pid->last_error = 0.0f;
    pid->d_filtered = 0.0f;
    pid->started = 0;
}

float Pid_Update(Pid_t *pid, float error, float dt)
{
    float p, raw, d, u;

    if (!pid->started) {            /* 首次调用避免微分冲击 */
        pid->last_error = error;
        pid->started = 1;
    }
    p = pid->kp * error;
    raw = (error - pid->last_error) / dt;
    pid->d_filtered += (raw - pid->d_filtered) * dt / (pid->d_tau + dt);
    pid->last_error = error;
    d = pid->kd * pid->d_filtered;

    /* 条件积分抗饱和：输出饱和且误差同向时停止积分 */
    u = p + pid->integral + d;
    if ((u < pid->out_max && u > -pid->out_max) || (u * error < 0.0f)) {
        pid->integral = Clampf(pid->integral + pid->ki * error * dt, -pid->i_limit, pid->i_limit);
    }
    return Clampf(p + pid->integral + d, -pid->out_max, pid->out_max);
}
`;
  const lineH = `${head('寻迹控制')}#ifndef LINE_CTRL_H
#define LINE_CTRL_H

void LineCtrl_Init(void);
/* gray：各路归一化灰度 0（黑）至 1（白）；gyro_z：角速度 rad/s，左转为正 */
void LineCtrl_Update(const float *gray, float gyro_z, float *left, float *right);
float LineCtrl_Error(void);

#endif
`;
  const calc = {
    bang: `    if (error > -0.18f && error < 0.18f)      turn = 0.0f;
    else if (error > -0.6f && error < 0.6f)   turn = error > 0.0f ? TURN_SMALL : -TURN_SMALL;
    else                                      turn = error > 0.0f ? TURN_BIG : -TURN_BIG;`,
    weighted: '    turn = Pid_Update(&s_line, error, CTRL_DT);     /* Ki、Kd 为 0，即比例控制 */',
    pd: '    turn = Pid_Update(&s_line, error, CTRL_DT);     /* Ki 为 0，即 PD */',
    pid: '    turn = Pid_Update(&s_line, error, CTRL_DT);',
    cascade: `    /* 外环：线偏差 -> 目标角速度（线在右侧时需要右转，角速度为负） */
    w_ref = -Pid_Update(&s_line, error, CTRL_DT);
    /* 内环：角速度误差 -> 差速，带前馈 */
    turn = -w_ref * TRACK_WIDTH * 0.5f - Pid_Update(&s_gyro, w_ref - gyro_z, CTRL_DT);`,
  }[algo];
  const lineC = `${head('寻迹控制')}#include "line_ctrl.h"
#include "config.h"
#include "pid.h"

static const float s_pos[GRAY_COUNT] = GRAY_POS;
static float s_error;
${algo === 'bang' ? '' : `static Pid_t s_line = { LINE_KP, LINE_KI, LINE_KD, LINE_I_LIMIT, ${algo === 'cascade' ? 'W_MAX' : 'TURN_MAX'}, LINE_D_TAU, 0, 0, 0, 0 };\n`}${algo === 'cascade' ? 'static Pid_t s_gyro = { GYRO_KP, GYRO_KI, 0.0f, 0.3f, TURN_MAX, 0.01f, 0, 0, 0, 0 };\n' : ''}
void LineCtrl_Init(void)
{
    s_error = 0.0f;
${algo === 'bang' ? '' : '    Pid_Reset(&s_line);\n'}${algo === 'cascade' ? '    Pid_Reset(&s_gyro);\n' : ''}}

float LineCtrl_Error(void) { return s_error; }

/* 加权平均求线位置；没有看到线时返回 0 */
static int FindLine(const float *gray, float *error)
{
    float sum = 0.0f, moment = 0.0f;
    int i;

    for (i = 0; i < GRAY_COUNT; i++) {
        float w = LINE_IS_DARK ? 1.0f - gray[i] : gray[i];
        if (w < 0.2f) w = 0.0f;
        sum += w;
        moment += w * s_pos[i];
    }
    if (sum < 0.4f) return 0;
    *error = moment / sum;
    return 1;
}

void LineCtrl_Update(const float *gray, float gyro_z, float *left, float *right)
{
    float error, turn, speed, mag;
${algo === 'cascade' ? '    float w_ref;\n' : '    (void)gyro_z;\n'}
    if (!FindLine(gray, &error)) {
        /* 丢线：朝最后看到线的一侧原地转动 */
        turn = s_error >= 0.0f ? SEARCH_TURN : -SEARCH_TURN;
        *left = turn;
        *right = -turn;
        return;
    }
    s_error = error;
${calc}
    turn = Clampf(turn, -TURN_MAX, TURN_MAX);
    mag = error < 0.0f ? -error : error;
    speed = BASE_SPEED * (1.0f - SLOW_GAIN * Clampf(mag, 0.0f, 1.0f));
    *left = speed + turn;
    *right = speed - turn;
}
`;
  const bspH = `${head('板级接口')}#ifndef BSP_H
#define BSP_H

#include "main.h"      /* CubeMX 生成，含芯片系列 HAL 头文件与引脚宏 */

void  Bsp_Init(void);
void  Bsp_ReadGray(float *gray);
float Bsp_ReadGyroZ(void);
/* 返回自上次调用以来的轮速 m/s */
void  Bsp_ReadWheelSpeed(float dt, float *left, float *right);
/* duty：-PWM_MAX 至 PWM_MAX */
void  Bsp_SetMotor(int left, int right);

#endif
`;
  const bspC = `${head('板级接口：本文件全部内容【需适配】')}#include "bsp.h"
#include "config.h"

/* 【需适配】外设句柄，名称以 CubeMX 生成的为准 */
extern ADC_HandleTypeDef hadc1;     /* 灰度：扫描模式 + DMA，${g.count} 个通道，从左到右排列 */
extern TIM_HandleTypeDef htim1;     /* 电机 PWM：CH1 左，CH2 右 */
extern TIM_HandleTypeDef htim3;     /* 左编码器：Encoder Mode，TI1 与 TI2 四倍频 */
extern TIM_HandleTypeDef htim4;     /* 右编码器 */

static uint16_t s_adc[GRAY_COUNT];

/* 【需适配】黑白标定：把每一路分别放在白底和黑线上记录 ADC 值 */
static const uint16_t s_white[GRAY_COUNT] = { ${new Array(g.count).fill('3200').join(', ')} };
static const uint16_t s_black[GRAY_COUNT] = { ${new Array(g.count).fill('600').join(', ')} };

void Bsp_Init(void)
{
    HAL_ADC_Start_DMA(&hadc1, (uint32_t *)s_adc, GRAY_COUNT);
    HAL_TIM_PWM_Start(&htim1, TIM_CHANNEL_1);
    HAL_TIM_PWM_Start(&htim1, TIM_CHANNEL_2);
    HAL_TIM_Encoder_Start(&htim3, TIM_CHANNEL_ALL);
    HAL_TIM_Encoder_Start(&htim4, TIM_CHANNEL_ALL);
    /* 【需适配】在此初始化陀螺仪（例如通过 I2C 或 SPI）并完成零偏校准 */
}

void Bsp_ReadGray(float *gray)
{
    int i;
    for (i = 0; i < GRAY_COUNT; i++) {
        float x = ((float)s_adc[i] - (float)s_black[i]) / ((float)s_white[i] - (float)s_black[i]);
        gray[i] = x < 0.0f ? 0.0f : (x > 1.0f ? 1.0f : x);
    }
}

float Bsp_ReadGyroZ(void)
{
    /* 【需适配】返回去零偏后的角速度 rad/s，俯视逆时针（左转）为正 */
    return 0.0f;
}

void Bsp_ReadWheelSpeed(float dt, float *left, float *right)
{
    static uint16_t last_l, last_r;
    uint16_t l = (uint16_t)__HAL_TIM_GET_COUNTER(&htim3);
    uint16_t r = (uint16_t)__HAL_TIM_GET_COUNTER(&htim4);
    const float k = 2.0f * 3.1415926f * WHEEL_RADIUS / (float)ENCODER_CPR / dt;

    /* 16 位差值自动处理计数器回绕；【需适配】方向相反时取负 */
    *left = (float)(int16_t)(l - last_l) * k;
    *right = (float)(int16_t)(r - last_r) * k;
    last_l = l;
    last_r = r;
}

static void SetOne(uint32_t ch, GPIO_TypeDef *port, uint16_t in1, uint16_t in2, int duty)
{
    /* TB6612 类驱动：IN1/IN2 决定方向，PWM 决定占空比 */
    HAL_GPIO_WritePin(port, in1, duty >= 0 ? GPIO_PIN_SET : GPIO_PIN_RESET);
    HAL_GPIO_WritePin(port, in2, duty >= 0 ? GPIO_PIN_RESET : GPIO_PIN_SET);
    __HAL_TIM_SET_COMPARE(&htim1, ch, (uint32_t)(duty >= 0 ? duty : -duty));
}

void Bsp_SetMotor(int left, int right)
{
    /* 【需适配】引脚按原理图修改 */
    SetOne(TIM_CHANNEL_1, GPIOB, GPIO_PIN_12, GPIO_PIN_13, left);
    SetOne(TIM_CHANNEL_2, GPIOB, GPIO_PIN_14, GPIO_PIN_15, right);
}
`;
  const appC = `${head('应用层：在 main.c 中调用')}#include "app.h"
#include "bsp.h"
#include "config.h"
#include "line_ctrl.h"
#include "pid.h"

static Pid_t s_left  = { WHEEL_KP, WHEEL_KI, 0.0f, PWM_MAX, PWM_MAX, 0.0f, 0, 0, 0, 0 };
static Pid_t s_right = { WHEEL_KP, WHEEL_KI, 0.0f, PWM_MAX, PWM_MAX, 0.0f, 0, 0, 0, 0 };
static volatile float s_ref_l, s_ref_r;
static volatile uint8_t s_run;

void App_Init(void)
{
    Bsp_Init();
    LineCtrl_Init();
}

void App_Start(void) { Pid_Reset(&s_left); Pid_Reset(&s_right); LineCtrl_Init(); s_run = 1; }
void App_Stop(void)  { s_run = 0; Bsp_SetMotor(0, 0); }

/* 在 SPEED_DT（5 ms）定时器中断里调用 */
void App_Tick(void)
{
    static uint8_t div;
    float gray[GRAY_COUNT], vl, vr, l, r;

    Bsp_ReadWheelSpeed(SPEED_DT, &vl, &vr);
    if (!s_run) return;

    if (++div >= (uint8_t)(CTRL_DT / SPEED_DT + 0.5f)) {
        div = 0;
        Bsp_ReadGray(gray);
        LineCtrl_Update(gray, Bsp_ReadGyroZ(), &l, &r);
        s_ref_l = l;
        s_ref_r = r;
    }
    l = WHEEL_KFF * s_ref_l + Pid_Update(&s_left, s_ref_l - vl, SPEED_DT);
    r = WHEEL_KFF * s_ref_r + Pid_Update(&s_right, s_ref_r - vr, SPEED_DT);
    Bsp_SetMotor((int)Clampf(l, -PWM_MAX, PWM_MAX), (int)Clampf(r, -PWM_MAX, PWM_MAX));
}
`;
  const appH = `${head('应用层')}#ifndef APP_H
#define APP_H

void App_Init(void);
void App_Start(void);
void App_Stop(void);
void App_Tick(void);

#endif
`;
  const readme = `RoboTrack 导出的 STM32 HAL 模板
================================
算法：${a.name}

一、使用步骤
1. 用 CubeMX 新建工程，配置：
   - ADC1：${g.count} 个通道，扫描模式，DMA 循环传输（灰度阵列，从左到右）
   - TIM1：CH1、CH2 输出 PWM，ARR = 999
   - TIM3、TIM4：编码器模式，TI1 与 TI2
   - TIM6（或任意基本定时器）：5 ms 更新中断
2. 把 Core/Inc 与 Core/Src 下的文件复制到工程中。
3. 在 main.c 中加入：
       #include "app.h"
       App_Init();  HAL_TIM_Base_Start_IT(&htim6);  App_Start();
   在 HAL_TIM_PeriodElapsedCallback 中判断 TIM6 后调用 App_Tick();

二、必须自行适配的部分
- bsp.c 全部内容：引脚、外设句柄、电机方向、编码器方向、灰度黑白标定、陀螺仪读取
- config.h 中的车体尺寸、编码器脉冲数、PWM_MAX
- 轮速环参数 WHEEL_KP / WHEEL_KI / WHEEL_KFF 与实际电机有关，需要重新整定

三、说明
- 控制参数来自仿真，实车的摩擦、延迟与传感器特性不同，请先降低 BASE_SPEED 再逐步提高。
- 模板处理了循线与丢线搜索。仿真内置检测器中的路口、直角和岔路判断没有包含在内。
- 本模板未在真实单片机上运行过。首次上电请架空车轮。
${userCode ? '- 自定义 Python 程序不会自动翻译，原文附在 python_reference.py 供对照移植。\n' : ''}`;
  return {
    'README.txt': readme, 'Core/Inc/config.h': config, 'Core/Inc/pid.h': pidH, 'Core/Src/pid.c': pidC, 'Core/Inc/line_ctrl.h': lineH, 'Core/Src/line_ctrl.c': lineC,
    'Core/Inc/bsp.h': bspH, 'Core/Src/bsp.c': bspC, 'Core/Inc/app.h': appH, 'Core/Src/app.c': appC, ...(userCode ? { 'python_reference.py': userCode } : {}),
  };
}

/** 生成不压缩的 ZIP */
export function zip(files: Record<string, string | Uint8Array>): Uint8Array {
  const enc = new TextEncoder();
  const tbl = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = tbl[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const parts: Uint8Array[] = [];
  const dir: Uint8Array[] = [];
  let off = 0;
  for (const [name, body] of Object.entries(files)) {
    const n = enc.encode(name);
    const b = typeof body === 'string' ? enc.encode(body) : body;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 0x21, true);
    h.setUint32(14, crc(b), true); h.setUint32(18, b.length, true); h.setUint32(22, b.length, true); h.setUint16(26, n.length, true);
    const d = new DataView(new ArrayBuffer(46));
    d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x800, true); d.setUint16(14, 0x21, true);
    d.setUint32(16, crc(b), true); d.setUint32(20, b.length, true); d.setUint32(24, b.length, true); d.setUint16(28, n.length, true); d.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), n, b);
    dir.push(new Uint8Array(d.buffer), n);
    off += 30 + n.length + b.length;
  }
  const dl = dir.reduce((s, q) => s + q.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  const cnt = Object.keys(files).length;
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, cnt, true); e.setUint16(10, cnt, true); e.setUint32(12, dl, true); e.setUint32(16, off, true);
  const all = [...parts, ...dir, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((s, q) => s + q.length, 0));
  let o = 0;
  for (const q of all) { out.set(q, o); o += q.length; }
  return out;
}
