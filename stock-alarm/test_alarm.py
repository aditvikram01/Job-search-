import unittest
from datetime import datetime, timedelta

from alarm import Monitor, fake_prices, load_config, HERE

T0 = datetime(2027, 1, 4, 9, 15)


def make(rule, ok=True):
    sent = []

    def send(title, message, urgent):
        sent.append((title, message, urgent))
        return ok
    config = {"cooldown_minutes": 15, "data_stopped_after_seconds": 120,
              "rules": [{"stock": "X", **rule}]}
    return Monitor(config, send), sent


def feed(monitor, *points):
    for minute, price in points:
        monitor.check(T0 + timedelta(minutes=minute),
                      {} if price is None else {"X": price})


class Tests(unittest.TestCase):
    def test_drop_from_high(self):
        m, sent = make({"type": "drop_from_high", "percent": 2})
        feed(m, (0, 100), (1, 110), (2, 107.9))
        self.assertEqual(sent, [])
        feed(m, (3, 107.8))
        self.assertEqual(len(sent), 1)

    def test_slow_fall_is_not_a_fast_drop(self):
        m, sent = make({"type": "fast_drop", "percent": 1, "minutes": 10})
        feed(m, *[(i, 100 - i * 0.05) for i in range(60)])
        self.assertEqual(sent, [])
        feed(m, (60, 95))
        self.assertEqual(len(sent), 1)

    def test_cooldown(self):
        m, sent = make({"type": "below_price", "price": 100})
        feed(m, *[(i, 99) for i in range(15)])
        self.assertEqual(len(sent), 1)
        feed(m, (15, 99))
        self.assertEqual(len(sent), 2)

    def test_failed_alert_is_retried(self):
        m, sent = make({"type": "below_price", "price": 100}, ok=False)
        feed(m, (0, 99), (1, 99))
        self.assertEqual(len(sent), 2)

    def test_data_stopped_and_back(self):
        m, sent = make({"type": "below_price", "price": 1})
        feed(m, (0, 50), (2, None), (3, None), (4, None), (5, 50))
        self.assertEqual([s[0] for s in sent],
                         ["Price data stopped", "Price data is back"])

    def test_data_never_arrives(self):
        m, sent = make({"type": "below_price", "price": 1})
        feed(m, (0, None), (3, None))
        self.assertEqual(len(sent), 1)

    def test_high_resets_next_day(self):
        m, sent = make({"type": "drop_from_high", "percent": 2})
        feed(m, (0, 110), (24 * 60, 100))
        self.assertEqual(sent, [])

    def test_demo_hits_every_rule(self):
        sent = []
        m = Monitor(load_config(HERE / "rules.json"),
                    lambda t, msg, u: sent.append(t) or True)
        for now, prices in fake_prices():
            m.check(now, prices)
        self.assertEqual(set(sent), {
            "RELIANCE is falling", "NIFTY is falling", "TCS is falling",
            "Price data stopped", "Price data is back"})


if __name__ == "__main__":
    unittest.main()
