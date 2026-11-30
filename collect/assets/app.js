// Click or press Enter on a column header to sort; type in a filter box to narrow a table.
for (const table of document.querySelectorAll('table.sortable')) {
  const headers = [...table.tHead.rows[0].cells];
  headers.forEach((th, index) => {
    th.tabIndex = 0;
    if (!th.hasAttribute('aria-sort')) th.setAttribute('aria-sort', 'none');
    const sort = () => {
      const direction = th.getAttribute('aria-sort') === 'descending' ? 'ascending' : 'descending';
      headers.forEach((h) => h.setAttribute('aria-sort', 'none'));
      th.setAttribute('aria-sort', direction);
      const numeric = th.dataset.type === 'num';
      const key = (row) => {
        const cell = row.cells[index];
        const raw = cell.dataset.v ?? cell.textContent.trim();
        if (!numeric) return raw.toLowerCase();
        return raw === '' ? -Infinity : Number(raw);
      };
      const sign = direction === 'ascending' ? 1 : -1;
      const rows = [...table.tBodies[0].rows].sort((a, b) => {
        const x = key(a);
        const y = key(b);
        return (x < y ? -1 : x > y ? 1 : 0) * sign;
      });
      table.tBodies[0].append(...rows);
    };
    th.addEventListener('click', sort);
    th.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        sort();
      }
    });
  });
}

// A table that fits its card keeps its header in view as the page scrolls; one that doesn't
// (narrow screens) scrolls sideways inside its card instead.
// Cards are looked up each time, since the watchlist builds its tables after the page loads.
const fit = () => {
  for (const card of document.querySelectorAll('.card')) {
    const table = card.querySelector('table');
    if (table) card.classList.toggle('fits', table.offsetWidth <= card.clientWidth + 1);
  }
};
fit();
addEventListener('resize', fit);
addEventListener('toggle', fit, true); // a table inside <details> has no width until it opens

// Phones show each table's key columns; the button above a table shows the rest, which then scroll under
// its name column. The choice is kept per table in this browser, so Stake opens the way it was left.
const store = {
  get: (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key, value) => {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {}
  },
};
const bindColumns = (button) => {
  const card = button.nextElementSibling;
  const key = `columns:${card.querySelector('table').id}`;
  const show = (all) => {
    card.classList.toggle('all', all);
    button.setAttribute('aria-pressed', String(all));
    button.textContent = all ? 'Fewer columns' : `All ${button.dataset.n} columns`;
  };
  if (store.get(key) === 'all') show(true);
  button.addEventListener('click', () => {
    const all = !card.classList.contains('all');
    show(all);
    store.set(key, all ? 'all' : null);
    fit();
  });
};
for (const button of document.querySelectorAll('.all-cols')) bindColumns(button);
fit();

for (const input of document.querySelectorAll('input[data-filter]')) {
  const table = document.getElementById(input.dataset.filter);
  if (!table) continue;
  input.addEventListener('input', () => {
    const query = input.value.trim().toLowerCase();
    for (const row of table.tBodies[0].rows) {
      const link = row.querySelector('a[href]');
      const haystack = `${link ? link.getAttribute('href') : ''} ${row.textContent}`.toLowerCase();
      row.hidden = query !== '' && !haystack.includes(query);
    }
  });
  // A link can arrive filtered, such as an exchange's accounts from Flows: ?filter=Kraken
  const preset = new URLSearchParams(location.search).get('filter');
  if (preset) {
    input.value = preset;
    input.dispatchEvent(new Event('input'));
  }
}

