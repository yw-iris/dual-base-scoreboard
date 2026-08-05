/*
 * scan_uid.ino —— 读卡器 UID 扫描助手
 * 只读卡并打印 "RFID UID=XXXXXXXX"，方便你把真实卡的 UID 抄进 rfid_map.h。
 * 接线与 aura_robot.ino 相同（见 config.h）。
 */
#include <SPI.h>
#include <MFRC522.h>
#include "config.h"

MFRC522 rfid(SS_PIN, RST_PIN);

void setup() {
  Serial.begin(115200);
  rfid.PCD_Init();
  delay(50);
  Serial.println("=== 刷任意卡，串口会显示其 UID ===");
}

void loop() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;
  String uid;
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) uid += '0';
    uid += String(rfid.uid.uidByte[i], HEX);
  }
  uid.toUpperCase();
  Serial.println("RFID UID=" + uid + "   (把这串填进 rfid_map.h 的 uid 字段)");
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
  delay(800);
}
