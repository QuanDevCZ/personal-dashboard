// Mission Control — browser code. All maths lives in stats.js (tested).
import {
  profit, windowSeries, periodDelta, shippedCount, missionProgress, nextMission,
  tminus, niceTicks, linePath, endOfDay,
} from './stats.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DAY = 864e5;

const state = { goals: null, pub: null, history: [], money: null, ledgerOk: null, range: 'all' };

const getJSON = async (url) => {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.json();
};

let fmtMoney = (v) => '€' + Math.round(v).toLocaleString('en-US');
const fmtDate = (s, opt = { day: 'numeric', month: 'short' }) =>
  new Date(s + 'T12:00:00').toLocaleDateString('en-GB', opt);

/* ---------------- boot ---------------- */
async function boot() {
  const [goals, pub, history, activity] = await Promise.all([
    getJSON('data/goals.json'),
    getJSON('data/public.json').catch(() => ({ projects: [] })),
    getJSON('data/history.json').catch(() => []),
    // Private data exists only when served by serve.js on this PC — never on GitHub Pages.
    getJSON('private/activity.json').catch(() => null),
  ]);
  Object.assign(state, { goals, pub, history });
  if (activity) {
    try {
      const { mountJarvis } = await import('./jarvis.js');
      await mountJarvis({ activity, goals, history, operator: goals.operator, fmtDate, esc, getJSON });
    } catch (e) {
      console.error('[jarvis] failed to mount', e);
    }
  }
  const cur = goals.currency || 'EUR';
  const nf = new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, maximumFractionDigits: 0 });
  fmtMoney = (v) => nf.format(Math.round(v));

  $('op').textContent = goals.operator || 'Operator';
  $('why').innerHTML = (goals.why || []).map((l) => `<span>${esc(l)}</span>`).join('');
  renderProjects();
  renderStatic();
  tick();
  setInterval(tick, 1000);

  try {
    state.money = profit(await getJSON(goals.ledgerUrl));
    state.ledgerOk = true;
  } catch (e) {
    console.warn('[mission-control] ledger offline', e);
    state.ledgerOk = false;
  }
  renderStatic();
  renderMoney();
  tick();
}

/* ---------------- missions + hero (static parts) ---------------- */
function results(now = Date.now()) {
  const shipped = state.pub ? shippedCount(state.pub.projects) : null;
  return state.goals.missions.map((m) => missionProgress(m, { money: state.money, shipped, now }));
}

const STATUS = { done: 'Complete', live: 'Live', late: 'Overdue', pending: 'Pending' };

function valueText(m, r) {
  if (m.unit === 'flag') return r.value == null ? 'Awaiting grades' : r.value >= 1 ? 'Achieved' : 'Missed';
  if (r.value == null) return m.source === 'ledger' ? 'Ledger offline' : 'No data';
  if (r.status === 'done') return m.unit === 'EUR' ? `${fmtMoney(r.target)} reached` : `${r.target} ${m.unit} reached`;
  if (m.unit === 'EUR') return `${fmtMoney(r.value)} / ${fmtMoney(r.target)}`;
  return `${r.value} / ${r.target} ${m.unit}`;
}

function bar(r, cls = '') {
  const pct = Math.round(r.pct * 100);
  const kind = r.status === 'done' ? ' done' : r.value == null ? ' empty' : '';
  return `<div class="bar ${cls}${kind}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>`;
}