// Search: everything with a page here, from data/search.json (loaded the first time the box is used).
// Any other address goes to the live lookup; any other number to Lora. Built with textContent only:
// names come from token creators and NFD owners.
const LORA = 'https://lora.algokit.io/mainnet';
const ADDRESS = /^[A-Z2-7]{58}$/;
// An NFD name: lowercase letters and digits, with any segments, ending in .algo (like algotables.algo).
const NFD = /^[a-z0-9]+(\.[a-z0-9]+)*\.algo$/;
const shortAddress = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;
const box = document.querySelector('.site-search');
const root = box ? box.dataset.root : '';
let searchIndex = null;
let indexLoading = null;
const loadIndex = () =>
  (indexLoading ??= fetch(`${root}data/search.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      searchIndex = j;
      if (j) for (const list of [j.accounts, j.tokens, j.projects, j.apps, j.validators ?? []]) for (const row of list) row.push(row.map((v) => (typeof v === 'string' ? v.toLowerCase() : '')).join(' '));
      return j;
    })
    .catch(() => null));

function findMatches(text) {
  const query = text.trim();
  if (!query) return [];
  const lower = query.toLowerCase();
  const upper = query.toUpperCase();
  const scored = [];
  const score = (name, haystack) => {
    const n = (name ?? '').toLowerCase();
    if (n && n === lower) return 3;
    if (n && n.startsWith(lower)) return 2;
    return haystack.includes(lower) ? 1 : 0;
  };
  if (searchIndex) {
    for (const [address, name, hay] of searchIndex.accounts) {
      const s = address === upper ? 5 : score(name, hay);
      if (s) scored.push([s, { kind: 'Account', name: name ?? shortAddress(address), sub: name ? shortAddress(address) : '', href: `${root}account/${address}/`, key: address }]);
    }
    for (const [id, name, unit, , hay] of searchIndex.tokens) {
      const s = String(id) === query ? 5 : Math.max(score(name, hay), score(unit, ''));
      if (s) scored.push([s, { kind: 'Token', name: name || unit || `ASA ${id}`, sub: `${name && unit ? `${unit} · ` : ''}${id}`, href: `${root}token/${id}/`, key: String(id) }]);
    }
    for (const [slug, name, hay] of searchIndex.projects) {
      const s = score(name, hay);
      if (s) scored.push([s, { kind: 'Project', name, sub: '', href: `${root}project/${slug}/`, key: slug }]);
    }
    for (const [id, name, slug, hay] of searchIndex.apps) {
      const s = String(id) === query ? 5 : score(name, hay);
      if (s) scored.push([s, { kind: 'App', name: name ?? `App ${id}`, sub: `${id}, on its project's page`, href: `${root}project/${slug}/`, key: String(id) }]);
    }
    for (const [id, name, hay] of searchIndex.validators ?? []) {
      const s = score(name, `${hay} réti ${id} reti ${id}`);
      if (s) scored.push([s, { kind: 'Validator', name, sub: `Réti validator ${id}`, href: `${root}stake/reti/${id}/`, key: `reti-${id}` }]);
    }
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].name.length - b[1].name.length);
  const out = scored.slice(0, 8).map(([, item]) => item);
  if (ADDRESS.test(upper) && !out.some((x) => x.key === upper)) {
    out.unshift({ kind: 'Address', name: 'Look it up live', sub: shortAddress(upper), href: `${root}lookup/?address=${upper}` });
  }
  // Most people know their NFD better than their address, so an NFD without a page here is looked up live too.
  if (NFD.test(lower) && !out.some((x) => x.kind === 'Account' && x.name.toLowerCase() === lower)) {
    out.unshift({ kind: 'NFD', name: 'Look it up live', sub: lower, href: `${root}lookup/?nfd=${encodeURIComponent(lower)}`, key: lower });
  }
  if (/^\d+$/.test(query) && !out.some((x) => x.key === query)) {
    out.push({ kind: 'Lora', name: `Token ${query}`, sub: 'on Lora', href: `${LORA}/asset/${query}` });
    out.push({ kind: 'Lora', name: `App ${query}`, sub: 'on Lora', href: `${LORA}/application/${query}` });
  }
  return out;
}

if (box) {
  const input = box.querySelector('input');
  const list = box.querySelector('.results');
  let active = -1;
  const links = () => [...list.querySelectorAll('a')];
  const highlight = (i) => {
    const all = links();
    active = all.length ? (i + all.length) % all.length : -1;
    all.forEach((a, k) => a.classList.toggle('active', k === active));
  };
  const show = () => {
    const query = input.value.trim();
    list.replaceChildren();
    active = -1;
    if (!query) {
      list.hidden = true;
      return;
    }
    const matches = findMatches(query);
    for (const m of matches) {
      const a = document.createElement('a');
      a.href = m.href;
      for (const [cls, text] of [['kind', m.kind], ['name', m.name], ['sub', m.sub]]) {
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = text;
        a.append(span);
      }
      const li = document.createElement('li');
      li.append(a);
      list.append(li);
    }
    if (!matches.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = searchIndex ? 'Nothing here by that name. Paste an address or an NFD (like algotables.algo) to look it up live.' : 'Loading…';
      list.append(li);
    }
    list.hidden = false;
  };
  input.addEventListener('focus', () => loadIndex().then(show));
  input.addEventListener('input', () => {
    show();
    if (!searchIndex) loadIndex().then(show);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      highlight(active + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = links()[active >= 0 ? active : 0];
      if (target) location.href = target.href;
    } else if (event.key === 'Escape') {
      list.hidden = true;
      input.blur();
    }
  });
  document.addEventListener('click', (event) => {
    if (!box.contains(event.target)) list.hidden = true;
  });
  // "/" jumps to the search box from anywhere but another input.
  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) {
      event.preventDefault();
      input.focus();
    }
  });
}

