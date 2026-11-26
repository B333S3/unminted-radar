// Unminted dashboard: the ranked board, a detail view per protocol, and the
// live-token view that calibrates the model. Reads window.RADAR (written beside
// this page by the entry's program) and renders everything client-side.

if (!window.RADAR || !Array.isArray(window.RADAR.rows)) {
  document.getElementById('view').innerHTML =
    '<p style="color:var(--muted)">The dashboard data did not load — data.js is missing or unreadable. Re-run the program to regenerate it.</p>';
  throw new Error('Unminted: window.RADAR missing — data.js did not load');
}
const R = window.RADAR;
const rows = R.rows;
const watchlist = new Set(R.watchlist_slugs);
const bySlug = new Map(rows.map((r) => [r.slug, r]));

const state = { q: '', category: 'all', chain: 'all', sort: 'implied', watchOnly: false, tab: 'board' };

document.getElementById('snapshot-line').textContent =
  'snapshot ' + R.as_of + ' · DefiLlama · model ' + R.model_version;

// ---------------------------------------------------------------- formatting
function fmtUSD(n) {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
  return '$' + n;
}
function fmtPct(n) {
  if (n === null || n === undefined) return '—';
  const cls = n > 0 ? 'up' : n < 0 ? 'down' : '';
  return `<span class="${cls}">${n > 0 ? '+' : ''}${Number(n).toFixed(1)}%</span>`;
}
function fmtAge(days) {
  if (days === null || days === undefined) return 'unknown';
  if (days < 365) return Math.round(days / 30.4) + ' mo';
  return (days / 365).toFixed(1) + ' yrs';
}
function esc(s) {
  return String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

// ---------------------------------------------------------------- farm plans
// The same plan the board.json carries, regenerated here from the row's own
// figures: category sets the actions, first chain sets the gas, TVL sets the
// capital, age sets the hold. Mirrors lib/model.ts step for step.

function weeklyGas(chain) {
  switch (chain) {
    case 'Ethereum': return 'about $6–10 of gas a week at ordinary fees';
    case 'Solana': return 'under $0.25 of fees a week';
    case 'Base': case 'Arbitrum': case 'Optimism': return 'about $0.50–2 of gas a week';
    case 'Binance': return 'about $0.50–1.50 of gas a week';
    default: return 'about $1–4 of gas a week';
  }
}
function entryGas(chain) {
  switch (chain) {
    case 'Ethereum': return 'about $8–15 of gas for the deposit and approvals';
    case 'Solana': return 'under $0.10 of fees';
    case 'Base': case 'Arbitrum': case 'Optimism': return 'about $0.30–1 of gas';
    default: return 'about $0.50–3 of gas';
  }
}
function capitalFor(tvl) {
  if (tvl >= 1e9) return 2500;
  if (tvl >= 2.5e8) return 1000;
  if (tvl >= 5e7) return 500;
  if (tvl >= 1e7) return 250;
  return 100;
}
function holdDaysFor(age) {
  if (age === null || age === undefined) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}
function actionsFor(r, capital, chain) {
  const c = (r.category || '').toLowerCase();
  const name = r.name;
  if (c.includes('curator') || c.includes('allocator') || c.includes('liquidity manager')) return {
    open: `Deposit $${capital} of USDC into the largest ${name} vault on ${chain} — curator vaults route it across lending markets, and the deposit itself is the activity that counts.`,
    deepen: `Split a second $${Math.round(capital / 2)} across one more ${name} vault with a different strategy, so the wallet shows breadth as well as size.` };
  if (c.includes('lend') || c.includes('uncollateralized')) return {
    open: `Supply $${capital} of USDC to ${name}'s main market on ${chain} and leave the supply position open.`,
    deepen: `Borrow about 30% against the supply and re-supply it once — a single loop, no leverage spiral — then repay before the final week so the record ends clean.` };
  if (c.includes('cdp') || c.includes('collateral')) return {
    open: `Deposit $${capital} of collateral into ${name} on ${chain} and mint its stablecoin at a conservative ratio, under 50% of the liquidation line.`,
    deepen: `Use the minted stablecoin inside ${name}'s own ecosystem (a stability pool or a paired vault) rather than selling it, and top the collateral up if its price falls 15%.` };
  if (c.includes('dex')) return {
    open: `Provide $${capital} of liquidity, split evenly between USDC and ETH, to ${name}'s busiest pool on ${chain}.`,
    deepen: `Route two swaps a week through ${name}'s own interface (not an aggregator) at $50–100 each, so the wallet carries both LP and trader history.` };
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('basis') || c.includes('interest rate')) return {
    open: `Deposit $${capital} of USDC as margin on ${name} and open one small position — a quarter of the margin at most — hedged or delta-neutral where the venue allows it.`,
    deepen: `Trade to a steady weekly volume of about $${capital} in notional, in small clips across different days, and keep liquidation distance wide; volume consistency is what these venues record.` };
  if (c.includes('rwa')) return {
    open: `Mint $${capital} of ${name}'s yield-bearing asset on ${chain}, completing its onboarding or KYC step first if the asset requires one.`,
    deepen: `Hold the asset in the same wallet and claim or compound its yield on the protocol's own schedule, so the holding period is visible on-chain.` };
  if (c.includes('yield') || c.includes('leveraged farm') || c === 'farm') return {
    open: `Deposit $${capital} of USDC into ${name}'s highest-TVL vault on ${chain} and keep the vault shares in the farming wallet.`,
    deepen: `Harvest and re-deposit the yield once a fortnight rather than selling it — compounding wallets read as committed, not mercenary.` };
  if (c.includes('chain')) return {
    open: `Bridge $${capital} of USDC to ${chain === name ? 'the chain' : chain} and make it the wallet's home chain for this farm: native gas token in place, first transactions done in its own apps.`,
    deepen: `Use two of the chain's native protocols a week (a swap and a lending deposit are enough) so the wallet's activity is spread across the ecosystem, not one contract.` };
  if (c.includes('prediction')) return {
    open: `Fund $${capital} on ${name} and place two or three small positions in its most liquid markets.`,
    deepen: `Settle or roll each position as its market resolves instead of abandoning it — a completed history reads better than open dust.` };
  if (c.includes('insurance')) return {
    open: `Buy $${capital} of cover from ${name} on ${chain} for a position you actually hold, and keep the policy NFT in the wallet.`,
    deepen: `Renew the cover once before it lapses, so the wallet shows two separate policy periods.` };
  if (c.includes('stable')) return {
    open: `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the farming wallet.`,
    deepen: `Provide the stable asset to one of ${name}'s own liquidity pools as the second position, sized at half the first.` };
  return {
    open: `Deposit $${capital} of USDC into ${name} on ${chain} through its own app and keep the position open.`,
    deepen: `Repeat the core action once more in a later week at half size, so the wallet shows a pattern of use rather than a single visit.` };
}
function farmPlan(r) {
  const chain = r.chains.length ? r.chains[0] : 'its main chain';
  const capital = capitalFor(r.tvl_usd);
  const hold = holdDaysFor(r.age_days);
  const a = actionsFor(r, capital, chain);
  return [
    { text: `Start from a fresh wallet that holds only the funds for this farm, and fund it on ${chain} through the cheapest route you already trust (an exchange withdrawal straight to ${chain} beats bridging twice).`, cost: 'one withdrawal or bridge fee, typically $1–5', time: '10 minutes' },
    { text: a.open, cost: `$${capital} of working capital plus ${entryGas(chain)}`, time: '15 minutes to set up' },
    { text: a.deepen, cost: `$${Math.round(capital / 2)} more capital and ${entryGas(chain)}`, time: '10 minutes, in week two' },
    { text: `Show up weekly: one qualifying action a week — a deposit top-up, a harvest, a swap or a vote — on different days, never five actions in one hour.`, cost: weeklyGas(chain), time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days so it appears in more than one weekly snapshot of the protocol, then check the protocol's own points or rewards page and claim only from the link it publishes.`, cost: `the $${capital} stays in the position; claiming itself is free`, time: `${hold} days of holding, 10 minutes to check` },
    { text: `Log the wallet, the dates and every transaction hash in a farm diary as you go, so the position can be repeated, proved or unwound without guesswork.`, cost: 'nothing but the log', time: '5 minutes a week' },
  ];
}

// ---------------------------------------------------------------- board view
function categories() {
  return [...new Set(rows.map((r) => r.category || 'Uncategorised'))].sort();
}
function chains() {
  const set = new Set();
  rows.forEach((r) => r.chains.forEach((c) => set.add(c)));
  return [...set].sort();
}
function filteredRows() {
  let out = rows.filter((r) => {
    if (state.watchOnly && !watchlist.has(r.slug)) return false;
    if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
    if (state.chain !== 'all' && !r.chains.includes(state.chain)) return false;
    if (state.q) {
      const hay = (r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
      if (!hay.includes(state.q.toLowerCase())) return false;
    }
    return true;
  });
  const key = {
    implied: (r) => r.implied_value_usd,
    tvl: (r) => r.tvl_usd,
    growth: (r) => (r.change_7d === null ? -1e9 : r.change_7d),
    age: (r) => (r.age_days === null ? -1 : r.age_days),
  }[state.sort] || ((r) => r.implied_value_usd);
  out = out.sort((a, b) => key(b) - key(a));
  return out;
}

function modelStrip() {
  const m = R.model;
  const chips = Object.entries(m.category_multiples)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([c, v]) => `<span class="mult-chip">${esc(c)} <b>×${Number(v).toFixed(2)}</b></span>`)
    .join('');
  return `<section class="model-strip">
    <h2>How the radar prices a launch</h2>
    <p>A token that does not exist yet has no price — but its neighbours do. Unminted measures, from this snapshot's own live-token protocols, what the market pays per dollar locked in each category, then prices every pre-token protocol at its own category's measured multiple, tilted by its seven-day growth and by how long it has run with no token. Nothing is hand-picked: rerun the program on a fresher snapshot and the multiples re-measure themselves.</p>
    <p class="formula">implied value = TVL × category multiple × growth tilt × maturity tilt</p>
    <div class="mult-chips">${chips}<span class="mult-chip">whole market <b>×${Number(m.base_multiple).toFixed(2)}</b></span></div>
  </section>`;
}

function renderBoard() {
  const totalImplied = rows.reduce((s, r) => s + r.implied_value_usd, 0);
  const shown = filteredRows();
  const body = shown.map((r) => `<tr data-slug="${esc(r.slug)}">
    <td class="rank ${r.rank <= 3 ? 'top' : ''}">#${r.rank}</td>
    <td><span class="pname">${esc(r.name)}</span>${watchlist.has(r.slug) ? ' <span class="watch-dot" title="On the snapshot watchlist">●</span>' : ''}<br><span class="pcat">${esc(r.category || 'Uncategorised')}</span></td>
    <td>${r.chains.slice(0, 3).map((c) => `<span class="chain-tag">${esc(c)}</span>`).join('')}</td>
    <td class="num">${fmtUSD(r.tvl_usd)}</td>
    <td class="num">${fmtPct(r.change_7d)}</td>
    <td class="num">${fmtAge(r.age_days)}</td>
    <td class="num">×${Number(r.base_multiple).toFixed(2)}</td>
    <td class="num implied">${fmtUSD(r.implied_value_usd)}</td>
  </tr>`).join('');

  document.getElementById('view').innerHTML = `
  <section class="hero">
    <h1>Every token that <span class="hl">doesn't exist yet</span>, ranked by what its launch would be worth.</h1>
    <p class="lede">Unminted reads one frozen snapshot of ${R.universe_size} protocols and finds the ones still waiting for a token — excluding wrapped, staked and bridged products of tokens that already trade. Each one is priced by the model below and paired with the concrete steps to farm it before it launches.</p>
  </section>
  <div class="stat-grid">
    <div class="stat"><p class="k">Protocols ranked</p><p class="v">${R.board_size}</p><p class="n">pre-token, across ${categories().length} categories</p></div>
    <div class="stat"><p class="k">Watchlist covered</p><p class="v">${R.watchlist_size} / ${R.watchlist_size}</p><p class="n">every protocol ≥ ${fmtUSD(R.floor_usd)} TVL with no token</p></div>
    <div class="stat"><p class="k">Combined implied value</p><p class="v">${fmtUSD(totalImplied)}</p><p class="n">if every ranked protocol launched today</p></div>
    <div class="stat"><p class="k">Found early</p><p class="v">${R.early_size}</p><p class="n">below the watchlist floor, ranked anyway</p></div>
  </div>
  ${modelStrip()}
  <div class="view-tabs">
    <button type="button" data-tab="board" class="${state.tab === 'board' ? 'active' : ''}">Pre-token board</button>
    <button type="button" data-tab="live" class="${state.tab === 'live' ? 'active' : ''}">Already trading — the calibration set</button>
  </div>
  <div class="controls">
    <input type="search" id="f-q" placeholder="Search name, category or chain…" value="${esc(state.q)}" aria-label="Search protocols">
    <select id="f-category" aria-label="Filter by category">
      <option value="all">All categories</option>
      ${categories().map((c) => `<option value="${esc(c)}" ${state.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
    </select>
    <select id="f-chain" aria-label="Filter by chain">
      <option value="all">All chains</option>
      ${chains().map((c) => `<option value="${esc(c)}" ${state.chain === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
    </select>
    <select id="f-sort" aria-label="Sort the board">
      <option value="implied" ${state.sort === 'implied' ? 'selected' : ''}>Sort: implied value</option>
      <option value="tvl" ${state.sort === 'tvl' ? 'selected' : ''}>Sort: TVL</option>
      <option value="growth" ${state.sort === 'growth' ? 'selected' : ''}>Sort: 7d growth</option>
      <option value="age" ${state.sort === 'age' ? 'selected' : ''}>Sort: longest tokenless</option>
    </select>
    <label class="chk"><input type="checkbox" id="f-watch" ${state.watchOnly ? 'checked' : ''}> Watchlist only</label>
    <span id="shown-count">${shown.length} shown</span>
  </div>
  <div class="board-wrap">
    <table class="board">
      <thead><tr><th>#</th><th>Protocol</th><th>Chains</th><th class="num">TVL</th><th class="num">7d</th><th class="num">Tokenless for</th><th class="num">Multiple</th><th class="num">Implied value</th></tr></thead>
      <tbody>${body || '<tr><td colspan="8" style="padding:22px;text-align:center;color:var(--muted)">No protocol matches those filters. Loosen one and the radar sweeps again.</td></tr>'}</tbody>
    </table>
  </div>
  <p style="color:var(--faint);font-size:13.5px">● marks the snapshot's own watchlist. Click any row for the full model breakdown and its farm plan.</p>`;

  bindBoard();
}

function bindBoard() {
  const rerender = () => render();
  document.getElementById('f-q').addEventListener('input', (e) => {
    state.q = e.target.value;
    const pos = e.target.selectionStart;
    rerender();
    const el = document.getElementById('f-q');
    el.focus(); el.setSelectionRange(pos, pos);
  });
  document.getElementById('f-category').addEventListener('change', (e) => { state.category = e.target.value; rerender(); });
  document.getElementById('f-chain').addEventListener('change', (e) => { state.chain = e.target.value; rerender(); });
  document.getElementById('f-sort').addEventListener('change', (e) => { state.sort = e.target.value; rerender(); });
  document.getElementById('f-watch').addEventListener('change', (e) => { state.watchOnly = e.target.checked; rerender(); });
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; rerender(); }));
  document.querySelectorAll('tr[data-slug]').forEach((tr) => tr.addEventListener('click', () => { location.hash = '#/p/' + tr.dataset.slug; }));
}

// ---------------------------------------------------------------- live view
function renderLive() {
  const body = R.live.map((p) => {
    const ratio = p.mcap_usd && p.tvl_usd ? (p.mcap_usd / p.tvl_usd).toFixed(2) : '—';
    return `<tr>
      <td><span class="pname">${esc(p.name)}</span><br><span class="pcat">${esc(p.category || 'Uncategorised')}</span></td>
      <td>${p.chains.slice(0, 3).map((c) => `<span class="chain-tag">${esc(c)}</span>`).join('')}</td>
      <td class="num">${fmtUSD(p.tvl_usd)}</td>
      <td class="num">${fmtUSD(p.mcap_usd || 0)}</td>
      <td class="num">${fmtPct(p.change_7d)}</td>
      <td class="num">×${ratio}</td>
    </tr>`;
  }).join('');
  document.getElementById('view').innerHTML = `
  <section class="hero">
    <h1>Already trading — <span class="hl">the calibration set</span></h1>
    <p class="lede live-note">These protocols have tokens, so the radar never ranks them. They are shown because they are the evidence the model is built from: the category multiples on the board are the medians of this live market's market-cap-to-TVL ratios, category by category. If a category's live names reprice, the board reprices with them.</p>
  </section>
  <div class="view-tabs" style="margin-top:18px">
    <button type="button" data-tab="board">Pre-token board</button>
    <button type="button" data-tab="live" class="active">Already trading — the calibration set</button>
  </div>
  <div class="board-wrap">
    <table class="board">
      <thead><tr><th>Protocol</th><th>Chains</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">7d</th><th class="num">Cap / TVL</th></tr></thead>
      <tbody>${body}</tbody>
    </table>
  </div>`;
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; render(); }));
}

