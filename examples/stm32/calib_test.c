/**
 * 实车测量用的测试程序：空转测速与落地起步记录。
 * 配合 RoboTrack 导出的 STM32 模板使用，测量方法见 docs/实车测量.md。
 *
 * 用法：
 *   1. 把本文件加入工程，先完成 bsp.c 中的【需适配】项，并把 printf 重定向到串口。
 *   2. 在 main() 中 App_Init() 之后调用 Calib_SpinTest() 或 Calib_StepTest()，每次只调用一个。
 *      不要调用 App_Start()，否则轮速环会同时控制电机。
 *   3. 把串口输出保存为文本文件。
 */
#include <stdio.h>
#include "main.h"
#include "bsp.h"
#include "config.h"

extern TIM_HandleTypeDef htim3; /* 左编码器，【需适配】与 bsp.c 一致 */
extern TIM_HandleTypeDef htim4; /* 右编码器 */

/* 【需适配】小车前进时计数减少的一侧改为 -1 */
#define SIGN_L 1
#define SIGN_R 1

#define STEP_MS   5
#define STEP_PRE  10    /* 起步前记录的行数 */
#define STEP_ON   200   /* 通电 200 行，即 1 秒 */
#define STEP_ROWS (STEP_PRE + STEP_ON)
#define STEP_DUTY 60    /* 百分比 */

static int32_t s_l, s_r;
static uint16_t s_last_l, s_last_r;
static int32_t s_log[STEP_ROWS][2];

static void Count_Reset(void)
{
    s_last_l = (uint16_t)__HAL_TIM_GET_COUNTER(&htim3);
    s_last_r = (uint16_t)__HAL_TIM_GET_COUNTER(&htim4);
    s_l = s_r = 0;
}

static void Count_Update(void)
{
    uint16_t l = (uint16_t)__HAL_TIM_GET_COUNTER(&htim3);
    uint16_t r = (uint16_t)__HAL_TIM_GET_COUNTER(&htim4);
    s_l += SIGN_L * (int16_t)(uint16_t)(l - s_last_l);
    s_r += SIGN_R * (int16_t)(uint16_t)(r - s_last_r);
    s_last_l = l;
    s_last_r = r;
}

/* 等待 ms 毫秒，期间持续累计编码器，避免 16 位计数器回绕 */
static void Wait(uint32_t ms)
{
    uint32_t t0 = HAL_GetTick();
    while (HAL_GetTick() - t0 < ms) Count_Update();
}

/* 空转测速：先把小车架起来，让驱动轮离地 */
void Calib_SpinTest(void)
{
    int d;
    Wait(3000);
    printf("duty,left_rpm,right_rpm\r\n");
    for (d = 20; d <= 100; d += 20) {
        Bsp_SetMotor(d * PWM_MAX / 100, d * PWM_MAX / 100);
        Wait(1500);
        Count_Reset();
        Wait(2000);     /* 此时用万用表读电池电压 */
        printf("%d,%ld,%ld\r\n", d, (long)(s_l * 30 / ENCODER_CPR), (long)(s_r * 30 / ENCODER_CPR));
        Wait(3000);     /* 留出记录电压的时间 */
    }
    Bsp_SetMotor(0, 0);
}

/* 落地起步：小车前方留出至少 3 米空地，通电后等待 5 秒自动起步，行驶 1 秒后停车 */
void Calib_StepTest(void)
{
    int i;
    uint32_t t0;
    Wait(5000);
    Count_Reset();
    t0 = HAL_GetTick();
    for (i = 0; i < STEP_ROWS; i++) {
        while (HAL_GetTick() - t0 < (uint32_t)(i * STEP_MS)) { }
        Count_Update();
        s_log[i][0] = s_l;
        s_log[i][1] = s_r;
        if (i == STEP_PRE) Bsp_SetMotor(STEP_DUTY * PWM_MAX / 100, STEP_DUTY * PWM_MAX / 100);
    }
    Bsp_SetMotor(0, 0);
    Wait(8000);         /* 留出接上串口线的时间 */
    printf("ms,duty_l,duty_r,enc_l,enc_r\r\n");
    for (i = 0; i < STEP_ROWS; i++) {
        int d = i >= STEP_PRE ? STEP_DUTY : 0;
        printf("%d,%d,%d,%ld,%ld\r\n", i * STEP_MS, d, d, (long)s_log[i][0], (long)s_log[i][1]);
    }
}