// The live lookup: any address's balance, status and tokens, asked of Nodely by this browser.
const lookup = document.getElementById('lookup');
if (lookup) {
  const out = document.getElementById('lookup-out');
  const title = document.getElementById('lookup-title');
  const sub = document.getElementById('lookup-sub');
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const algo = (micro) => (micro / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const say = (text) => out.replaceChildren(el('p', { className: 'muted', textContent: text }));
  const params = new URLSearchParams(location.search);
  const address = (params.get('address') ?? '').trim().toUpperCase();
  const nfd = (params.get('nfd') ?? '').trim().toLowerCase();
  (async () => {
    // An NFD name is looked up on NFDomains, then its account is looked up like any address.
    if (nfd && !address) {
      if (!NFD.test(nfd)) return say("That isn't an NFD name: NFDs are lowercase letters and digits ending in .algo, like algotables.algo.");
      if (box) box.querySelector('input').value = nfd;
      say(`Looking up ${nfd}…`);
      let to = null;
      try {
        const res = await fetch(`https://api.nf.domains/nfd/${encodeURIComponent(nfd)}?view=tiny`);
        if (res.status === 404) return say(`No NFD is named ${nfd}. Check it for typos.`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = await res.json();
        to = j.depositAccount ?? j.owner ?? null;
      } catch {
        return say("Couldn't reach NFDomains just now. Try again in a minute.");
      }
      if (!to || !ADDRESS.test(to)) return say(`${nfd} doesn't point at an account.`);
      location.replace(`${root}lookup/?address=${to}`);
      return;
    }
    if (!address) return;
    if (!ADDRESS.test(address)) return say("That isn't an Algorand address: it should be 58 letters and digits.");
    if (box) box.querySelector('input').value = address;
    const index = await loadIndex();
    if (index?.accounts.some(([a]) => a === address)) {
      location.replace(`${root}account/${address}/`);
      return;
    }
    say('Asking the chain…');
    let account;
    let holdings = [];
    try {
      const res = await fetch(`${lookup.dataset.algod}/v2/accounts/${address}?exclude=all`);
      if (res.status === 400 || res.status === 404) return say("The chain doesn't recognise that address. Check it for typos.");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      account = await res.json();
    } catch {
      return say("Couldn't reach Nodely's public API just now. Try again in a minute.");
    }
    try {
      const res = await fetch(`${lookup.dataset.indexer}/v2/accounts/${address}/assets?limit=1000`);
      if (res.ok) holdings = (await res.json()).assets ?? [];
    } catch {}
    let name = null;
    try {
      const res = await fetch(`https://api.nf.domains/nfd/lookup?address=${address}&view=tiny`);
      if (res.ok) name = (await res.json())?.[address]?.name ?? null;
    } catch {}

    document.title = `${name ?? shortAddress(address)} · ALGO Tables`;
    title.textContent = name ?? shortAddress(address);
    if (!name) title.className = 'addr-title';
    sub.textContent = `Live from the chain at round ${Number(account.round).toLocaleString('en-US')}`;
    const online = account.status === 'Online';
    // A node's record. Rounds read as times at the site's recent block time, passed on by the page.
    const round = Number(account.round);
    const blockTime = Number(lookup.dataset.blockTime) || 0;
    const onlineStake = Number(lookup.dataset.online) || 0;
    const stake = account.amount / 1e6;
    const count = (v) => Number(v).toLocaleString('en-US');
    const span = (sec) => {
      const h = sec / 3600;
      if (h < 1) {
        const m = Math.max(1, Math.round(h * 60));
        return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
      }
      const t = h < 10 ? Math.round(h * 10) / 10 : Math.round(h);
      if (h < 48) return `${t} ${t === 1 ? 'hour' : 'hours'}`;
      return `${Math.round(h / 24)} days`;
    };
    const ago = (r) => (blockTime ? `, about ${span((round - r) * blockTime)} ago` : '');
    const lastBlock = account['last-proposed'] ?? 0;
    const lastBeat = account['last-heartbeat'] ?? 0;
    const keyLast = account.participation?.['vote-last-valid'] ?? 0;
    const eligible = Boolean(account['incentive-eligible']);
    // A block pays its proposer only while the proposer holds 30,000 to 70 million ALGO.
    const outside = eligible ? (stake < 30_000 ? 'under 30,000' : stake > 70_000_000 ? 'over 70 million' : null) : null;
    const share = online && onlineStake ? stake / onlineStake : 0;
    const node = online || lastBlock || keyLast;
    // The chance a working node with its stake goes this long without a block: (1 - share)^rounds. The protocol
    // counts a heartbeat like a block when it judges an account absent, and going online sets one just ahead.
    const seen = Math.max(lastBlock, lastBeat);
    const chance = share && seen && round > seen ? Math.exp((round - seen) * Math.log1p(-share)) : 1;
    const odds = chance < 0.0001 ? 'less than 0.01%' : `only ${(chance * 100).toFixed(chance >= 0.001 ? 1 : 2)}%`;
    const tokens = new Map((index?.tokens ?? []).map(([id, n, unit, decimals]) => [id, { n, unit, decimals }]));
    const held = holdings.filter((h) => h.amount > 0);
    const known = held.filter((h) => tokens.has(h['asset-id']));
    const tile = (label, value, note) => el('div', { className: 'tile' }, el('div', { className: 'label', textContent: label }), el('div', { className: 'value', textContent: value }), ...(note ? [el('div', { className: 'note', textContent: note })] : []));
    const row = (label, ...value) => el('tr', {}, el('th', { scope: 'row', textContent: label }), el('td', {}, ...value));
    const facts = [
      row('Address', el('span', { className: 'addr full', textContent: address })),
      row('Status', online ? 'Online: its ALGO counts toward consensus' : account.status === 'Offline' ? 'Offline' : "Not taking part in consensus"),
      ...(node ? [
        row('Takes rewards', eligible
          ? (outside ? `Yes, but it holds ${outside} ALGO, so its blocks earn nothing: a block pays only while its proposer holds 30,000 to 70 million ALGO` : 'Yes: its blocks earn the proposer payout')
          : 'No: its blocks earn no payout. An account opts in by paying a 2 ALGO fee when it registers its keys'),
        row('Last block', lastBlock ? `Round ${count(lastBlock)}${ago(lastBlock)}` : 'None on record'),
        row('Last heartbeat', !lastBeat ? 'None on record' : lastBeat > round ? `Round ${count(lastBeat)}, set just ahead when it went online or added stake` : `Round ${count(lastBeat)}${ago(lastBeat)}`),
        row('Participation key', !keyLast ? 'None registered' : keyLast <= round ? `Expired at round ${count(keyLast)}${online ? ": it can't propose until it registers a new key" : ''}` : `Valid until round ${count(keyLast)}${blockTime ? `, about ${new Date(Date.now() + (keyLast - round) * blockTime * 1000).toISOString().slice(0, 10)}` : ''}`),
      ] : []),
      row('Minimum balance', `${algo(account['min-balance'] ?? 0)} ALGO`),
      ...(account['auth-addr'] ? [row('Signed for by', el('a', { href: `${root}lookup/?address=${account['auth-addr']}`, textContent: shortAddress(account['auth-addr']) }), ' (rekeyed)')] : []),
      row('Apps', `opted into ${Number(account['total-apps-opted-in'] ?? 0).toLocaleString('en-US')}, created ${Number(account['total-created-apps'] ?? 0).toLocaleString('en-US')}`),
      row('Tokens created', Number(account['total-created-assets'] ?? 0).toLocaleString('en-US')),
    ];
    const parts = [
      ...(chance < 0.001 ? [el('p', { className: 'finding', textContent: `No block or heartbeat in ${blockTime ? span((round - seen) * blockTime) : `${count(round - seen)} rounds`}: at its stake, a working node goes that long without one ${odds} of the time. Its node may be down.` })] : []),
      el('p', { className: 'finding', textContent: `${name ?? shortAddress(address)} holds ${algo(account.amount)} ALGO${online ? `, online${account['incentive-eligible'] ? ' and taking rewards' : ''}` : ''}.` }),
      el('p', { className: 'links' }, 'Its full history is on ', el('a', { href: `${LORA}/account/${address}`, textContent: 'Lora' }), '.'),
      el('div', { className: 'tiles' },
        tile('ALGO', algo(account.amount)),
        tile('Status', online ? 'Online' : account.status === 'Offline' ? 'Offline' : 'Not participating', online ? (account['incentive-eligible'] ? 'takes rewards' : 'takes no rewards') : ''),
        ...(online ? [tile('Last block', lastBlock ? (blockTime ? `${span((round - lastBlock) * blockTime)} ago` : `Round ${count(lastBlock)}`) : 'None yet', share && blockTime ? `one expected about every ${span(blockTime / share).replace(/^1 /, '')}` : '')] : []),
        tile('Tokens held', held.length.toLocaleString('en-US'), `opted into ${Number(account['total-assets-opted-in'] ?? holdings.length).toLocaleString('en-US')}`)),
      el('h2', { textContent: 'The account now' }),
      el('div', { className: 'card' }, el('table', { className: 'facts' }, el('tbody', {}, ...facts))),
    ];
    if (known.length) {
      known.sort((a, b) => b.amount / 10 ** (tokens.get(b['asset-id']).decimals ?? 0) - a.amount / 10 ** (tokens.get(a['asset-id']).decimals ?? 0));
      const rows = known.map((h) => {
        const t = tokens.get(h['asset-id']);
        const label = t.n || t.unit || `ASA ${h['asset-id']}`;
        const amount = h.amount / 10 ** (t.decimals ?? 0);
        return el('tr', {},
          el('td', {}, el('a', { className: 'tok', href: `${root}token/${h['asset-id']}/`, textContent: label }), el('span', { className: 'muted sub', textContent: `${t.n && t.unit ? `${t.unit} · ` : ''}${h['asset-id']}` })),
          el('td', { className: 'num', textContent: amount.toLocaleString('en-US', { maximumFractionDigits: 4 }) }));
      });
      parts.push(
        el('h2', { textContent: 'Tokens with pages here' }),
        el('div', { className: 'card' }, el('table', { id: 'lookup-tokens' }, el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'Token' }), el('th', { scope: 'col', className: 'num', textContent: 'Amount' }))), el('tbody', {}, ...rows))),
        el('p', { className: 'downloads', textContent: `${held.length - known.length ? `It holds ${(held.length - known.length).toLocaleString('en-US')} other ${held.length - known.length === 1 ? 'token' : 'tokens'} too, listed on Lora. ` : ''}Amounts as of round ${Number(account.round).toLocaleString('en-US')}.` }),
      );
    }
    parts.push(el('p', { className: 'downloads', textContent: "ALGO Tables keeps a page for every account its tables list. This address isn't one of them, so your browser asked the chain for it directly, through Nodely's public API." }));
    out.replaceChildren(...parts);
  })();
}

