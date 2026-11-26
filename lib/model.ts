// Unminted's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and every
// other protocol in the snapshot that is genuinely still waiting for a token: it records no token,
// it is not a versioned pool of another protocol, not a wrapped, staked or bridged product of one
// that trades, not an exchange's own page. The snapshot's live-token protocols are kept apart and
// shown at the market's own values, never mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures — no name is ever special-cased:
//
//   multiple   = the median market-cap / TVL ratio of the protocol's own category, measured on
//                the snapshot's live-token protocols (a category with fewer than 3 live samples
//                falls back to its family, then to the whole market's median)
//   base       = tvl_usd x multiple
//   growth     = clamp(change_7d, -60, 120) per cent;  growthMult = 1 + (growth / 100) x 0.5
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age unknown: 365 days)
//   implied    = max(1, round(base x growthMult x maturity))
//
// A lending market and a DEX do not trade at the same multiple of the value they lock, and a
// model that prices them as if they did is leaving the snapshot's best evidence on the table:
// the live half of the file says what each category is worth per dollar locked, so the model
// listens to it. The same function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. Multiples are measured, not chosen. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  category_multiples: Record<string, number>;
  family_multiples: Record<string, number>;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.205,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  category_multiples: {},
  family_multiples: {},
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'unminted-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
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
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  base_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  watchlist_slugs: string[];
  universe_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

// ---------------------------------------------------------- category multiples

/** Category families for calibration fallback: categories the market prices alike. */
const FAMILIES: Record<string, string[]> = {
  vaults: ['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Liquidity Manager', 'Leveraged Farming', 'Farm'],
  lending: ['Lending', 'Uncollateralized Lending', 'CDP', 'CDP Manager', 'Collateral Markets'],
  trading: ['Dexs', 'Derivatives', 'Interest Rate Derivatives', 'Basis Trading', 'OTC Marketplace'],
  rwa: ['RWA'],
  chains: ['Chain'],
};

function familyOf(category: string | null): string | null {
  if (category === null) return null;
  for (const [family, members] of Object.entries(FAMILIES)) {
    if (members.includes(category)) return family;
  }
  return null;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/**
 * Measure the model from the snapshot itself: for every category, the median market-cap / TVL
 * of its live-token protocols, plus one median per family and one for the whole live market.
 * Runs on every build, so a fresher snapshot reprices the model with no code change.
 */
export function calibrateMultiples(snapshot: Snapshot): ModelConstants {
  const byCategory = new Map<string, number[]>();
  const byFamily = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    if (p.category !== null) {
      const list = byCategory.get(p.category) ?? [];
      list.push(ratio);
      byCategory.set(p.category, list);
      const family = familyOf(p.category);
      if (family !== null) {
        const flist = byFamily.get(family) ?? [];
        flist.push(ratio);
        byFamily.set(family, flist);
      }
    }
  }
  const categoryMultiples: Record<string, number> = {};
  for (const [category, values] of byCategory) {
    if (values.length >= 3) categoryMultiples[category] = round4(median(values));
  }
  const familyMultiples: Record<string, number> = {};
  for (const [family, values] of byFamily) {
    if (values.length >= 3) familyMultiples[family] = round4(median(values));
  }
  const globalMultiple = all.length > 0 ? round4(median(all)) : MODEL.base_multiple;
  return { ...MODEL, base_multiple: globalMultiple, category_multiples: categoryMultiples, family_multiples: familyMultiples };
}

/** The multiple one protocol is priced at: its category's, its family's, or the market's. */
export function multipleFor(category: string | null, model: ModelConstants): number {
  if (category !== null && model.category_multiples[category] !== undefined) return model.category_multiples[category]!;
  const family = familyOf(category);
  if (family !== null && model.family_multiples[family] !== undefined) return model.family_multiples[family]!;
  return model.base_multiple;
}