// ---------------------------------------------------------------- detail view
function renderDetail(slug) {
  const r = bySlug.get(slug);
  if (!r) { location.hash = '#/'; return; }
  const plan = farmPlan(r);
  const base = r.tvl_usd * r.base_multiple;
  document.getElementById('view').innerHTML = `
  <a class="back-link" href="#/">← Back to the board</a>
  <div class="detail-head">
    <h1>${esc(r.name)}</h1>
    <span class="pcat" style="font-size:15px">${esc(r.category || 'Uncategorised')} · ranked #${r.rank} of ${R.board_size}${watchlist.has(r.slug) ? ' · on the snapshot watchlist' : ''}</span>
  </div>
  <div class="stat-grid">
    <div class="stat"><p class="k">Implied launch value</p><p class="v" style="color:var(--green)">${fmtUSD(r.implied_value_usd)}</p><p class="n">what this launch would be worth at category prices</p></div>
    <div class="stat"><p class="k">TVL today</p><p class="v">${fmtUSD(r.tvl_usd)}</p><p class="n">across ${r.chains.length} chain${r.chains.length === 1 ? '' : 's'}: ${r.chains.map(esc).join(', ')}</p></div>
    <div class="stat"><p class="k">7-day TVL change</p><p class="v">${r.change_7d === null ? '—' : (r.change_7d > 0 ? '+' : '') + Number(r.change_7d).toFixed(1) + '%'}</p><p class="n">the momentum tilt in the model</p></div>
    <div class="stat"><p class="k">Tokenless for</p><p class="v">${fmtAge(r.age_days)}</p><p class="n">${r.listed_at ? 'tracked since ' + r.listed_at : 'listing date not recorded'}</p></div>
  </div>
  <div class="detail-grid">
    <section class="panel">
      <h2>The price, <span class="accent">step by step</span></h2>
      <div class="kv"><span class="k">TVL (snapshot)</span><span class="v">${fmtUSD(r.tvl_usd)}</span></div>
      <div class="kv"><span class="k">Category multiple — ${esc(r.category || 'market median')}</span><span class="v">×${Number(r.base_multiple).toFixed(2)}</span></div>
      <div class="kv"><span class="k">Base value at category prices</span><span class="v">${fmtUSD(Math.round(base))}</span></div>
      <div class="kv"><span class="k">Growth tilt (7d ${r.change_7d === null ? 'n/a' : Number(r.change_7d).toFixed(1) + '%'})</span><span class="v">×${Number(r.growth_multiplier).toFixed(2)}</span></div>
      <div class="kv"><span class="k">Maturity tilt (${fmtAge(r.age_days)} with no token)</span><span class="v">×${Number(r.maturity_multiplier).toFixed(2)}</span></div>
      <div class="model-math">implied = ${fmtUSD(r.tvl_usd)} × ${Number(r.base_multiple).toFixed(2)} × ${Number(r.growth_multiplier).toFixed(2)} × ${Number(r.maturity_multiplier).toFixed(2)}<br>= <b style="color:var(--green)">${fmtUSD(r.implied_value_usd)}</b></div>
      <p style="color:var(--muted);font-size:14px">The multiple is not a guess: ${R.model.category_multiples[r.category] === r.base_multiple
        ? `it is the median market-cap-to-TVL of the live ${esc(r.category || '')} protocols in this same snapshot, so it moves when the market does.`
        : `it is the median market-cap-to-TVL of this protocol's category family among the live protocols in this same snapshot — its own category has too few live names to price it directly — so it moves when the market does.`} Growth is clamped between −60% and +120% so one wild week cannot mint a ranking; maturity rewards protocols that have operated longest without a token, the ones whose launch is most overdue.</p>
    </section>
    <section class="panel">
      <h2>The farm plan, <span class="accent">step by step</span></h2>
      <ol class="farm">
        ${plan.map((s) => `<li>${esc(s.text)}<span class="meta"><b>Cost:</b> ${esc(s.cost)} · <b>Time:</b> ${esc(s.time)}</span></li>`).join('')}
      </ol>
      <p style="color:var(--muted);font-size:14px">Sized from this protocol's own record: its category sets the actions, ${esc(r.chains[0] || 'its main chain')} sets the gas, its TVL sets the working capital, its age sets the hold. Never pay anyone to "claim" an airdrop — claims come only from the protocol's own published links.</p>
    </section>
  </div>`;
  window.scrollTo({ top: 0 });
}

// ---------------------------------------------------------------- router
function render() {
  const hash = location.hash;
  if (hash.startsWith('#/p/')) { renderDetail(decodeURIComponent(hash.slice(4))); return; }
  if (state.tab === 'live') renderLive(); else renderBoard();
  window.scrollTo({ top: 0 });
}
window.addEventListener('hashchange', render);
render();