// The watchlist: accounts, tokens and projects watched in this browser, kept as "kind:id" keys with the name
// each had when it was added. Nothing leaves the browser but the chain lookups for the watched accounts.
const watchList = () => {
  try {
    const list = JSON.parse(store.get('watchlist') ?? '[]');
    return Array.isArray(list) ? list.filter((w) => typeof w?.k === 'string') : [];
  } catch {
    return [];
  }
};
const saveWatch = (list) => store.set('watchlist', list.length ? JSON.stringify(list) : null);
const watchCount = () => {
  const link = document.querySelector('.watch-link');
  if (!link) return;
  link.querySelector('.count')?.remove();
  const n = watchList().length;
  if (n) link.append(Object.assign(document.createElement('span'), { className: 'count', textContent: String(n) }));
};
watchCount();

// A Watch button under the heading of each account, token and project page, and of a looked-up address.
{
  const base = new URL(document.body.dataset.root ?? './', location.href).pathname;
  const path = location.pathname.startsWith(base) ? location.pathname.slice(base.length).replace(/index\.html$/, '') : '';
  const looked = (new URLSearchParams(location.search).get('address') ?? '').trim().toUpperCase();
  const m = path.match(/^(account|token|project)\/([^/]+)\/$/);
  const key = m ? `${m[1]}:${decodeURIComponent(m[2])}` : path === 'lookup/' && ADDRESS.test(looked) ? `account:${looked}` : null;
  const h1 = document.querySelector('main h1');
  if (key && h1) {
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'watch' });
    const show = () => {
      const on = watchList().some((w) => w.k === key);
      button.setAttribute('aria-pressed', String(on));
      button.textContent = on ? '★ Watching' : '☆ Watch';
      button.title = on ? 'Stop watching this' : 'Add this to your watchlist, kept in this browser';
    };
    button.addEventListener('click', () => {
      const list = watchList();
      const i = list.findIndex((w) => w.k === key);
      if (i >= 0) list.splice(i, 1);
      else list.push({ k: key, n: h1.textContent.trim(), t: Date.now() });
      saveWatch(list);
      show();
      watchCount();
    });
    show();
    const subhead = h1.nextElementSibling?.classList.contains('subhead') ? h1.nextElementSibling : null;
    (subhead ?? h1).after(button);
  }
}