/** The three multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null; multiple: number } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const multiple = multipleFor(protocol.category, model);
  const base = protocol.tvl_usd * multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { implied, growthPct, growthMult, maturityMult, age, multiple };
}

// ---------------------------------------------------------- the board's universe

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are a product of another protocol's token, or an exchange itself. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Names that mark a wrapped or staked product, or begin with an exchange's name. */
const PRODUCT_NAME = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_NAME = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: pre-token, and not a versioned pool, a wrapped
 * or staked product of a traded token, a bridge wrapper, or an exchange page. The same test the
 * snapshot's own watchlist was drawn with, applied to the whole file instead of one TVL floor.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !VERSIONED.test(p.name) &&
    !(p.category !== null && PRODUCT_CATEGORIES.has(p.category)) &&
    !PRODUCT_NAME.test(p.name) &&
    !EXCHANGE_NAME.test(p.name)
  );
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const calibrated = model === MODEL ? calibrateMultiples(snapshot) : model;
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug is on the board, whatever the ranking rules say.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other genuinely pre-token protocol in the snapshot, at any size.
  // The snapshot's own floor is $5M of TVL, so the board runs from the giants down to the
  // small rooms where a launch is still cheap to farm.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const { implied, growthPct, growthMult, maturityMult, age, multiple } = impliedValue(p, snapshot.as_of, calibrated);
    return { p, implied, growthPct, growthMult, maturityMult, age, multiple };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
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
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: s.multiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

// ---------------------------------------------------------- farm plans

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** What one active week of transactions costs on a chain, in plain dollars. */
function weeklyGas(chain: string): string {
  switch (chain) {
    case 'Ethereum': return 'about $6–10 of gas a week at ordinary fees';
    case 'Solana': return 'under $0.25 of fees a week';
    case 'Base': case 'Arbitrum': case 'Optimism': return 'about $0.50–2 of gas a week';
    case 'Binance': return 'about $0.50–1.50 of gas a week';
    default: return 'about $1–4 of gas a week';
  }
}

/** The one-off cost of the first position transaction on a chain. */
function entryGas(chain: string): string {
  switch (chain) {
    case 'Ethereum': return 'about $8–15 of gas for the deposit and approvals';
    case 'Solana': return 'under $0.10 of fees';
    case 'Base': case 'Arbitrum': case 'Optimism': return 'about $0.30–1 of gas';
    default: return 'about $0.50–3 of gas';
  }
}

/** Working capital for one farm position, scaled to the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 2500;
  if (p.tvl_usd >= 250_000_000) return 1000;
  if (p.tvl_usd >= 50_000_000) return 500;
  if (p.tvl_usd >= 10_000_000) return 250;
  return 100;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category family's two core actions: opening the position, then deepening it. */
