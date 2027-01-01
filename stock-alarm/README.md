# Stock alarm

Watches stock prices and sends a loud alert to an Android phone when a rule is hit.
**It uses made-up prices for now.** Live INDstocks prices are not connected yet.
It never places orders.

## Phone

1. Install **ntfy** from the Play Store and allow notifications.
2. Tap **+** and subscribe to your private topic name. Anyone who knows the name can
   read and send alerts, so make it long and random, and don't commit it.

## Run the test (Python 3.9+, nothing to install)

    python alarm.py --print-only

To send to the phone, set `NTFY_TOPIC` to your topic name and run `python alarm.py`.

## Rules (`rules.json`)

- `drop_from_high`: falls `percent` from today's high, as seen since the script started
- `fast_drop`: falls `percent` within `minutes`
- `below_price`: goes below `price`

The same rule waits `cooldown_minutes` before alerting again.

Tests: `python -m unittest`