// The watchlist page: what needs attention first, then each watched account read live from the chain, and each
// token and project from the site's own data. It checks again every 5 minutes while the tab is in view.
const watchPage = document.getElementById('watchlist');
if (watchPage) {
  const root = document.body.dataset.root ?? '';
  const blockTime = Number(watchPage.dataset.blockTime) || 0;
  const onlineStake = Number(watchPage.dataset.online) || 0;
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c != null && c !== ''));
    return node;
  };
  const count = (v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const span = (sec) => {
    const h = sec / 3600;
    if (h < 1) {
      const m = Math.max(1, Math.round(h * 60));
      return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
    }
    const t = h < 10 ? Math.round(h * 10) / 10 : Math.round(h);
    if (h < 48) return `${t} ${t === 1 ? 'hour' : 'hours'}`;
    return `${Math.round(h / 24)} days`;
  };
  const ordinal = (n) => {
    const v = n % 100;
    const suffix = v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
    return `${count(n)}${suffix}`;
  };
  const json = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  // A few requests at a time: Nodely's free API allows only a handful a second.
  const limit = async (items, n, fn) => {
    const out = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }));
    return out;
  };
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
  const sub = (text) => el('span', { className: 'muted sub', textContent: text });
  // A cell: num right-aligns it; wide keeps it off phones until "All columns" is pressed.
  const cell = (content, { num = false, wide = false } = {}) => el('td', { className: [num ? 'num' : '', wide ? 'wide' : ''].filter(Boolean).join(' ') }, ...[].concat(content));
  const remove = (w, row) => {
    const button = el('button', { type: 'button', className: 'unwatch', textContent: '✕', title: `Stop watching ${w.n}` });
    button.setAttribute('aria-label', `Stop watching ${w.n}`);
    button.addEventListener('click', () => {
      saveWatch(watchList().filter((x) => x.k !== w.k));
      watchCount();
      const tbody = row.parentElement;
      row.remove();
      if (!tbody.rows.length) render();
    });
    return button;
  };
  // Heads are [label, { num, wide }]. A table with wide columns gets the same columns button as the site's own.
  const table = (id, heads, rows) => {
    const card = el('div', { className: 'card' }, el('table', { id },
      el('thead', {}, el('tr', {}, ...heads.map(([label, o = {}], i) => el('th', { scope: 'col', className: [o.num ? 'num' : '', o.wide ? 'wide' : '', i === 0 ? 'pin' : ''].filter(Boolean).join(' '), textContent: label })))),
      el('tbody', {}, ...rows)));
    if (!heads.some(([, o]) => o?.wide)) return [card];
    const button = el('button', { type: 'button', className: 'all-cols', textContent: `All ${heads.length - 1} columns` });
    button.dataset.n = String(heads.length - 1);
    button.setAttribute('aria-pressed', 'false');
    return [button, card];
  };

  // What a watched account's live record says needs attention, as sentences that follow its name.
  const flags = (a) => {
    const live = a.live;
    if (!live) return [];
    const out = [];
    const round = Number(live.round);
    const online = live.status === 'Online';
    const stake = live.amount / 1e6;
    const share = online && onlineStake ? stake / onlineStake : 0;
    const lastBlock = live['last-proposed'] ?? 0;
    const lastBeat = live['last-heartbeat'] ?? 0;
    const keyLast = live.participation?.['vote-last-valid'] ?? 0;
    // The protocol counts a heartbeat like a block when it judges an account absent.
    const seen = Math.max(lastBlock, lastBeat);
    const chance = share && seen && round > seen ? Math.exp((round - seen) * Math.log1p(-share)) : 1;
    if (chance < 0.001) {
      const gap = blockTime ? span((round - seen) * blockTime) : `${count(round - seen)} rounds`;
      out.push(` has gone ${gap} without a block or heartbeat. A working node with its stake does that ${chance < 0.0001 ? 'less than 0.01%' : `only ${(chance * 100).toFixed(chance >= 0.001 ? 1 : 2)}%`} of the time, so it may be down.`);
    }
    if (online && keyLast && keyLast <= round) out.push(`'s participation key expired at round ${count(keyLast)}, so it can't propose until it registers a new one.`);
    else if (online && keyLast && blockTime && (keyLast - round) * blockTime < 14 * 86_400) {
      out.push(`'s participation key expires in about ${span((keyLast - round) * blockTime)}, around ${new Date(Date.now() + (keyLast - round) * blockTime * 1000).toISOString().slice(0, 10)}.`);
    }
    if (!online && keyLast > round) out.push(" is offline with its keys still registered, which is how the protocol leaves a suspended account. To take rewards again it needs to register its keys with the 2 ALGO fee.");
    if (online && live['incentive-eligible'] && (stake < 30_000 || stake > 70_000_000)) out.push(` takes rewards, but its blocks pay nothing while it holds ${stake < 30_000 ? 'under 30,000' : 'over 70 million'} ALGO.`);
    return out;
  };

  const render = async () => {
    const list = watchList();
    if (!list.length) {
      watchPage.replaceChildren(el('p', { className: 'lede', textContent: "Nothing watched yet. Open an account, token or project and press ☆ Watch under its name, or look up any address or NFD in the search box and watch it from there." }));
      return;
    }
    const index = await json(`${root}data/search.json`);
    const onSite = new Set((index?.accounts ?? []).map(([a]) => a));
    const pick = (kind) => list.filter((w) => w.k.startsWith(`${kind}:`)).map((w) => ({ ...w, id: w.k.slice(kind.length + 1) }));
    const [accounts, tokens, projects] = await Promise.all([
      limit(pick('account'), 4, async (w) => ({ ...w, live: await json(`${watchPage.dataset.algod}/v2/accounts/${w.id}?exclude=all`), site: onSite.has(w.id) ? await json(`${root}data/account/${w.id}.json`) : null })),
      limit(pick('token'), 6, async (w) => ({ ...w, site: await json(`${root}data/token/${w.id}.json`) })),
      limit(pick('project'), 6, async (w) => ({ ...w, site: await json(`${root}data/project/${encodeURIComponent(w.id)}.json`) })),
    ]);
    const accountHref = (a) => (onSite.has(a.id) ? `${root}account/${a.id}/` : `${root}lookup/?address=${a.id}`);
    const parts = [];

    const alerts = accounts.flatMap((a) => flags(a).map((text) => el('p', { className: 'finding' }, el('a', { href: accountHref(a), textContent: a.n }), text)));
    if (alerts.length) parts.push(el('h2', { textContent: 'Needs attention' }), ...alerts);
    else if (accounts.length) parts.push(el('p', { className: 'finding', textContent: `Nothing needs attention: no watched node has gone quiet, and no key is about to expire.` }));

    if (accounts.length) {
      const rows = accounts.map((a) => {
        const live = a.live;
        const round = Number(live?.round ?? 0);
        const keyLast = live?.participation?.['vote-last-valid'] ?? 0;
        const lastBlock = live?.['last-proposed'] ?? 0;
        const status = !live ? 'Not read' : live.status === 'Online' ? 'Online' : keyLast > round ? 'Suspended' : live.status === 'Offline' ? 'Offline' : 'Not participating';
        const w30 = a.site?.windows?.['30d'];
        const row = el('tr', {});
        const ago = lastBlock && blockTime ? `${span((round - lastBlock) * blockTime)} ago` : lastBlock ? `round ${count(lastBlock)}` : 'none yet';
        row.append(
          el('td', { className: 'pin' }, el('a', { href: accountHref(a), textContent: a.n }), a.n !== shortAddress(a.id) ? sub(shortAddress(a.id)) : null),
          cell(live ? compact.format(live.amount / 1e6) : '—', { num: true }),
          cell([status, live && live.status === 'Online' ? sub(live['incentive-eligible'] ? 'takes rewards' : 'no rewards') : null]),
          cell(live ? ago : '—'),
          cell(!keyLast ? '—' : keyLast <= round ? 'expired' : blockTime ? new Date(Date.now() + (keyLast - round) * blockTime * 1000).toISOString().slice(0, 10) : `round ${count(keyLast)}`, { num: true, wide: true }),
          cell(w30 ? [count(w30.payout), w30.yearly != null ? sub(`${(w30.yearly * 100).toFixed(2)}% a year`) : null] : '—', { num: true, wide: true }),
          el('td', {}, remove(a, row)),
        );
        return row;
      });
      parts.push(el('h2', { textContent: 'Accounts' }), ...table('watch-accounts', [['Account'], ['ALGO', { num: true }], ['Status'], ['Last block'], ['Key valid until', { num: true, wide: true }], ['ALGO paid, 30 days', { num: true, wide: true }], ['']], rows));
    }
    if (tokens.length) {
      const rows = tokens.map((t) => {
        const w = t.site?.windows?.['24h'];
        const row = el('tr', {});
        row.append(
          el('td', { className: 'pin' }, t.site ? el('a', { className: 'tok', href: `${root}token/${t.id}/`, textContent: t.site.name || t.n }) : t.n, sub(t.site ? `${t.site.unit ? `${t.site.unit} · ` : ''}${t.id}` : 'no page here now')),
          cell(w ? count(w.transfers) : '—', { num: true }),
          cell(w ? count(w.wallets) : '—', { num: true }),
          cell(w?.rank ? ordinal(w.rank) : '—', { num: true, wide: true }),
          el('td', {}, remove(t, row)),
        );
        return row;
      });
      parts.push(el('h2', { textContent: 'Tokens' }), ...table('watch-tokens', [['Token'], ['Transfers, 24h', { num: true }], ['Active wallets, 24h', { num: true }], ['Rank', { num: true, wide: true }], ['']], rows));
    }
    if (projects.length) {
      const rows = projects.map((p) => {
        const w = p.site?.windows?.['24h'];
        const row = el('tr', {});
        row.append(
          el('td', { className: 'pin' }, p.site ? el('a', { href: `${root}project/${encodeURIComponent(p.id)}/`, textContent: p.n }) : p.n, p.site ? null : sub('no page here now')),
          cell(w ? count(w.wallets) : '—', { num: true }),
          cell(w ? count(w.calls) : '—', { num: true }),
          cell(w?.rank ? ordinal(w.rank) : '—', { num: true, wide: true }),
          el('td', {}, remove(p, row)),
        );
        return row;
      });
      parts.push(el('h2', { textContent: 'Projects' }), ...table('watch-projects', [['Project'], ['Active wallets, 24h', { num: true }], ['Calls, 24h', { num: true }], ['Rank', { num: true, wide: true }], ['']], rows));
    }
    parts.push(el('p', { className: 'downloads', textContent: `Checked at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}; this page checks again every 5 minutes while it's open. Accounts are read live from the chain through Nodely's public API; tokens and projects come from this site's tables, refreshed every 15 minutes. Your watchlist is kept in this browser only.` }));
    watchPage.replaceChildren(...parts);
    for (const button of watchPage.querySelectorAll('.all-cols')) bindColumns(button);
    fit();
  };
  render();
  setInterval(() => {
    if (document.visibilityState === 'visible') render();
  }, 5 * 60_000);
}

