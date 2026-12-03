// LaunchScope's model: one sealed DefiLlama snapshot in, one ranked board of pre-token protocols out.
//
// Where the house starter values every protocol at one flat share of its TVL, this model prices each
// pre-token protocol the way the market already prices its kind. For every category it looks at the
// protocols whose token already trades, takes the median market-cap-to-TVL ratio of those live peers,
// shrinks that median toward the market-wide median when a category has only a few peers to learn from,
// and applies the result to the pre-token protocols of the category. Three further factors, all from the
// protocol's own record, adjust the peer-priced base:
//
//   growth    one week of TVL change, damped with a square root so a single hot week cannot double a
//             valuation: 1 + 0.5 * sign(g) * sqrt(|g| / 100), g clamped to [-50, 100]
//   maturity  how long the protocol has run with no token: 0.70 + 0.30 * min(age_days, 1460) / 1460,
//             with 730 days standing in when DefiLlama records no listing date
//   reach     breadth of deployment: 1 + 0.04 for each chain past the first, up to four extra chains
//
//   implied_value_usd = max(1, round(tvl_usd * category_multiple * growth * maturity * reach))
//
// The board ranks every protocol the snapshot records with no token that is not itself a wrapped,
// staked, bridged or exchange product of one that already trades: the whole rankable pre-token
// universe, not a sample cut off at a TVL rank. Protocols whose token already trades are never ranked;
// they are carried separately, as the peer set the multiples are learned from, with the market's own
// market cap beside them. No protocol name is ever special-cased: one function scores every row.

/** One protocol of the snapshot: exactly the ten fields the sealed input carries. */
export interface ProtocolRecord {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The snapshot document as the house sealed it. */
export interface SnapshotData {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolRecord[];
  watchlist: string[];
}

/** The model's constants, carried into data.js so the dashboard states the same numbers it runs. */
export interface ModelConstants {
  shrink_peers: number;
  multiple_min: number;
  multiple_max: number;
  growth_clamp_low: number;
  growth_clamp_high: number;
  maturity_base: number;
  maturity_span: number;
  maturity_days: number;
  default_age_days: number;
  reach_per_chain: number;
  reach_max_extra: number;
}

export const CONSTANTS: ModelConstants = {
  shrink_peers: 4,
  multiple_min: 0.05,
  multiple_max: 1.5,
  growth_clamp_low: -50,
  growth_clamp_high: 100,
  maturity_base: 0.7,
  maturity_span: 0.3,
  maturity_days: 1460,
  default_age_days: 730,
  reach_per_chain: 0.04,
  reach_max_extra: 4,
};

/** The model's version label: the dashboard names it and the detail view quotes it. */
export const MODEL_VERSION = 'launchscope-1';

/** How many live-token protocols the dashboard's peer view carries, by market cap. */
export const LIVE_VIEW_ROWS = 24;

/** A category's learned multiple: how many live peers priced it, their median ratio, what was applied. */
export interface CategoryMultiple {
  category: string;
  peers: number;
  median: number;
  applied: number;
}

/** One row of board.json: a ranked pre-token protocol with its model breakdown and its farm plan. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  age_days: number | null;
  signal: string;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    peer_count: number;
    growth_factor: number;
    maturity_factor: number;
    reach_factor: number;
  };
  farm_steps: string[];
}

/** The dashboard's view of one board row: the row itself, farm plan included. */
export interface DashRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  signal: string;
  implied_value_usd: number;
  category_multiple: number;
  peer_count: number;
  growth_factor: number;
  maturity_factor: number;
  reach_factor: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the dashboard shows the market's own figures for it. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  mcap_tvl: number | null;
}

/** Everything the dashboard renders: the board, the peer set, the learned multiples and the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  constants: ModelConstants;
  stats: {
    protocols: number;
    ranked: number;
    watchlist: number;
    early: number;
    live_total: number;
    live_shown: number;
    peer_total: number;
  };
  rows: DashRow[];
  live: LiveRow[];
  multiples: CategoryMultiple[];
}

/** Why a snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Whole days from a protocol's listing day to the snapshot's day; null when either date is unusable. */
export function ageInDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

/** Whether the record shows a token already: any of a market cap, a CoinGecko id or a symbol. */
export function recordsToken(p: ProtocolRecord): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

/** Categories that are products of another protocol's token, never a launch of their own. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** A name ending in a version marker is a later pool of a protocol that already exists. */
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A name carrying a whole word wrapped, staked or staking is a product of a token that trades. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** Names that open with an exchange's name are that exchange's own product. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/**
 * Whether the board may rank a protocol: it records no token, and it is not a wrapped, staked, bridged
 * or exchange product of one that does. The same exclusions the house's watchlist states, applied to
 * the whole snapshot rather than only above its floor.
 */