function actionsFor(p: SnapshotProtocol, capital: number, chain: string): { open: string; deepen: string } {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('curator') || c.includes('allocator') || c.includes('liquidity manager')) {
    return {
      open: `Deposit $${capital} of USDC into the largest ${name} vault on ${chain} — curator vaults route it across lending markets, and the deposit itself is the activity that counts.`,
      deepen: `Split a second $${Math.round(capital / 2)} across one more ${name} vault with a different strategy, so the wallet shows breadth as well as size.`,
    };
  }
  if (c.includes('lend') || c.includes('uncollateralized')) {
    return {
      open: `Supply $${capital} of USDC to ${name}'s main market on ${chain} and leave the supply position open.`,
      deepen: `Borrow about 30% against the supply and re-supply it once — a single loop, no leverage spiral — then repay before the final week so the record ends clean.`,
    };
  }
  if (c.includes('cdp') || c.includes('collateral')) {
    return {
      open: `Deposit $${capital} of collateral into ${name} on ${chain} and mint its stablecoin at a conservative ratio, under 50% of the liquidation line.`,
      deepen: `Use the minted stablecoin inside ${name}'s own ecosystem (a stability pool or a paired vault) rather than selling it, and top the collateral up if its price falls 15%.`,
    };
  }
  if (c.includes('dex')) {
    return {
      open: `Provide $${capital} of liquidity, split evenly between USDC and ETH, to ${name}'s busiest pool on ${chain}.`,
      deepen: `Route two swaps a week through ${name}'s own interface (not an aggregator) at $50–100 each, so the wallet carries both LP and trader history.`,
    };
  }
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('basis') || c.includes('interest rate')) {
    return {
      open: `Deposit $${capital} of USDC as margin on ${name} and open one small position — a quarter of the margin at most — hedged or delta-neutral where the venue allows it.`,
      deepen: `Trade to a steady weekly volume of about $${capital} in notional, in small clips across different days, and keep liquidation distance wide; volume consistency is what these venues record.`,
    };
  }
  if (c.includes('rwa')) {
    return {
      open: `Mint $${capital} of ${name}'s yield-bearing asset on ${chain}, completing its onboarding or KYC step first if the asset requires one.`,
      deepen: `Hold the asset in the same wallet and claim or compound its yield on the protocol's own schedule, so the holding period is visible on-chain.`,
    };
  }
  if (c.includes('yield') || c.includes('leveraged farm') || c === 'farm') {
    return {
      open: `Deposit $${capital} of USDC into ${name}'s highest-TVL vault on ${chain} and keep the vault shares in the farming wallet.`,
      deepen: `Harvest and re-deposit the yield once a fortnight rather than selling it — compounding wallets read as committed, not mercenary.`,
    };
  }
  if (c.includes('chain')) {
    return {
      open: `Bridge $${capital} of USDC to ${chain === p.name ? 'the chain' : chain} and make it the wallet's home chain for this farm: native gas token in place, first transactions done in its own apps.`,
      deepen: `Use two of the chain's native protocols a week (a swap and a lending deposit are enough) so the wallet's activity is spread across the ecosystem, not one contract.`,
    };
  }
  if (c.includes('prediction')) {
    return {
      open: `Fund $${capital} on ${name} and place two or three small positions in its most liquid markets.`,
      deepen: `Settle or roll each position as its market resolves instead of abandoning it — a completed history reads better than open dust.`,
    };
  }
  if (c.includes('insurance')) {
    return {
      open: `Buy $${capital} of cover from ${name} on ${chain} for a position you actually hold, and keep the policy NFT in the wallet.`,
      deepen: `Renew the cover once before it lapses, so the wallet shows two separate policy periods.`,
    };
  }
  if (c.includes('stable')) {
    return {
      open: `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the farming wallet.`,
      deepen: `Provide the stable asset to one of ${name}'s own liquidity pools as the second position, sized at half the first.`,
    };
  }
  return {
    open: `Deposit $${capital} of USDC into ${name} on ${chain} through its own app and keep the position open.`,
    deepen: `Repeat the core action once more in a later week at half size, so the wallet shows a pattern of use rather than a single visit.`,
  };
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time, sized from the
 * protocol's own record — its category sets the actions, its first chain sets the gas, its TVL
 * sets the capital, its age sets the hold. No step names anything the record does not carry.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const { open, deepen } = actionsFor(p, capital, chain);
  return [
    {
      text: `Start from a fresh wallet that holds only the funds for this farm, and fund it on ${chain} through the cheapest route you already trust (an exchange withdrawal straight to ${chain} beats bridging twice).`,
      cost: 'one withdrawal or bridge fee, typically $1–5',
      time: '10 minutes',
    },
    {
      text: open,
      cost: `$${capital} of working capital plus ${entryGas(chain)}`,
      time: '15 minutes to set up',
    },
    {
      text: deepen,
      cost: `$${Math.round(capital / 2)} more capital and ${entryGas(chain)}`,
      time: '10 minutes, in week two',
    },
    {
      text: `Show up weekly: one qualifying action a week — a deposit top-up, a harvest, a swap or a vote — on different days, never five actions in one hour.`,
      cost: weeklyGas(chain),
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so it appears in more than one weekly snapshot of the protocol, then check the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: `the $${capital} stays in the position; claiming itself is free`,
      time: `${hold} days of holding, 10 minutes to check`,
    },
    {
      text: `Log the wallet, the dates and every transaction hash in a farm diary as you go, so the position can be repeated, proved or unwound without guesswork.`,
      cost: 'nothing but the log',
      time: '5 minutes a week',
    },
  ];
}

// ---------------------------------------------------------- dashboard data

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    base_multiple: row.model.base_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const calibrated = model === MODEL ? calibrateMultiples(snapshot) : model;
  const board = buildBoard(snapshot, calibrated);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: calibrated,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    watchlist_slugs: snapshot.watchlist,
    universe_size: snapshot.protocols.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