// When a new version of the site goes live, say so, as Eden Pods does. Each page carries the commit it was
// built from, and data/version.json names the one served now. The data refreshes every 15 minutes without
// changing it, so only new code shows the notice. Checked 30 seconds after the page loads, every 5 minutes
// while the tab is visible, and whenever the tab comes back into view.
{
  const build = document.body.dataset.build;
  const base = document.body.dataset.root ?? '';
  let timer = null;
  let found = false;
  const make = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const show = () => {
    const close = make('button', { type: 'button', className: 'close', textContent: '×', onclick: () => toast.remove() });
    close.setAttribute('aria-label', 'Dismiss');
    const toast = make('div', { className: 'update-toast' },
      make('div', {},
        make('p', { className: 'title', textContent: 'Update available' }),
        make('p', { className: 'text', textContent: 'A new version of ALGO Tables is ready.' }),
        make('button', { type: 'button', className: 'refresh', textContent: 'Refresh now →', onclick: () => location.reload() })),
      close);
    toast.setAttribute('role', 'status');
    document.body.append(toast);
  };
  const check = async () => {
    if (found || document.hidden) return;
    try {
      const res = await fetch(`${base}data/version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const now = (await res.json()).build;
      if (now && now !== build) {
        found = true;
        clearInterval(timer);
        show();
      }
    } catch {
      // offline or mid-deploy: try again next time
    }
  };
  if (build) {
    setTimeout(check, 30_000);
    timer = setInterval(check, 5 * 60_000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) check();
    });
  }
}
