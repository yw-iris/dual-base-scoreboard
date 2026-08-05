#!/usr/bin/env python3
"""
双基地联动 · 实体机器人发卡示例（Python）
用法：
    python robot_send.py --room rb00000 --player A --card W3

适合：树莓派 / Jetson / 普通 PC 作为 NFC/摄像头/RIFD 识别后端。
"""
import argparse
import json
import random
import time
import paho.mqtt.client as mqtt

BROKER = "broker.emqx.io"
PORT = 1883


def main():
    parser = argparse.ArgumentParser(description="Send card events to the Dual-Base scoreboard")
    parser.add_argument("--room", default="rb" + str(random.randint(10000, 99999)))
    parser.add_argument("--player", default="A", choices=["A", "B"])
    parser.add_argument("--card", default="W1")
    parser.add_argument("--action", default="draw", choices=["draw", "play", "discard"])
    parser.add_argument("--repeat", type=int, default=1)
    args = parser.parse_args()

    topic = f"dbcg/{args.room}/card"
    print(f"Connecting to {BROKER}:{PORT}, topic={topic}")

    c = mqtt.Client()
    c.connect(BROKER, PORT, 60)
    c.loop_start()

    seq = random.randint(1, 100000)
    for _ in range(args.repeat):
        seq += 1
        payload = json.dumps({
            "player": args.player,
            "card": args.card,
            "action": args.action,
            "seq": seq
        })
        c.publish(topic, payload)
        print(f"Published: {payload}")
        time.sleep(0.3)

    c.loop_stop()
    c.disconnect()


if __name__ == "__main__":
    main()
