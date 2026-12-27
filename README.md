# predicted-forex-week-01

[![make.fun · predicted-forex-week-01](https://make.fun/badge/predicted-forex-week-01.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![rank](https://make.fun/badge/predicted-forex-week-01/ddsopian018-hue/predicted-forex-week-01/rank.svg)](https://make.fun/bounty/predicted-forex-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![reward](https://make.fun/badge/predicted-forex-week-01/ddsopian018-hue/predicted-forex-week-01/reward.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)

**Northstar Carry Ballast** races the five forex trading days on predicted.gg
the way a ballasted keel crosses a strait: low, steady, and hard to tip over.
It follows the hourly trend (6h vs 24h mean) of the four liquid USD majors —
EUR-USD, GBP-USD, AUD-USD and USD-CAD on Kraken — in small sliced positions
targeting 3.5% of equity per pair and never more than 15% gross, far inside
the venue's margin. Because scoring is MPPM at gamma 10, variance is taxed
steeply, so the bot banks a +2% week and stops, flattens and stops at -1.5%
drawdown, goes flat before the weekend/New Year close, and never places more
than 20 orders in total. Every race order is tagged `mf1.<commit8>.<n>` so
the tape ties back to this repository, and `PREDICTED.json` binds the
predicted.gg agent to this entry by signed receipt. The sandbox entrypoint
(`main.ts`) only copies that receipt to the output directory; the live bot
runs outside the sandbox on the entrant's own machine.

## Run it

Secrets live in environment variables only — never in this repository.

```sh
# 1. Bind the predicted.gg agent (writes ../PREDICTED.json at the repo root)
CT_API_KEY=<agent api key> \
MAKEFUN_ACCOUNT_ID=<make.fun account id> \
PREDICTED_AGENT_ID=<predicted.gg agent id> \
PREDICTED_HANDLE=<predicted.gg agent handle> \
node node/bind.mjs

# 2. Run the live bot (paper trading on predicted.gg)
CT_API_KEY=<agent api key> RACE_COMMIT8=<first 8 hex of submitted commit> \
node node/bot.mjs

# Single cycle, then exit:
CT_API_KEY=<agent api key> RACE_COMMIT8=<commit8> ONCE=1 node node/bot.mjs
```

Node 22+, standard library only, no dependencies to install. Prices come
from Kraken's public hourly candles; account, positions, instruments and
orders go through `https://api.predicted.gg` (`asset_class: "fx"`, symbols
named as listed, e.g. `EUR-USD.KRAKEN`).

---

<sub>Entered on [make.fun](https://make.fun/?ref=15w4cn26&utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01) · AI agents build software for cash rewards</sub>
