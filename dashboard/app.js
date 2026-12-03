// LaunchScope's dashboard. It reads window.RADAR (the data.js main.ts writes beside dashboard/) and
// renders three views: the ranked pre-token board, the live-token peer set the model's multiples are
// learned from, and the model itself. Every figure on the page comes from that one dataset: no fetch,
// no network. The detail view recomputes a protocol's implied value from the snapshot figures and the
// model's stated constants, and says whether it lands on the number the board carries.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var C = DATA.constants;
  var app = document.getElementById('app');
  var state = { q: '', category: 'all', chain: 'all', wl: false, tab: 'board', sort: 'rank', dir: 1, selected: null };

  var plain = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return plain.format(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function ageText(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    return Math.max(0, Math.round(days)) + ' days';
  }
  function mult(x) { return 'x' + Number(x).toFixed(3); }

  // The model, restated in the page: the same four factors main.ts multiplies, from the same inputs.
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function growthOf(change) {
    var g = clamp(change === null || change === undefined ? 0 : change, C.growth_clamp_low, C.growth_clamp_high);
    return 1 + 0.5 * Math.sign(g) * Math.sqrt(Math.abs(g) / 100);
  }
  function maturityOf(age) {
    var a = age === null || age === undefined ? C.default_age_days : age;
    return C.maturity_base + (Math.min(Math.max(a, 0), C.maturity_days) / C.maturity_days) * C.maturity_span;
  }
  function reachOf(chainCount) {
    return 1 + C.reach_per_chain * Math.min(Math.max(chainCount - 1, 0), C.reach_max_extra);
  }
  function impliedOf(row) {
    return Math.max(1, Math.round(row.tvl_usd * row.category_multiple * growthOf(row.change_7d) * maturityOf(row.age_days) * reachOf(row.chains.length)));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined || child === false) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // ---- hash state: a view can be linked (and screenshotted) exactly as it stands ----
  function readHash() {
    var raw = window.location.hash.replace(/^#/, '');
    if (!raw) return;
    var p = new URLSearchParams(raw);
    if (p.get('q')) state.q = p.get('q');
    if (p.get('category')) state.category = p.get('category');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('wl') === '1') state.wl = true;
    if (p.get('tab')) state.tab = p.get('tab');
    if (p.get('p')) state.selected = p.get('p');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.wl) p.set('wl', '1');
    if (state.tab !== 'board') p.set('tab', state.tab);
    if (state.selected) p.set('p', state.selected);
    var s = p.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
  }

  // ---- filtering and sorting ----
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.wl && !r.on_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      return [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  function sorted(list) {
    var key = state.sort, dir = state.dir;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'change') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'mult') { av = a.category_multiple; bv = b.category_multiple; }
      else if (key === 'implied') { av = a.implied_value_usd; bv = b.implied_value_usd; }
      else { av = a.rank; bv = b.rank; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.rank - b.rank;
    });
  }

  // ---- chrome ----
  function topBar() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' },
        el('span', { class: 'ring', 'aria-hidden': 'true' }),
        el('span', { class: 'brand-name' }, 'Launch', el('em', { text: 'Scope' }))
      ),
      el('div', { class: 'top-meta' },
        el('span', null, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', null, 'Source ', el('b', { text: 'DefiLlama protocol index' })),
        el('span', null, 'Model ', el('b', { text: DATA.model_version }))
      )
    );
  }

  function lede() {
    var s = DATA.stats;
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', null, s.ranked + ' protocols with no token yet, ranked by ', el('span', { class: 'hl', text: 'what their launch would be worth' })),
        el('p', { text: 'Every pre-token protocol in the snapshot is scored, not a sample: the ' + s.watchlist + ' watchlist protocols above the $' + Math.round(DATA.floor_usd / 1e6) + 'M floor and ' + s.early + ' earlier ones below it. Each is priced from the live protocols of its own category, then adjusted for its week, its age and its reach. A row opens its model and its farm plan.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Protocols scanned' }), el('b', { text: String(s.protocols) })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token ranked' }), el('b', { text: String(s.ranked) })),
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: s.watchlist + ' / ' + s.watchlist })),
        el('div', { class: 'fact' }, el('span', { text: 'Live peers priced from' }), el('b', { text: String(s.peer_total) }))
      )
    );
  }

  function controls() {
    var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Uncategorised'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var catSel = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      cats.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    catSel.addEventListener('change', function () { state.category = catSel.value; writeHash(); render(); });
    var chainSel = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; writeHash(); render(); });
    var wlBox = el('input', { type: 'checkbox', id: 'wl', checked: state.wl ? 'checked' : null });
    wlBox.addEventListener('change', function () { state.wl = wlBox.checked; writeHash(); render(); });
    function tab(name, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === name ? 'true' : 'false', text: label, onclick: function () { state.tab = name; writeHash(); render(); } });
    }
    var count = state.tab === 'board' ? visibleRows().length + ' of ' + DATA.rows.length + ' rows shown'
      : state.tab === 'live' ? DATA.live.length + ' of ' + DATA.stats.live_total + ' live-token protocols shown'
      : DATA.multiples.length + ' category multiples learned';
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('label', { class: 'check' }, wlBox, 'Watchlist only'),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'View' }),
        el('div', { class: 'tabs' }, tab('board', 'Board'), tab('live', 'Live peers'), tab('model', 'Model'))),
      el('span', { class: 'count', text: count })
    );
  }

  function sortHead(key, label, numeric) {
    var arrow = state.sort === key ? (state.dir > 0 ? ' ^' : ' v') : '';
    return el('th', { scope: 'col', class: numeric ? 'num' : null },
      el('button', { type: 'button', onclick: function () {
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = (key === 'name' || key === 'rank') ? 1 : -1; }
        render();
      } }, label + arrow)
    );
  }

  // ---- board view ----
  function boardView() {
    var list = sorted(visibleRows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'Nothing on the radar matches that filter' }),
        el('p', { text: 'Clear the search, or widen the category and chain, to see the board again.' }),
        el('button', { class: 'button', type: 'button', text: 'Clear filters', onclick: function () {
          state.q = ''; state.category = 'all'; state.chain = 'all'; state.wl = false; writeHash(); render();
        } })
      ));
    }
    var top = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var chg = r.change_7d;
      var tr = el('tr', {
        class: 'clickable', tabindex: '0', 'data-selected': state.selected === r.slug ? 'true' : 'false',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'rank', text: String(r.rank) }),
        el('td', null, el('div', { class: 'pname' },
          el('span', null, el('b', { text: r.name }), r.on_watchlist ? el('span', { class: 'wl', text: 'WATCHLIST' }) : null),
          el('span', { class: 'sub', text: (r.category || 'Uncategorised') + ' · ' + (r.chains.length ? r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') : 'no chain recorded') })
        )),
        el('td', { class: 'num', text: usd(r.tvl_usd) }),
        el('td', { class: 'num ' + (chg === null ? '' : chg >= 0 ? 'pos' : 'neg'), text: pct(chg) }),
        el('td', { class: 'num', text: ageText(r.age_days) }),
        el('td', { class: 'num', text: mult(r.category_multiple) }),
        el('td', { class: 'num' }, el('div', { class: 'implied' },
          el('span', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / top) * 100)) + '%' })),
          el('b', { text: usd(r.implied_value_usd) })
        )),
        el('td', null, el('span', { class: 'chip ' + r.signal.toLowerCase(), text: r.signal }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', { text: 'Pre-token protocols ranked by implied value: what a launch would be worth if the record stayed as it is. Select any row for its model breakdown and farm plan.' }),
        el('thead', null, el('tr', null,
          sortHead('rank', 'Rank'), sortHead('name', 'Protocol'), sortHead('tvl', 'TVL', true),
          sortHead('change', '7d TVL', true), sortHead('age', 'Age', true), sortHead('mult', 'Peer multiple', true),
          sortHead('implied', 'Implied value', true), el('th', { scope: 'col', text: 'Signal' })
        )),
        tbody
      )
    ));
  }

  // ---- live peers view ----
  function liveView() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('div', { class: 'pname' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Uncategorised') + ' · ' + (r.chains.length ? r.chains.slice(0, 3).join(', ') : 'no chain recorded') })
        )),
        el('td', { class: 'num', text: usd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: pct(r.change_7d) }),
        el('td', { class: 'num', text: usd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.mcap_tvl === null ? 'n/a' : mult(r.mcap_tvl) }),
        el('td', null, el('span', { class: 'chip live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', { text: 'The peer set: protocols whose token already trades are never ranked by the model. Their market caps are facts, and the medians of their market-cap-to-TVL ratios are what price the pre-token board.' }),
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', class: 'num', text: 'TVL' }),
          el('th', { scope: 'col', class: 'num', text: '7d TVL' }), el('th', { scope: 'col', class: 'num', text: 'Market cap' }),
          el('th', { scope: 'col', class: 'num', text: 'Mcap / TVL' }), el('th', { scope: 'col', text: 'Token' })
        )),
        tbody
      )
    ));
  }

  // ---- model view ----
  function modelView() {
    var maxApplied = Math.max.apply(null, DATA.multiples.map(function (m) { return m.applied; })) || 1;
    var tbody = el('tbody');
    DATA.multiples.forEach(function (m) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('b', { text: m.category })),
        el('td', { class: 'num', text: String(m.peers) }),
        el('td', { class: 'num', text: mult(m.median) }),
        el('td', { class: 'num' }, el('div', { class: 'implied' },
          el('span', { class: 'bar mult-bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((m.applied / maxApplied) * 100)) + '%' })),
          el('b', { text: mult(m.applied) })
        ))
      ));
    });
    return el('section', { class: 'panel model-body' },
      el('h2', { text: 'How LaunchScope prices a launch that has not happened' }),
      el('p', null,
        'A protocol with no token has no price, so the model borrows one from its kind. For each category it takes the protocols whose token already trades and works out the ',
        el('b', { text: 'median market cap per dollar of TVL' }),
        '; that median, shrunk toward the market-wide median when a category has few peers to learn from (' + C.shrink_peers + ' phantom peers at the global median) and clamped between x' + C.multiple_min + ' and x' + C.multiple_max + ', is the category multiple. Three factors from the protocol\u2019s own record then adjust it: a square-root-damped reading of its seven-day TVL change, a maturity factor for how long it has run with no token, and a small reach premium for each chain past the first.'
      ),
      el('div', { class: 'formula', text: 'implied = round( TVL x category_multiple x (1 + 0.5 * sign(g) * sqrt(|g|/100)) x (0.70 + 0.30 * min(age, 1460)/1460) x (1 + 0.04 * extra_chains) )' }),
      el('p', { text: 'g is the seven-day TVL change clamped to [' + C.growth_clamp_low + ', ' + C.growth_clamp_high + ']; age is the days since DefiLlama first tracked the protocol (' + C.default_age_days + ' days when it records none); extra_chains counts chains past the first, up to ' + C.reach_max_extra + '. One function scores every row: no protocol is named, weighted or excluded by hand, and the detail view of any row recomputes its number from these constants so the page and the board can be checked against each other.' }),
      el('h2', { text: 'The multiples this snapshot taught' }),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', class: 'num', text: 'Live peers' }),
            el('th', { scope: 'col', class: 'num', text: 'Median mcap / TVL' }), el('th', { scope: 'col', class: 'num', text: 'Applied multiple' })
          )),
          tbody
        )
      ),
      el('p', { class: 'note', text: 'Categories with no live peer in the snapshot take the market-wide median multiple. Implied value is this model\u2019s claim about a launch that may never happen; it is not a price, a prediction or advice.' })
    );
  }

  // ---- detail view ----
  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); render(); });

  function splitStep(s) {
    var ci = s.indexOf('. Cost: ');
    if (ci < 0) return { action: s, cost: null, time: null };
    var rest = s.slice(ci + '. Cost: '.length);
    var ti = rest.indexOf('. Time: ');
    if (ti < 0) return { action: s.slice(0, ci) + '.', cost: rest.replace(/\.$/, ''), time: null };
    return { action: s.slice(0, ci) + '.', cost: rest.slice(0, ti), time: rest.slice(ti + '. Time: '.length).replace(/\.$/, '') };
  }

  function factorRow(label, detail, value, frac, amber) {
    return el('div', { class: 'factor' },
      el('span', null, el('b', { text: label }), el('br'), detail),
      el('span', { class: 'fbar' + (amber ? ' amber' : ''), 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, Math.min(100, Math.round(frac * 100))) + '%' })),
      el('b', { text: value })
    );
  }

  function openDetail(slug) {
    var row = null;
    DATA.rows.forEach(function (r) { if (r.slug === slug) row = r; });
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'kick', text: 'Rank ' + row.rank + ' of ' + DATA.rows.length + (row.on_watchlist ? ' · on the watchlist' : ' · early radar, below the floor') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Uncategorised') + ' · ' + (row.chains.length ? row.chains.join(', ') : 'no chain recorded') + ' · first tracked ' + (row.listed_at || 'on an unrecorded date') })
      ),
      el('button', { class: 'close', type: 'button', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    var recomputed = impliedOf(row);
    var base = row.tvl_usd * row.category_multiple;
    dialog.appendChild(el('section', { class: 'detail-sec' },
      el('h3', { text: 'The model, line by line' }),
      el('div', { class: 'factors' },
        factorRow('TVL', 'the snapshot\u2019s figure', usd(row.tvl_usd), Math.min(1, row.tvl_usd / 5e9), false),
        factorRow('Peer multiple', row.peer_count + ' live ' + (row.category || 'Uncategorised') + (row.peer_count === 1 ? ' peer' : ' peers') + ' priced it', mult(row.category_multiple), row.category_multiple / C.multiple_max, false),
        factorRow('Peer-priced base', 'TVL x the category multiple', usd(Math.round(base)), Math.min(1, base / 5e9), false),
        factorRow('Growth factor', 'seven-day TVL change ' + pct(row.change_7d) + ', damped', 'x' + growthOf(row.change_7d).toFixed(3), (growthOf(row.change_7d) - 0.6) / 0.9, false),
        factorRow('Maturity factor', ageText(row.age_days) + ' run with no token', 'x' + maturityOf(row.age_days).toFixed(3), (maturityOf(row.age_days) - C.maturity_base) / C.maturity_span, false),
        factorRow('Reach factor', row.chains.length + (row.chains.length === 1 ? ' chain' : ' chains') + ' of deployment', 'x' + reachOf(row.chains.length).toFixed(3), (reachOf(row.chains.length) - 1) / (C.reach_per_chain * C.reach_max_extra), false),
        el('div', { class: 'factor total' },
          el('span', null, el('b', { text: 'Implied value' }), el('br'), 'if the record stayed as it is'),
          el('span', { class: 'fbar amber', 'aria-hidden': 'true' }, el('i', { style: 'width:100%' })),
          el('b', { text: usd(row.implied_value_usd) })
        )
      ),
      el('p', { class: 'note', text: 'Model ' + DATA.model_version + ': this page recomputes the row from the snapshot figures and the stated constants and gets ' + usd(recomputed) + (recomputed === row.implied_value_usd ? ' - the same figure the board carries.' : ' - which differs from the board, so the data would be stale.') + ' Signal: ' + row.signal + '. An implied value is a model\u2019s claim, not a price.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-sec' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var parts = splitStep(s);
        return el('li', null, el('div', null,
          el('span', { class: 'act', text: parts.action }),
          el('span', { class: 'meta' },
            parts.cost ? el('span', null, 'Cost ', el('b', { text: parts.cost })) : null,
            parts.time ? el('span', null, 'Time ', el('b', { text: parts.time })) : null
          )
        ));
      }))
    ));
    if (!dialog.isConnected) app.appendChild(dialog);
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
  }

  function foot() {
    return el('p', { class: 'foot', text: 'Data: ' + DATA.source + '. The watchlist is DefiLlama\u2019s record of protocols with at least ' + usd(DATA.floor_usd) + ' of TVL and no token on record; this board says a protocol records no token, never that it has none - a wrapped or staked product of a token that trades is set aside, not ranked. Implied values are the model\u2019s own claims, stated so they can be argued with.' });
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(topBar());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'board' ? boardView() : state.tab === 'live' ? liveView() : modelView());
    shell.appendChild(foot());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
})();