export function isRankable(p: ProtocolRecord): boolean {
  if (recordsToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED_NAME.test(p.name) || WRAPPED_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/**
 * The multiples the snapshot itself teaches: for each category, the median market-cap-to-TVL ratio of
 * its live peers (a recorded market cap above zero on a recorded TVL above zero), shrunk toward the
 * market-wide median by the peer count and clamped to a sane band. A category with no peers at all
 * takes the market-wide median.
 */
export function learnMultiples(snapshot: SnapshotData, c: ModelConstants = CONSTANTS): { table: CategoryMultiple[]; byCategory: Map<string, CategoryMultiple>; globalMedian: number } {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    const key = p.category ?? 'Uncategorised';
    const list = ratios.get(key);
    if (list === undefined) ratios.set(key, [ratio]);
    else list.push(ratio);
    all.push(ratio);
  }
  const globalMedian = all.length > 0 ? median(all) : 0.2;
  const table: CategoryMultiple[] = [];
  const byCategory = new Map<string, CategoryMultiple>();
  for (const [category, list] of ratios) {
    const med = median(list);
    const shrunk = (list.length * med + c.shrink_peers * globalMedian) / (list.length + c.shrink_peers);
    const entry: CategoryMultiple = { category, peers: list.length, median: round4(med), applied: round4(clamp(shrunk, c.multiple_min, c.multiple_max)) };
    table.push(entry);
    byCategory.set(category, entry);
  }
  table.sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  return { table, byCategory, globalMedian };
}

/** The growth factor for one protocol: its seven-day TVL change, clamped, then square-root damped. */
export function growthFactor(change7d: number | null, c: ModelConstants = CONSTANTS): number {
  const g = clamp(change7d ?? 0, c.growth_clamp_low, c.growth_clamp_high);
  return 1 + 0.5 * Math.sign(g) * Math.sqrt(Math.abs(g) / 100);
}

/** The maturity factor: longer running with no token counts for more, up to four years of it. */
export function maturityFactor(ageDays: number | null, c: ModelConstants = CONSTANTS): number {
  const age = ageDays ?? c.default_age_days;
  return c.maturity_base + (Math.min(Math.max(age, 0), c.maturity_days) / c.maturity_days) * c.maturity_span;
}

/** The reach factor: a small premium for each chain past the first, up to four extra chains. */
export function reachFactor(chainCount: number, c: ModelConstants = CONSTANTS): number {
  return 1 + c.reach_per_chain * Math.min(Math.max(chainCount - 1, 0), c.reach_max_extra);
}

/** A short reading of the week's direction, for the board's signal chip and the detail view. */
export function signalFor(change7d: number | null): string {
  if (change7d === null) return 'Steady';
  if (change7d >= 10) return 'Surging';
  if (change7d >= 2) return 'Growing';
  if (change7d > -2) return 'Steady';
  return 'Cooling';
}

/** The score of one protocol: its four factors and the implied value they multiply to. */
export function scoreOf(p: ProtocolRecord, asOf: string, multiple: number, peers: number, c: ModelConstants = CONSTANTS): { implied: number; age: number | null; gf: number; mf: number; rf: number; peers: number } {
  const age = ageInDays(asOf, p.listed_at);
  const gf = growthFactor(p.change_7d, c);
  const mf = maturityFactor(age, c);
  const rf = reachFactor(p.chains.length, c);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * gf * mf * rf));
  return { implied, age, gf, mf, rf, peers };
}

// ---------------------------------------------------------------- farm plans

/** Compact dollars for plan text: $1.25B, $340M, $850K, $950. */
export function fmtUsd(n: number): string {
  if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (Math.abs(n) >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}

/** The first chain a protocol names, or a neutral stand-in when it names none. */
function firstChain(p: ProtocolRecord): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its home chain';
}

/** One network transaction's rough gas cost on a chain, in dollars, from the chain's fee tier. */
function gasUsd(chain: string): number {
  if (chain === 'Ethereum') return 14;
  if (chain === 'Solana') return 1;
  if (chain === 'Bitcoin') return 6;
  return 2;
}

/** How much capital one farm position carries, stepped by the protocol's own TVL. */
function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 500;
  if (tvl >= 250_000_000) return 250;
  if (tvl >= 50_000_000) return 150;
  if (tvl >= 10_000_000) return 75;
  return 40;
}