function renderStatic() {
  const g = state.goals;
  const rs = results();
  const live = rs.filter((r) => r.status === 'live' || r.status === 'pending').length;
  const done = rs.filter((r) => r.status === 'done').length;
  $('m-count').textContent = `${done} of ${rs.length} complete`;

  $('missions').innerHTML = g.missions.map((m, i) => {
    const r = rs[i];
    const sub = r.status === 'done'
      ? `Completed${r.doneOn ? ' ' + fmtDate(r.doneOn, { day: 'numeric', month: 'short', year: 'numeric' }) : ''}`
      : `Due ${fmtDate(m.deadline, { day: 'numeric', month: 'short', year: 'numeric' })}`;
    return `<li class="mission is-${r.status}">
      <span class="no">${esc(m.id)}</span>
      <div><div class="name">${esc(m.label)}</div><div class="sub">${esc(sub)}</div></div>
      <div class="prog">${bar(r, 'slim')}<span class="val">${esc(valueText(m, r))}</span></div>
      <div class="right"><span class="pill st st-${r.status}">${STATUS[r.status]}</span><span class="t" data-t="${i}"></span></div>
    </li>`;
  }).join('');

  const now = new Date();
  $('today').textContent = `${now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} · ${live} mission${live === 1 ? '' : 's'} active`;

  // hero
  const nx = nextMission(g.missions, rs);
  if (nx) {
    const pct = Math.round(nx.r.pct * 100);
    $('hero-no').textContent = 'Mission ' + nx.m.id;
    $('hero-title').textContent = nx.m.label;
    const hb = $('hero-bar');
    hb.className = 'bar' + (nx.r.value == null ? ' empty' : '');
    hb.querySelector('i').style.width = pct + '%';
    const sp = hb.querySelector('span');
    sp.textContent = nx.r.value == null ? '—' : pct + '%';
    sp.style.left = Math.min(92, Math.max(8, pct)) + '%';
    $('hero-val').textContent = valueText(nx.m, nx.r);
    $('hero-due').textContent = 'Due ' + fmtDate(nx.m.deadline, { day: 'numeric', month: 'short', year: 'numeric' });
  } else {
    $('hero-no').textContent = 'Clear';
    $('hero-title').textContent = 'All missions complete. Set the next one.';
    $('hero-bar').hidden = true;
  }

  // feed pill
  const feed = $('feed');
  const ok = state.ledgerOk;
  feed.innerHTML = `<span class="dot ${ok === true ? 'on' : ok === false ? 'off' : ''}"></span><span>${ok === true ? 'Ledger live' : ok === false ? 'Ledger offline' : 'Connecting…'}</span>`;

  // tiles that don't need the ledger
  const ps = state.pub?.projects || [];
  const shipped = shippedCount(ps);
  $('k-ship').textContent = shipped;
  const building = ps.filter((p) => p.status === 'building').length;
  const h = state.history;
  let since = `${building} in progress`;
  if (h.length > 1) {
    const ref = [...h].reverse().find((s) => Date.parse(s.date) <= Date.now() - 7 * DAY) || h[0];
    const d = shipped - ref.shipped;
    since = `${d > 0 ? '+' + d : d === 0 ? '±0' : d} since ${fmtDate(ref.date)} · ${building} building`;
  }
  $('k-ship-c').textContent = since;
  $('foot-upd').textContent = state.pub?.updated ? `Projects exported ${fmtDate(state.pub.updated, { day: 'numeric', month: 'short', year: 'numeric' })}` : '';
}

/* ---------------- 1 Hz tick ---------------- */
function tick() {
  const now = new Date();
  $('clock').textContent = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  if (!state.goals) return;
  const rs = results(now.getTime());
  const nx = nextMission(state.goals.missions, rs);
  if (nx) {
    const ms = nx.r.msLeft;
    const days = Math.floor(ms / DAY);
    $('hero-days').innerHTML = `${days}<small>day${days === 1 ? '' : 's'}</small>`;
    $('hero-clock').textContent = tminus(ms).replace(/^T-\d+d /, 'T- ');
  } else {
    $('hero-days').textContent = '✓';
    $('hero-clock').textContent = '';
  }
  document.querySelectorAll('[data-t]').forEach((el) => {
    const r = rs[+el.dataset.t];
    el.textContent = r.status === 'done' ? '' : tminus(r.msLeft);
  });
}

