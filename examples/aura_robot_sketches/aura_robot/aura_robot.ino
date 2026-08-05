/*
 * 双基地联动 · Aura 机器人发卡固件（ESP32 + RC522 RFID）
 * ---------------------------------------------------------
 * 功能：玩家在机器人上刷 RFID 卡 → 机器人经 MQTT(WSS) 把卡牌编号发到网页计分台。
 * 网页端自动显示手牌，玩家点击卡面即按规则结算。
 *
 * 依赖库（Arduino IDE 库管理器安装）：
 *   - PubSubClient        (MQTT)
 *   - MFRC522             (RC522 RFID)
 *   - （ESP32 板支持包自带 WiFi / WiFiClientSecure，无需额外安装）
 *
 * 接线（ESP32 DevKit，默认 SPI 引脚，可按 Aura 实际板子改 config.h）：
 *   RC522  SDA(SS)=5   SCK=18   MOSI=23   MISO=19   RST=22
 *   玩家切换 DIP 开关  = 26（接地=A，悬空=B）
 *   状态 LED（蓝）     = 2
 *   发卡成功 LED（绿） = 4
 *   发卡失败 LED（红） = 15
 *   蜂鸣器（可选）     = 13
 *
 * 刷完卡后，打开网页 → 接入设置 → 开启 MQTT，房间号必须与下方 ROOM 一致。
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <SPI.h>
#include <MFRC522.h>
#include "config.h"
#include "rfid_map.h"

/* ---------- 硬件对象 ---------- */
WiFiClientSecure net;
PubSubClient mqtt(net);
MFRC522 rfid(SS_PIN, RST_PIN);

/* ---------- 运行态 ---------- */
int seq = 0;
unsigned long lastRead = 0;
const unsigned long DEBOUNCE = 1500;   // 同一张卡 1.5 秒内不重复发

/* ---------- 把 4 字节 UID 转成可读十六进制串 ---------- */
String uidHex(MFRC522::Uid* uid) {
  String s;
  for (byte i = 0; i < uid->size; i++) {
    if (uid->uidByte[i] < 0x10) s += '0';
    s += String(uid->uidByte[i], HEX);
  }
  s.toUpperCase();
  return s;
}

/* ---------- 按 UID 查卡牌编号（二分查找，rfid_map.h 内须升序） ---------- */
const CardMap* findCard(const String& uid) {
  int lo = 0, hi = MAP_LEN - 1;
  while (lo <= hi) {
    int mid = (lo + hi) / 2;
    int c = uid.compareTo(String(CARD_MAP[mid].uid));
    if (c == 0) return &CARD_MAP[mid];
    if (c < 0) hi = mid - 1; else lo = mid + 1;
  }
  return nullptr;
}

/* ---------- 当前玩家（由 DIP 开关决定） ---------- */
String currentPlayer() {
  pinMode(PLAYER_PIN, INPUT_PULLUP);
  return digitalRead(PLAYER_PIN) == LOW ? "A" : "B";
}

/* ---------- 指示 ---------- */
void blink(int pin, int ms = 200) { digitalWrite(pin, HIGH); delay(ms); digitalWrite(pin, LOW); }
void beep(int ms = 120) {
#ifdef BUZZER_PIN
  pinMode(BUZZER_PIN, OUTPUT); tone(BUZZER_PIN, 880, ms);
#endif
}
void setStatus(bool on) { digitalWrite(LED_STATUS, on ? HIGH : LOW); }

/* ---------- 发送卡牌 ---------- */
void sendCard(const String& player, const String& cardId, const String& action = "draw") {
  if (!mqtt.connected()) { reconnect(); if (!mqtt.connected()) return; }
  seq++;
  String payload = "{\"player\":\"" + player + "\",\"card\":\"" + cardId +
                   "\",\"action\":\"" + action + "\",\"seq\":" + String(seq) + "}";
  String topic = "dbcg/" ROOM "/card";
  bool ok = mqtt.publish(topic.c_str(), payload.c_str(), false);
  if (ok) { blink(LED_OK); beep(); Serial.println("SENT " + player + " " + cardId + " :: " + payload); }
  else    { blink(LED_ERR, 400); Serial.println("PUBLISH FAILED"); }
}

/* ---------- WiFi ---------- */
void setupWifi() {
  Serial.print("WiFi ");
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  int t = 0;
  while (WiFi.status() != WL_CONNECTED) { delay(500); if (++t % 2 == 0) Serial.print("."); if (t > 40) { Serial.println(" FAIL"); return; } }
  Serial.println(" OK " + WiFi.localIP().toString());
}

/* ---------- MQTT 连接（WSS 8084，免证书校验） ---------- */
void reconnect() {
  int tries = 0;
  while (!mqtt.connected() && tries++ < 5) {
    String cid = "aura_" + String(random(0xffff), HEX);
    Serial.print("MQTT connect...");
    if (mqtt.connect(cid.c_str())) Serial.println(" OK");
    else { Serial.print(" fail("); Serial.print(mqtt.state()); Serial.println(")"); delay(1500); }
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_STATUS, OUTPUT); pinMode(LED_OK, OUTPUT); pinMode(LED_ERR, OUTPUT);
  digitalWrite(LED_STATUS, LOW); digitalWrite(LED_OK, LOW); digitalWrite(LED_ERR, LOW);

  setupWifi();

  net.setInsecure();                  // 公共 broker 证书有效，跳过校验即可
  mqtt.setServer(MQTT_HOST, MQTT_PORT);

  rfid.PCD_Init();
  delay(50);
  rfid.PCD_DumpVersionToSerial();
  delay(50);
  rfid.PCD_DumpVersionToSerial();

  // 若未连上 WiFi / MQTT，状态灯常亮红；成功则蓝灯亮
  if (WiFi.status() == WL_CONNECTED) reconnect();
  setStatus(mqtt.connected());

  Serial.println("=== Aura 发卡固件就绪 ===");
  Serial.println("刷 RFID 卡即可把卡牌发到网页计分台。房间: " ROOM);
}

void loop() {
  mqtt.loop();
  setStatus(mqtt.connected());

  // 掉线自动重连
  if (WiFi.status() != WL_CONNECTED) setupWifi();
  if (!mqtt.connected()) reconnect();

  // 看是否有新卡
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;

  String uid = uidHex(&rfid.uid);
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();

  unsigned long now = millis();
  if (now - lastRead < DEBOUNCE) return;
  lastRead = now;

  Serial.println("RFID UID=" + uid);
  const CardMap* c = findCard(uid);
  if (c) {
    Serial.println("  -> " + String(c->name) + " [" + String(c->cardId) + "]");
    sendCard(currentPlayer(), c->cardId, "draw");
  } else {
    Serial.println("  -> 未登记卡片（默认送初级武器）");
    sendCard(currentPlayer(), "W1", "draw");
  }
  delay(300);
}
