"""Checks prices against rules.json and sends loud alerts to a phone through ntfy.

Only reads prices; it has no code for placing orders.
Uses fake prices for now. See README.md.
"""
import argparse
import json
import os
import sys
import time
import urllib.request
from collections import deque
from datetime import datetime, timedelta
from pathlib import Path

HERE = Path(__file__).parent
REQUIRED = {
    "drop_from_high": ("percent",),
    "fast_drop": ("percent", "minutes"),
    "below_price": ("price",),
}


def load_config(path):
    config = json.loads(Path(path).read_text(encoding="utf-8"))
    for key in ("cooldown_minutes", "data_stopped_after_seconds"):
        if not config.get(key, 0) > 0:
            raise ValueError(f"{key} must be above 0")
    if not config.get("rules"):
        raise ValueError("no rules found")
    for rule in config["rules"]:
        if rule.get("type") not in REQUIRED:
            raise ValueError(f"unknown rule type in {rule}")
        if not rule.get("stock"):
            raise ValueError(f"missing stock in {rule}")
        for key in REQUIRED[rule["type"]]:
            if not rule.get(key, 0) > 0:
                raise ValueError(f"{key} must be above 0 in {rule}")
    return config


class Monitor:
    """Call check() on every poll, even when no prices arrived.

    send(title, message, urgent) must return True only if the alert was accepted;
    a failed alert is tried again on the next poll.
    """

    def __init__(self, config, send):
        self.rules = config["rules"]
        self.cooldown = timedelta(minutes=config["cooldown_minutes"])
        self.stale_after = timedelta(seconds=config["data_stopped_after_seconds"])
        self.send = send
        self.stocks = {r["stock"] for r in self.rules}
        self.keep = {
            s: timedelta(minutes=max(
                [r["minutes"] for r in self.rules
                 if r["stock"] == s and r["type"] == "fast_drop"], default=0))
            for s in self.stocks
        }
        self.recent = {s: deque() for s in self.stocks}
        self.day_high = {}
        self.last_seen = {}
        self.last_alert = {}
        self.stopped = set()
        self.day = None

    def check(self, now, prices):
        if now.date() != self.day:
            self.day = now.date()
            self.day_high.clear()
            self.last_alert.clear()
            self.stopped.clear()
            for points in self.recent.values():
                points.clear()
            self.last_seen = {s: now for s in self.stocks}

        for stock in self.stocks & prices.keys():
            price = prices[stock]
            self.last_seen[stock] = now
            self.day_high[stock] = max(price, self.day_high.get(stock, price))
            points = self.recent[stock]
            points.append((now, price))
            while now - points[0][0] > self.keep[stock]:
                points.popleft()

        for number, rule in enumerate(self.rules):
            if rule["stock"] not in prices:
                continue
            last = self.last_alert.get(number)
            if last and now - last < self.cooldown:
                continue
            message = self.broken(rule, now, prices[rule["stock"]])
            if message and self.send(f"{rule['stock']} is falling", message, True):
                self.last_alert[number] = now

        self.check_data(now)

    def broken(self, rule, now, price):
        """Return the alert text if this rule is hit, otherwise None."""
        stock = rule["stock"]
        if rule["type"] == "below_price":
            if price < rule["price"]:
                return f"{stock} is below ₹{rule['price']:,}. Now ₹{price:,.2f}."
            return None
        if rule["type"] == "drop_from_high":
            high, since = self.day_high[stock], "from today's high"
        else:
            start = now - timedelta(minutes=rule["minutes"])
            high = max(p for t, p in self.recent[stock] if t >= start)
            since = f"within {rule['minutes']} minutes"
        drop = (high - price) / high * 100
        if drop >= rule["percent"]:
            return f"{stock} is down {drop:.1f}% {since}. Now ₹{price:,.2f}."
        return None

    def check_data(self, now):
        stale = {s for s in self.stocks
                 if now - self.last_seen[s] > self.stale_after}
        new, back = stale - self.stopped, self.stopped - stale
        if new and self.send("Price data stopped",
                             f"No prices for {', '.join(sorted(new))}. "
                             "Falls will NOT be noticed until this is fixed.", True):
            self.stopped |= new
        if back and self.send("Price data is back",
                              f"Watching {', '.join(sorted(back))} again.", False):
            self.stopped -= back


def phone_sender(server, topic):
    def send(title, message, urgent):
        body = json.dumps({
            "topic": topic, "title": title, "message": message,
            "priority": 5 if urgent else 3,
            "tags": ["rotating_light" if urgent else "white_check_mark"],
        }).encode()
        request = urllib.request.Request(
            server, data=body, headers={"Content-Type": "application/json"})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(request, timeout=10):
                    print(f"SENT    {title}: {message}", flush=True)
                    return True
            except OSError as error:
                print(f"FAILED  {title}: {error}", file=sys.stderr, flush=True)
                if attempt < 2:
                    time.sleep(2)
        return False
    return send


def print_sender(title, message, urgent):
    print(f"{'ALARM' if urgent else 'info '}   {title}: {message}", flush=True)
    return True


def fake_prices():
    """One made-up minute per step: each example rule is hit, then data stops."""
    start = datetime(2027, 1, 4, 9, 15)
    for minute in range(26):
        prices = {
            "RELIANCE": 1400 - max(0, minute - 2) * 7,
            "NIFTY": 24000 - max(0, min(minute, 14) - 10) * 40,
            "TCS": 3050 - max(0, minute - 12) * 10,
        }
        if 20 <= minute < 24:
            prices = {}
        yield start + timedelta(minutes=minute), prices


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rules", default=HERE / "rules.json")
    parser.add_argument("--print-only", action="store_true",
                        help="show alerts here instead of sending them")
    parser.add_argument("--step-seconds", type=float, default=2,
                        help="real seconds per made-up minute")
    args = parser.parse_args()

    config = load_config(args.rules)
    topic = os.environ.get("NTFY_TOPIC")
    if args.print_only:
        send = print_sender
    elif topic:
        send = phone_sender(os.environ.get("NTFY_SERVER", "https://ntfy.sh"), topic)
    else:
        sys.exit("Set NTFY_TOPIC to your private ntfy topic, or use --print-only.")

    def send_test(title, message, urgent):
        return send(f"TEST: {title}", f"{message} (Made-up price.)", urgent)

    monitor = Monitor(config, send_test)
    if not send_test("Monitoring has started",
                     f"Watching {', '.join(sorted(monitor.stocks))}.", False):
        sys.exit("Could not reach the phone service, so stopping.")
    for now, prices in fake_prices():
        monitor.check(now, prices)
        time.sleep(args.step_seconds)


if __name__ == "__main__":
    main()