/** How long a position should run, from the protocol's age: younger protocols earn a longer window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  if (age < 730) return 35;
  return 28;
}

/** The opening position, in the words of the protocol's own category. */
function openingAction(p: ProtocolRecord, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC as collateral to ${n} on ${chain} and leave the position open`;
  if (c.includes('dex')) return `Add $${capital} of liquidity to ${n}'s busiest pool on ${chain}, split evenly across both assets`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('liquidity manager')) return `Deposit $${capital} into a curated ${n} vault on ${chain} and keep the vault shares in the wallet`;
  if (c.includes('restak') || c.includes('staking')) return `Stake $${capital} of the base asset through ${n} on ${chain} and keep the staking receipt token`;
  if (c.includes('derivative') || c.includes('perpetual')) return `Deposit $${capital} of USDC as margin on ${n} and open one small position you can hold for weeks`;
  if (c.includes('basis')) return `Open the $${capital} basis position ${n} is built for on ${chain}: long the asset, short the hedge it pairs with`;
  if (c.includes('rwa')) return `Mint $${capital} of ${n}'s yield-bearing asset on ${chain} and hold it in the farm wallet`;
  if (c.includes('prediction')) return `Fund the wallet with $${capital} and take one position in ${n}'s most liquid market`;
  if (c.includes('insurance')) return `Buy $${capital} of protocol cover from ${n} on ${chain} and keep the policy NFT in the wallet`;
  if (c.includes('launchpad')) return `Commit $${capital} to the next ${n} launch on ${chain} and complete its participation steps`;
  if (c.includes('index')) return `Buy $${capital} of the ${n} index basket on ${chain} and hold the basket token`;
  if (c.includes('yield') || c.includes('farm') || c.includes('leveraged')) return `Deposit $${capital} into ${n}'s main vault on ${chain} and keep the position compounding`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC through ${n} to ${chain} and put the bridged funds to work in its app`;
  if (c.includes('chain')) return `Bridge $${capital} of USDC to ${n} and make it the wallet's home balance for the season`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${n} on ${chain} and hold it`;
  return `Deposit $${capital} of USDC into ${n} on ${chain} and keep the position open`;
}

/** The second, record-building action: the one that makes a wallet look like a user, not a passer-by. */
function secondAction(p: ProtocolRecord, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow a small amount against the supply on ${n} and repay it a week later, so the wallet carries a full lend-and-borrow record`;
  if (c.includes('dex')) return `Make two or three swaps through ${n}'s own interface on ${chain}, so the wallet's history is trading activity and not only liquidity`;
  if (c.includes('derivative') || c.includes('perpetual')) return `Close the first position on ${n} after a week and open a second, so the record shows settled trades and not one abandoned ticket`;
  if (c.includes('restak') || c.includes('staking')) return `Claim the staking rewards on ${n} once and restake them, so the wallet shows an earnings cycle and not only a deposit`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('liquidity manager')) return `Move a small part of the position into a second ${n} vault on ${chain}, so the wallet holds more than one curator's shares`;
  return `Use one more of ${n}'s own features on ${chain} (a second product, a vote or a claim), so the wallet's record is broader than a single deposit`;
}

/** A step held inside the gate's 20 to 600 trimmed characters, whatever the protocol's name length. */
function stepOf(action: string, cost: string, time: string): string {
  let s = `${action}. Cost: ${cost}. Time: ${time}.`;
  if (s.length > 596) s = `${s.slice(0, 593).replace(/\s+\S*$/, '')}...`;
  if (s.length < 20) s = `${s} Keep the position open and re-check it weekly.`;
  return s;
}

/**
 * One protocol's farm plan: seven steps, each an action with its cost and its time, every figure drawn
 * from the protocol's own record (its category, chains, TVL, seven-day change and age). No step is
 * written for a protocol by name; the same builder writes every plan on the board.
 */
export function farmPlan(p: ProtocolRecord, age: number | null): string[] {
  const chain = firstChain(p);
  const gas = gasUsd(chain);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const ageText = age === null ? 'an unrecorded age' : `${age} days`;
  const change = p.change_7d;
  const trend =
    change !== null && change >= 5
      ? `Its TVL is climbing, ${change.toFixed(1)}% this week: keep the weekly cadence while the growth lasts, because activity during a growth phase is the record a launch snapshot tends to reward`
      : change !== null && change <= -5
        ? `Its TVL slipped ${Math.abs(change).toFixed(1)}% this week: stay at the small end of the size range and re-check the protocol's own announcements before adding anything`
        : `Its TVL is moving sideways this week: keep the position at the planned size and let the hold period, not new deposits, build the record`;
  const multiChain =
    p.chains.length > 1
      ? `Repeat the opening position with $${Math.max(25, Math.round(capital / 3))} on ${p.chains[1]}, its second chain, so the wallet is active in more than one of its markets`
      : `Stay on ${chain} for the whole plan: this protocol's record sits on one chain, and depth there counts for more than a thin second position`;
  return [
    stepOf(
      `Open a fresh wallet for ${p.name} alone and fund it on ${chain} with the position capital plus gas money; keep its seed phrase on paper, never in a screenshot or a cloud note`,
      `about $${gas} of gas to make the first transactions`,
      '10 minutes',
    ),
    stepOf(openingAction(p, capital, chain), `$${capital} of capital and about $${gas} of gas`, '15 minutes to set up'),
    stepOf(secondAction(p, chain), `about $${gas} of gas`, '10 minutes'),
    stepOf(multiChain, `the added capital plus about $${gasUsd(p.chains[1] ?? chain)} of gas`, '10 minutes'),
    stepOf(
      `Make one qualifying action every week (a deposit top-up, a swap, a claim or a vote) and hold the position for at least ${hold} days, so the wallet appears in several weekly snapshots of a protocol that has run ${ageText} on ${fmtUsd(p.tvl_usd)} of TVL with no token recorded`,
      `about $${Math.max(1, Math.round(gas / 2))} of gas a week, with the $${capital} staying in the position`,
      `${hold} days in total`,
    ),
    stepOf(trend, 'nothing beyond the weekly gas already counted', '5 minutes a week'),
    stepOf(
      `Check ${p.name}'s own points or rewards page once a month and claim only from a link the protocol itself publishes; if a token launches, decide then whether to hold or sell, and never pay anyone to claim`,
      'no fee to check, and never pay to claim',
      '10 minutes a month',
    ),
  ];
}

