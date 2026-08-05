# 硬件机器人对接指南

计分台现在支持三种方式把实体机器人「获得卡牌」这件事实时同步到网页。

## 一、MQTT 方式（推荐）

网页使用 **MQTT over WebSocket** 连接公共 broker；实体硬件使用同一 broker 的 **TCP 端口** 发布消息，两边互通。

### 1. 配置网页

1. 打开计分台，点击顶部 **「机器人已连接」** 或右侧 **「接入设置」**。
2. 勾选 **启用机器人接入**、勾选 **通道 1 MQTT**。
3. 房间号保持默认或点击「随机」生成一个；保存。
4. 复制弹层里的主题，例如：
   ```
   dbcg/abcd3/card
   ```

### 2. 硬件侧发布示例

#### Arduino / ESP32 / ESP8266

```cpp
#include <WiFi.h>
#include <PubSubClient.h>

const char* ssid = "YOUR_WIFI";
const char* password = "YOUR_PASS";
const char* mqtt_server = "broker.emqx.io";
const int   mqtt_port = 1883;
const char* topic = "dbcg/abcd3/card";   // 替换为你的房间主题

WiFiClient espClient;
PubSubClient client(espClient);

int seq = 0;

void sendCard(const char* player, const char* cardId) {
  if (!client.connected()) reconnect();
  char payload[80];
  snprintf(payload, sizeof(payload),
           "{\"player\":\"%s\",\"card\":\"%s\",\"action\":\"draw\",\"seq\":%d}",
           player, cardId, ++seq);
  client.publish(topic, payload);
}

void setup() {
  Serial.begin(115200);
  WiFi.begin(ssid, password);
  while (WiFi.status() != WL_CONNECTED) delay(500);
  client.setServer(mqtt_server, mqtt_port);
  client.connect("robot_dbcg_" + String(random(0xffff), HEX));
}

void loop() {
  // 当 RFID/NFC 读到卡后调用
  // sendCard("A", "W3");   // A 玩家获得高级武器
}
```

#### Python（树莓派 / Jetson / 普通电脑）

```python
import paho.mqtt.client as mqtt
import json, random

broker = "broker.emqx.io"
topic = "dbcg/abcd3/card"
seq = random.randint(1, 100000)

c = mqtt.Client()
c.connect(broker, 1883, 60)
c.loop_start()

def send_card(player, card_id, action="draw"):
    global seq
    seq += 1
    c.publish(topic, json.dumps({"player": player, "card": card_id, "action": action, "seq": seq}))

# 例：机器人把中级武器发到 B 玩家手牌
send_card("B", "W2")
```

### 3. 消息格式

| 字段 | 类型 | 说明 |
|---|---|---|
| `player` | string | `A` 或 `B` |
| `card` | string | 卡牌编号或别名（见下表） |
| `action` | string | `draw` 加入手牌、`play` 立即打出、`discard` 弃置 |
| `seq` | int | 可选，用于去重，强烈建议硬件递增发送 |

### 4. 简化纯文本格式

如果硬件不方便发 JSON，也可直接发布字符串：

```
A:W3
B:HL
A:W2:play
```

格式：`玩家:卡牌编号[:动作]`，省略动作默认为 `draw`。

---

## 二、HTTP 轮询方式

适合已有 Web API 的机器人或摄像头/识别后端。

1. 在「接入设置」里勾选 **HTTP 轮询**，填入端点地址，例如：
   ```
   https://your-robot-api.com/latest-card
   ```
2. 端点需返回 JSON 并允许跨域（CORS）。例如：
   ```json
   { "player": "A", "card": "SH", "seq": 12 }
   ```
3. 由于本站部署在 HTTPS，HTTP 端点会被浏览器拦截，**请确保机器人后端也是 HTTPS**。

---

## 三、链接直投（免配置、免 MQTT）

机器人只要能访问一次 URL，就能把卡直接投进网页：

```
https://yw-iris.github.io/dual-base-scoreboard/?player=A&card=W3
```

只要网页当前打开，本地就会收到这张卡并显示在手牌区。

---

## 四、状态回传

网页每发生一次状态变化，会把当前战况发布到主题：

```
dbcg/{room}/state
```

示例内容：

```json
{
  "turn": 1,
  "active": "A",
  "over": false,
  "A": {"robot": 50, "base": 70, "shield": 0, "hand": 2},
  "B": {"robot": 16, "base": 40, "shield": 0, "hand": 3}
}
```

机器人可以订阅这个主题，用于在实体设备上显示血量、灯光效果等。

---

## 五、卡牌编号对照表

| 编号 | 名称 | 类型 | 硬件可发 |
|---|---|---|---|
| W1 | 初级武器 | 进攻卡 | `W1` / `weapon1` |
| W2 | 中级武器 | 进攻卡 | `W2` / `weapon2` |
| W3 | 高级武器 | 进攻卡 | `W3` / `weapon3` / `高级武器` |
| HL | 回血卡 | 续航卡 | `HL` / `回血卡` |
| TR | 路径陷阱 | 控制卡 | `TR` / `trap` |
| BX | 战场盲盒 | 概率卡 | `BX` / `box` / `盲盒` |
| SH | 临时屏障 | 防御卡 | `SH` / `shield` |
| IM | 绝境免伤 | 防御卡 | `IM` / `immune` |
| WF | 武器失灵 | 干扰卡 | `WF` / `weaponFail` |
| RL | 资源封锁 | 干扰卡 | `RL` / `lock` |
| IN | 情报调遣 | 过牌卡 | `IN` / `intel` |
| RC | 废料回收 | 过牌卡 | `RC` / `recycle` |
| OL | 弹药超载 | 诡计卡 | `OL` / `overload` |
| FT | 路径加固 | 诡计卡 | `FT` / `fortify` |
| DC | 诱饵替身 | 诡计卡 | `DC` / `decoy` |
| CP | 卡牌复制 | 诡计卡 | `CP` / `copy` |
| BF | 代偿缓冲 | 稀有卡 | `BF` / `buffer` |
| RW | 回合回溯 | 稀有卡 | `RW` / `rewind` |

---

## 六、常见问题

| 问题 | 排查方向 |
|---|---|
| 网页显示「未连接」 | 检查是否启用了机器人接入；房间号是否一致；MQTT broker 是否可达。 |
| 发了卡网页没收到 | 确认主题拼写完全一致（`dbcg/{room}/card`）；确认带了 `seq` 且没有重复；检查浏览器 Console 报错。 |
| HTTP 轮询报错 | 确认端点是 HTTPS；确认响应头有 `Access-Control-Allow-Origin: *` 或当前域名。 |
| 硬件在局域网内，网页在公网 | 优先用 MQTT 方式（不需要硬件有公网 IP）；或把计分台部署到同一局域网。 |

---

## 七、完整 Arduino 示例

见仓库内 `examples/robot-send-card/robot-send-card.ino`。
