/*
 * config.h —— 按你的 Aura 机器人实际情况修改这里
 */
#pragma once

/* ====== WiFi ====== */
#define WIFI_SSID     "YOUR_WIFI_SSID"
#define WIFI_PASS     "YOUR_WIFI_PASSWORD"

/* ====== MQTT（公共 broker，网页端走同样的 room） ====== */
#define MQTT_HOST     "broker.emqx.io"
#define MQTT_PORT     8084          // WSS / WebSocket-TLS 端口
#define ROOM          "rb00000"     // 必须与网页「接入设置」里的房间号一致

/* ====== ESP32 引脚（按 Aura 实际板子改） ====== */
#define SS_PIN        5
#define RST_PIN       22
#define SCK_PIN       18
#define MISO_PIN      19
#define MOSI_PIN      23

#define PLAYER_PIN    26            // DIP 开关：接地=A，悬空=B
#define LED_STATUS    2             // 蓝：已连接
#define LED_OK        4             // 绿：发成功
#define LED_ERR       15            // 红：发失败
//#define BUZZER_PIN   13            // 可选蜂鸣器，注释掉则无声