// ---------------------------------------------------------------- the board

/** The ranked board: every rankable pre-token protocol, scored, strongest implied value first. */
export function buildBoard(snapshot: SnapshotData, c: ModelConstants = CONSTANTS): BoardRow[] {
  const { byCategory, globalMedian } = learnMultiples(snapshot, c);
  const watch = new Set(snapshot.watchlist);
  const scored = snapshot.protocols
    .filter(isRankable)
    .map((p) => {
      const entry = byCategory.get(p.category ?? 'Uncategorised');
      const multiple = entry === undefined ? round4(clamp(globalMedian, c.multiple_min, c.multiple_max)) : entry.applied;
      const s = scoreOf(p, snapshot.as_of, multiple, entry?.peers ?? 0, c);
      return { p, multiple, ...s };
    });
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    on_watchlist: watch.has(s.p.slug),
    age_days: s.age,
    signal: signalFor(s.p.change_7d),
    implied_value_usd: s.implied,
    model: {
      category_multiple: s.multiple,
      peer_count: s.peers,
      growth_factor: round4(s.gf),
      maturity_factor: round4(s.mf),
      reach_factor: round4(s.rf),
    },
    farm_steps: farmPlan(s.p, s.age),
  }));
}

/** The live peers the dashboard shows: the largest recorded market caps, with their own ratios. */
export function liveRows(snapshot: SnapshotData): LiveRow[] {
  return snapshot.protocols
    .filter((p) => recordsToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_VIEW_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      mcap_tvl: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** The whole dashboard dataset, from the board and the snapshot it came from. */
export function buildRadar(snapshot: SnapshotData, c: ModelConstants = CONSTANTS): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, c);
  const { table } = learnMultiples(snapshot, c);
  const live = liveRows(snapshot);
  const liveTotal = snapshot.protocols.filter((p) => recordsToken(p)).length;
  const peerTotal = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    constants: c,
    stats: {
      protocols: snapshot.protocols.length,
      ranked: board.length,
      watchlist: snapshot.watchlist.length,
      early: board.filter((r) => !r.on_watchlist).length,
      live_total: liveTotal,
      live_shown: live.length,
      peer_total: peerTotal,
    },
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      on_watchlist: r.on_watchlist,
      signal: r.signal,
      implied_value_usd: r.implied_value_usd,
      category_multiple: r.model.category_multiple,
      peer_count: r.model.peer_count,
      growth_factor: r.model.growth_factor,
      maturity_factor: r.model.maturity_factor,
      reach_factor: r.model.reach_factor,
      farm_steps: r.farm_steps,
    })),
    live,
    multiples: table,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it carries the shape the model scores. */
export function parseSnapshot(text: string): SnapshotData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json carries no as_of date');
  if (typeof o.source !== 'string' || o.source.length === 0) throw new SnapshotError('snapshot.json carries no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json carries no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json carries no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json carries no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} lacks a slug, a name or a TVL`);
    }
    const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    const str = (x: unknown): string | null => (typeof x === 'string' ? x : null);
    return {
      slug: p.slug,
      name: p.name,
      category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((x): x is string => typeof x === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at),
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, value order, steps, values. */
export function boardIssue(board: BoardRow[], snapshot: SnapshotData): string | null {
  const seen = new Set<string>();
  for (const r of board) {
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
  }
  const missing = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows, under the 100 the gate asks for`;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return `row ${i} carries rank ${r.rank}`;
    if (i > 0 && r.implied_value_usd > board[i - 1]!.implied_value_usd) return `${r.slug} outranks the row above it on implied value`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} carries implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} carries ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} carries a farm step of ${t.length} trimmed characters`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  return null;
}

/** The dashboard's data as one script the page reads: no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
