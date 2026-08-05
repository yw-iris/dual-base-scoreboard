# Aura 机器人发卡固件 · 使用说明

把实体机器人读到的 RFID 卡，实时发到网页计分台。硬件：**ESP32 + RC522**，网络：**公网 MQTT**。

## 一、接线（ESP32 DevKit）

| RC522 | ESP32 |    | 功能 | ESP32 引脚 |
|---|---|---|---|---|
| SDA/SS | GPIO 5 |    | 玩家切换 DIP | GPIO 26（接地=A，悬空=B） |
| SCK | GPIO 18 |    | 状态 LED 蓝 | GPIO 2 |
| MOSI | GPIO 23 |    | 发卡成功 LED 绿 | GPIO 4 |
| MISO | GPIO 19 |    | 发卡失败 LED 红 | GPIO 15 |
| RST | GPIO 22 |    | 蜂鸣器（可选） | GPIO 13 |
| 3.3V / GND | 3.3V / GND |    | | |

> Aura 若用别的引脚，改 `config.h` 即可，固件逻辑不动。

## 二、安装依赖（Arduino IDE）

1. 开发板管理器安装 **ESP32** 板支持包。
2. 库管理器安装：
   - `PubSubClient`（MQTT）
   - `MFRC522`（RC522 驱动）
3. WiFi / `WiFiClientSecure` 属于 ESP32 自带，无需额外安装。

## 三、烧录步骤

1. 改 `config.h`：填 `WIFI_SSID`、`WIFI_PASS`，并把 `ROOM` 设成一个你喜欢的房间号（如 `"rbaura01"`）。
2. **先烧 `scan_uid.ino`**，打开串口监视器（115200），依次刷每张卡，记录打印出的 `RFID UID=XXXXXXXX`。
3. 把每个 UID 填进 `rfid_map.h` 的 `uid` 字段，并对应正确的 `cardId`（卡表见文件顶部注释）。保持按字母序排列。
4. 烧 `aura_robot.ino`。
5. 网页端：右上「接入设置」→ 启用 + MQTT → 房间号填**同一个** `ROOM` → 保存。

## 四、运行表现

- 蓝灯常亮 = 已连上 MQTT。
- 刷一张卡：绿灯闪 + 蜂鸣一声 = 发送成功，网页该玩家手牌区立刻多出一张卡。
- 红灯闪 = 发送失败（检查 WiFi / 房间号 / broker 连通性）。
- 卡面显示在网页后，**玩家点击「打出」**即按规则自动结算。机器人只负责“发牌”，不直接控制胜负结算，避免规则重复实现。

## 五、数据流向

```
[刷 RFID 卡] → ESP32(aura_robot.ino)
   → MQTT(WSS 8084) → broker.emqx.io
   → 网页计分台(link.js) → 手牌区渲染
   → 玩家点「打出」→ 规则结算(dealDamage / playCard)
   → 状态变化回传 dbcg/{room}/state (可选订阅)
```

## 六、常见问题

| 现象 | 排查 |
|---|---|
| 串口无 UID 打印 | 检查 RC522 接线、SPI 引脚、卡是否 proximity 够近 |
| 连不上 WiFi | SSID/密码、2.4G 网络（ESP32 不支持 5G） |
| MQTT 连不上 | `MQTT_PORT` 必须是 8084（WSS）；确认能访问公网 |
| 网页收不到卡 | 房间号两边不一致；或 `seq` 重复使用导致去重误判 |
| 卡不识别 | UID 未登记 → 默认发 W1，去 rfid_map.h 补映射 |

## 七、离线 / 局域网模式（可选）

若网络不便连公网，可把网页部署在本机或树莓派，机器人改连局域网 broker（如 mosquitto，`mqtt://局域网IP:1883`），`MQTT_PORT` 改回 1883，`net.setInsecure()` 可换正式证书。网页端「接入设置 → HTTP 轮询」也支持本地 API 拉取。
