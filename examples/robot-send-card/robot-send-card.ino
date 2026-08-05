// 双基地联动 · 实体机器人发卡示例（ESP32 / ESP8266 + MQTT）
// 功能：通过 RFID/NFC 读到卡牌后，把卡牌编号发送给网页计分台

#include <WiFi.h>
#include <PubSubClient.h>

// ====== 修改这里 ======
const char* ssid = "YOUR_WIFI_SSID";
const char* password = "YOUR_WIFI_PASSWORD";
const char* mqtt_server = "broker.emqx.io";
const int mqtt_port = 1883;
const char* room = "rb00000";                 // 与网页端一致
const char* robot_id = "robotA";              // 硬件标识

const char* topic = "dbcg/rb00000/card";       // 主题格式：dbcg/{room}/card
// ======================

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);
unsigned long lastMsg = 0;
int seq = 0;

void setup_wifi() {
  delay(10);
  Serial.println();
  Serial.print("Connecting to ");
  Serial.println(ssid);
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWiFi connected");
}

void reconnect() {
  while (!mqtt.connected()) {
    String clientId = "dbcg_";
    clientId += String(random(0xffff), HEX);
    if (mqtt.connect(clientId.c_str())) {
      Serial.println("MQTT connected");
    } else {
      delay(2000);
    }
  }
}

// 发送卡牌到手牌区
void sendDraw(const char* player, const char* cardId) {
  char payload[128];
  snprintf(payload, sizeof(payload),
           "{\"player\":\"%s\",\"card\":\"%s\",\"action\":\"draw\",\"seq\":%d}",
           player, cardId, ++seq);
  mqtt.publish(topic, payload);
  Serial.printf("Sent: %s\n", payload);
}

// 发送卡牌并立即打出
void sendPlay(const char* player, const char* cardId) {
  char payload[128];
  snprintf(payload, sizeof(payload),
           "{\"player\":\"%s\",\"card\":\"%s\",\"action\":\"play\",\"seq\":%d}",
           player, cardId, ++seq);
  mqtt.publish(topic, payload);
  Serial.printf("Sent: %s\n", payload);
}

void setup() {
  Serial.begin(115200);
  setup_wifi();
  mqtt.setServer(mqtt_server, mqtt_port);
}

void loop() {
  if (!mqtt.connected()) reconnect();
  mqtt.loop();

  // 测试：每 8 秒模拟读到一张卡
  unsigned long now = millis();
  if (now - lastMsg > 8000) {
    lastMsg = now;
    sendDraw("A", "W1");
  }
}