/* ---------------- money ---------------- */
function renderMoney() {
  const m = state.money;
  if (!m) {
    $('m-total').textContent = '—';
    $('m-delta').textContent = 'Ledger offline — money will show when it loads.';
    $('chart').innerHTML = '<div class="offline">Ledger offline</div>';
    return;
  }
  $('m-total').textContent = fmtMoney(m.total);
  const d = periodDelta(m.series, 30);
  const cls = d.cur >= 0 ? 'up' : 'down';
  const arrow = d.cur >= 0 ? '↗' : '↘';
  $('m-delta').innerHTML = `<b class="${cls}">${arrow} ${d.cur >= 0 ? '+' : '−'}${fmtMoney(Math.abs(d.cur))}</b> last 30 days` +
    (d.pct != null ? ` · <span class="${d.pct >= 0 ? 'up' : 'down'}">${d.pct >= 0 ? '+' : ''}${Math.round(d.pct * 100)}%</span> vs the 30 before` : '');

  $('k-tix').textContent = fmtMoney(m.tickets);
  $('k-pull').textContent = fmtMoney(m.pulls);
  $('k-tix-c').textContent = `${Math.round((m.tickets / (m.total || 1)) * 100)}% of profit`;
  $('k-pull-c').textContent = `${Math.round((m.pulls / (m.total || 1)) * 100)}% of profit`;
  if (m.firstDate) {
    const days = Math.floor((Date.now() - endOfDay(m.firstDate)) / DAY) + 1;
    $('k-since').textContent = `${days} days`;
    $('k-since-c').textContent = `First profit ${fmtDate(m.firstDate, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }

  $('m-table').innerHTML = '<thead><tr><th>Date</th><th>Profit that day</th><th>Running total</th></tr></thead><tbody>' +
    [...m.series].reverse().map((r) => `<tr><td>${fmtDate(r.date, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>${fmtMoney(r.value)}</td><td>${fmtMoney(r.total)}</td></tr>`).join('') +
    '</tbody>';
  renderChart();
}

function renderChart() {
  const el = $('chart');
  const m = state.money;
  if (!m || !m.series.length) return;
  const days = state.range === 'all' ? Infinity : +state.range;
  const s = windowSeries(m.series, days);
  const W = el.clientWidth || 600;
  const H = el.clientHeight || 240;
  const pad = { l: 44, r: 8, t: 12, b: 26 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const min = Math.min(0, ...s.map((d) => d.total));
  const ticks = niceTicks(Math.max(...s.map((d) => d.total), 1), 4);
  const top = ticks[ticks.length - 1];
  const x = (i) => pad.l + (s.length === 1 ? iw / 2 : (i / (s.length - 1)) * iw);
  const y = (v) => pad.t + ih - ((v - min) / (top - min || 1)) * ih;
  const pts = s.map((d, i) => [x(i), y(d.total)]);
  const line = linePath(pts);
  const area = `${line}L${pts[pts.length - 1][0]},${pad.t + ih}L${pts[0][0]},${pad.t + ih}Z`;

  const short = (v) => (v >= 1000 ? (v / 1000).toFixed(v % 1000 ? 1 : 0) + 'k' : String(v));
  const grid = ticks.map((t) => `<line class="gl" x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}"/><text class="tick" x="${pad.l - 10}" y="${y(t) + 4}" text-anchor="end">${short(t)}</text>`).join('');
  const nX = Math.min(Math.max(2, Math.floor(iw / 90)), s.length);
  let xl = '';
  for (let k = 0; k < nX; k++) {
    const i = nX === 1 ? 0 : Math.round((k / (nX - 1)) * (s.length - 1));
    const anchor = k === 0 ? 'start' : k === nX - 1 ? 'end' : 'middle';
    xl += `<text class="tick" x="${x(i)}" y="${H - 6}" text-anchor="${anchor}">${fmtDate(s[i].date)}</text>`;
  }

  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Running total profit, ${fmtMoney(s[0].total)} to ${fmtMoney(s[s.length - 1].total)}">
    <defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--accent);stop-opacity:.35"/><stop offset="1" style="stop-color:var(--accent);stop-opacity:0"/></linearGradient></defs>
    ${grid}${xl}
    <path d="${area}" fill="url(#ag)"/>
    <path class="ln" d="${line}"/>
    <g id="hov" visibility="hidden"><line class="cur" id="hov-l" y1="${pad.t}" y2="${pad.t + ih}"/><circle class="pt" id="hov-p" r="5"/></g>
  </svg><div class="tip" id="tip" hidden></div>`;

  const hov = $('hov'), hl = $('hov-l'), hp = $('hov-p'), tip = $('tip');
  const show = (clientX) => {
    const rect = el.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    const i = Math.max(0, Math.min(s.length - 1, Math.round(((px - pad.l) / iw) * (s.length - 1))));
    const [cx, cy] = pts[i];
    hl.setAttribute('x1', cx); hl.setAttribute('x2', cx);
    hp.setAttribute('cx', cx); hp.setAttribute('cy', cy);
    hov.setAttribute('visibility', 'visible');
    const day = m.series.find((d) => d.date === s[i].date);
    tip.innerHTML = `${fmtDate(s[i].date, { day: 'numeric', month: 'short', year: 'numeric' })}<b>${fmtMoney(s[i].total)}</b>${day ? `<span class="up">+${fmtMoney(day.value)} that day</span>` : ''}`;
    tip.hidden = false;
    const left = (cx / W) * rect.width;
    tip.style.left = Math.min(rect.width - 70, Math.max(70, left)) + 'px';
    tip.style.top = (cy / H) * rect.height - 10 + 'px';
  };
  el.onpointermove = (e) => show(e.clientX);
  el.onpointerdown = (e) => show(e.clientX);
  el.onpointerleave = () => { hov.setAttribute('visibility', 'hidden'); tip.hidden = true; };
}

document.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', () => {
  state.range = b.dataset.r;
  document.querySelectorAll('[data-r]').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
  renderChart();
}));
let rz;
new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(renderChart, 80); }).observe($('chart'));

/* ---------------- projects ---------------- */
const ORDER = ['building', 'finished-upgradeable', 'finished', 'paused', 'idea'];
const PST = {
  building: ['st-live', 'Building'], 'finished-upgradeable': ['st-done', 'Finished'], finished: ['st-done', 'Shipped'],
  paused: ['st-pending', 'Paused'], idea: ['st-pending', 'Idea'],
};
function renderProjects() {
  const ps = [...(state.pub?.projects || [])].sort((a, b) =>
    ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || String(b.lastActivity).localeCompare(String(a.lastActivity)));
  $('p-meta').textContent = `${ps.length} live · ${shippedCount(ps)} shipped 4/4`;
  $('projects').innerHTML = ps.map((p) => {
    const n = +(/^(\d)\/4/.exec(p.ship || '')?.[1] ?? 0);
    const [cls, lab] = PST[p.status] || ['st-pending', p.status];
    const pips = ['Repo', 'URL', 'README', 'Post'].map((t, i) => `<i class="${i < n ? 'on' : ''}" title="${t}"></i>`).join('');
    return `<article class="proj">
      <div class="row"><span class="pn">${esc(p.name.replace(/\s*\(web\)$/, ''))}</span><span class="pill st ${cls}">${lab}</span></div>
      <div class="row"><span class="pips ${n === 4 ? 'full' : ''}" aria-label="${n} of 4 shipped">${pips}</span><span class="meta">${p.ship ? esc(p.ship.split(' ')[0]) : 'not shipping'}</span></div>
      <div class="meta">Last activity ${p.lastActivity ? fmtDate(p.lastActivity, { day: 'numeric', month: 'short' }) : '—'}</div>
    </article>`;
  }).join('');
}

boot().catch((e) => {
  console.error('[mission-control]', e);
  $('hero-title').textContent = 'Could not load data';
});
