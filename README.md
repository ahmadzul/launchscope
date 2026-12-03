# LaunchScope — a token launch radar

[![Competition](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/ahmadzul/launchscope/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/ahmadzul/launchscope/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for the make.fun bounty [Build the best token launch radar](https://make.fun/bounty/token-radar-01).

LaunchScope reads one sealed snapshot of the DefiLlama protocol index and answers two questions for
every protocol in it that records no token yet: what would its launch be worth if its record stayed
as it is, and what should a reader do to farm it before (or after) it issues one? It writes a ranked
board and a static dashboard that renders with no network.

## Run it

Needs Node.js 22.18 or later; nothing is installed and there is no build step.

```
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

`--input` also accepts a directory holding `snapshot.json`. In the grader's container the snapshot
is mounted at `/input/snapshot.json` and the output directory is `/output`, which are the defaults.
A run writes:

- `board.json` — the ranked board: one row per protocol, with its rank, its implied value, the model
  breakdown behind that value, and a seven-step farm plan.
- `data.js` — the dashboard's dataset, written beside the page it feeds.
- `dashboard/` — the page itself: `index.html`, `app.css`, `app.js`.
- `screenshots/` — the board, a protocol's detail view, and a filtered view.
- `dossier.json` — the judge's summary of the dashboard and screenshots, built with
  `vendor/makefun-board.ts`, the dossier library make.fun ships in the kit and the scorer rebuilds.

The program runs twice in grading and writes the same bytes both times; it also refuses to write a
board that would fail the gate's shape (watchlist coverage, ranks 1..N, values in rank order, farm
steps of 3–12 strings of 20–600 characters).

## The model (`launchscope-1`)

The board ranks **every** rankable pre-token protocol in the snapshot — 198 of the 758 protocols —
not a sample cut off at a TVL rank. Rankable means: the record shows no token (no market cap, no
CoinGecko id, no symbol) and the protocol is not itself a wrapped, staked, bridged or exchange
product of a token that already trades (the same exclusions the house's watchlist states, applied at
every size). All 40 watchlist protocols are covered; the other 158 are the early radar below the
$50M floor. Protocols whose token already trades are never ranked; they are the peer set.

Implied value is learned from the snapshot, not asserted:

1. **Category multiple.** For each category, take the protocols whose token already trades, compute
   the median market-cap-to-TVL ratio of those live peers, shrink it toward the market-wide median
   by the peer count (4 phantom peers at the global median), and clamp it to [x0.05, x1.50]. A
   category with no live peers takes the market-wide median.
2. **Growth factor.** The seven-day TVL change, clamped to [-50, +100] and square-root damped so one
   hot week cannot double a valuation: `1 + 0.5 * sign(g) * sqrt(|g| / 100)`.
3. **Maturity factor.** How long the protocol has run with no token: `0.70 + 0.30 * min(age_days,
   1460) / 1460`; 730 days stand in when no listing date is recorded.
4. **Reach factor.** `1 + 0.04` for each chain past the first, up to four extra chains.

```
implied_value_usd = max(1, round(tvl_usd * category_multiple * growth * maturity * reach))
```

One function scores every row; no protocol is named, weighted or excluded by hand. The dashboard's
Model view prints the learned multiple for every category with its peer count, and each protocol's
detail view recomputes its implied value from the snapshot figures and these constants and shows
that it lands on the figure the board carries.

## Farm plans

Every row carries a seven-step plan built from the protocol's own record: a fresh-wallet setup on
its first chain with that chain's gas tier, a category-specific opening position sized by its TVL,
a second record-building action, a second-chain position where the protocol runs on more than one
chain, a weekly cadence held for a period set by its age, a trend note that reads its seven-day
change (grow into strength, size down into a slide), and a monthly check of its own points page with
the standing rule: claim only from a link the protocol itself publishes, and never pay to claim.
Every step states what it costs and how long it takes.

## The dashboard

Three views, all from the one `data.js`:

- **Board** — the ranked table (rank, protocol, TVL, 7-day change, age, peer multiple, implied
  value with a bar, signal chip), sortable by every column, filterable by search text, category,
  chain, and a watchlist-only toggle. Any row opens its detail view.
- **Live peers** — the largest live-token protocols with the market's own market caps and their
  market-cap-to-TVL ratios: the set the multiples are learned from, kept visibly apart from the
  ranking.
- **Model** — the formula, the constants, and the table of learned category multiples.

Views are linkable by URL hash (for example `#category=Dexs`, `#p=<slug>` opens a protocol's detail),
which is also how the three screenshots were taken, in a headless Chromium at 1440x900.

## Layout

- `main.ts` — the entrypoint: snapshot in; board, data, dashboard copy and dossier out.
- `lib/model.ts` — the snapshot parser, the peer-multiple model, the farm-plan builder, and the
  board's self-check against the gate's shape.
- `dashboard/` — the page: `index.html`, `app.css`, `app.js` (about 35 KB of source in all).
- `screenshots/` — `1-board.png`, `2-detail.png`, `3-filtered.png`.
- `vendor/makefun-board.ts` — make.fun's dossier library, copied unchanged from the kit, as the
  rules direct.
- `LICENSE` — MIT.

## A note on what the numbers are

An implied value is this model's claim about a launch that may never happen, computed from the
snapshot's figures alone. It is not a price, not a prediction that a token will be issued, and not
advice. The board says a protocol *records* no token, never that it has none: DefiLlama's record is
the evidence, and it can lag the world.
