// Mission Control — browser code. All maths lives in stats.js (tested).
import {
  incomeStats, windowSeries, periodDelta, shippedCount, missionProgress, nextMission,
  tminus, niceTicks, linePath,
} from './stats.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DAY = 864e5;

// income = incomeStats() of my own private log; null on the public page.
const state = { goals: null, pub: null, history: [], income: null, editable: false, range: 'all' };

const getJSON = async (url) => {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.json();
};

const czk = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 });
const fmtMoney = (v) => czk.format(Math.round(v));
const fmtDate = (s, opt = { day: 'numeric', month: 'short' }) =>
  new Date(s + 'T12:00:00').toLocaleDateString('en-GB', opt);

/* ---------------- boot ---------------- */
async function boot() {
  const [goals, pub, history, activity, income] = await Promise.all([
    getJSON('data/goals.json'),
    getJSON('data/public.json').catch(() => ({ projects: [] })),
    getJSON('data/history.json').catch(() => []),
    // Private data exists only when served by serve.js on this PC — never on GitHub Pages.
    getJSON('private/activity.json').catch(() => null),
    getJSON('private/income.json').catch(() => null),
  ]);
  Object.assign(state, { goals, pub, history, income: income ? incomeStats(income.entries) : null });
  if (activity) {
    try {
      const { mountJarvis } = await import('./jarvis.js');
      await mountJarvis({
        activity, goals, history, income, operator: goals.operator, fmtDate, fmtMoney, esc, getJSON,
        // JARVIS edits goals and income through serve.js, then asks the page to redraw.
        setGoals: (g) => { state.goals = g; renderStatic(); tick(); },
        setIncome: (log) => { state.income = incomeStats(log.entries); renderStatic(); renderMoney(); tick(); },
        enableEditing: () => { state.editable = true; },
        setRoutes: (r) => setRoutes(r),
      });
    } catch (e) {
      console.error('[jarvis] failed to mount', e);
    }
  }

  renderProjects();
  renderStatic();
  renderMoney();
  tick();
  setInterval(tick, 1000);
  route();
}

/**
 * Pill badge like the reference: green when up, red when down, grey when there's no direction
 * (dir = null). Arrow + text, so it never relies on colour alone.
 */
function setBadge(id, dir, text) {
  const el = $(id);
  if (!el) return;
  if (!text) { el.hidden = true; return; }
  el.hidden = false;
  if (dir == null) { el.className = 'badge muted'; el.textContent = text; return; }
  el.className = `badge ${dir >= 0 ? 'good' : 'down'}`;
  el.textContent = `${dir >= 0 ? '↑' : '↓'} ${text.replace(/^[+−-]/, '')}`;
}

/* ---------------- missions + hero (static parts) ---------------- */
function results(now = Date.now()) {
  const shipped = state.pub ? shippedCount(state.pub.projects) : null;
  return state.goals.missions.map((m) => missionProgress(m, { income: state.income, shipped, now }));
}

const STATUS = { done: 'Complete', live: 'Live', late: 'Overdue', pending: 'Pending' };

function valueText(m, r) {
  if (m.unit === 'flag') return r.value == null ? 'Not decided yet' : r.value >= 1 ? 'Achieved' : 'Missed';
  if (r.value == null) return m.source === 'income' ? 'Private' : 'No data';
  if (m.source === 'income' && !state.income) return 'Reached'; // public page: amount stays private
  if (r.status === 'done') return m.source === 'income' ? `${fmtMoney(r.value)} earned` : `${r.target} ${m.unit} reached`;
  if (m.source === 'income') return `${fmtMoney(r.value)} / ${fmtMoney(r.target)}`;
  return `${r.value} / ${r.target} ${m.unit}`;
}

/** Quick progress controls for manual goals (JARVIS only). */
function quickControls(m, r) {
  if (!state.editable || m.source !== 'manual') return '';
  if (m.unit === 'flag') {
    return `<div class="mb-ctrl"><button type="button" class="mini" data-goal="${esc(m.id)}" data-set="${r.value >= 1 ? '' : 1}">${r.value >= 1 ? 'Undo' : 'Mark achieved'}</button></div>`;
  }
  return `<div class="mb-ctrl"><button type="button" class="mini" data-goal="${esc(m.id)}" data-inc="-1" aria-label="Minus one for ${esc(m.label)}" ${(r.value || 0) <= 0 ? 'disabled' : ''}>−</button><button type="button" class="mini" data-goal="${esc(m.id)}" data-inc="1" aria-label="Plus one for ${esc(m.label)}">+1</button></div>`;
}

/** One KPI card slot (0-4): label, big number, optional badge, caption. */
function setKpi(i, { label, num, badge, caption }) {
  $(`kl${i}`).textContent = label;
  $(`kn${i}`).innerHTML = num;
  $(`kc${i}`).textContent = caption || ' ';
  if (badge) setBadge(`kb${i}`, badge.dir, badge.text); else $(`kb${i}`).hidden = true;
}

const BADGE = { done: 'good', live: 'accent', late: 'down', pending: 'muted' };
const BARS = 10; // thin bars per mission column (the reference's "conversion" chart)

function renderStatic() {
  const g = state.goals;
  const rs = results();
  const live = rs.filter((r) => r.status === 'live' || r.status === 'pending').length;
  const done = rs.filter((r) => r.status === 'done').length;
  $('m-count').textContent = `${done} of ${rs.length} complete`;

  $('missions').style.setProperty('--n', g.missions.length);
  $('missions').innerHTML = g.missions.map((m, i) => {
    const r = rs[i];
    const pct = Math.round(r.pct * 100);
    const filled = r.value == null ? 0 : Math.max(r.pct > 0 ? 1 : 0, Math.round(r.pct * BARS));
    const sub = r.status === 'done'
      ? `Done${r.doneOn ? ' ' + fmtDate(r.doneOn, { day: 'numeric', month: 'short' }) : ''}`
      : `Due ${fmtDate(m.deadline, { day: 'numeric', month: 'short' })}`;
    // Bars step down in height like a funnel; the filled ones carry the colour.
    const bars = Array.from({ length: BARS }, (_, b) => `<i class="${b < filled ? 'on' : ''}" style="height:${100 - b * 5}%"></i>`).join('');
    return `<div class="mb is-${r.status}" role="listitem" aria-label="${esc(m.label)}: ${r.value == null ? 'no data' : pct + ' percent'}, ${STATUS[r.status]}">
      <div class="mb-top"><span class="num">${r.value == null ? '—' : pct + '%'}</span><span class="badge ${BADGE[r.status]}">${STATUS[r.status]}</span></div>
      <div class="mb-bars" aria-hidden="true">${bars}</div>
      <div class="mb-name"><span class="mb-id">${esc(m.id)}</span>${esc(m.label)}</div>
      <div class="caption">${esc(valueText(m, r))}</div>
      <div class="caption mb-due">${esc(sub)} <span class="mono t" data-t="${i}" data-short="1"></span></div>
      ${quickControls(m, r)}
    </div>`;
  }).join('');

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

  // KPI row. Slots 2-4 are the same everywhere; 0-1 show my income only in private mode.
  const ps = state.pub?.projects || [];
  const shipped = shippedCount(ps);
  const building = ps.filter((p) => p.status === 'building').length;
  const shipGoal = g.missions.find((m) => m.source === 'projects');
  const h = state.history;
  let shipBadge = null;
  let shipCap = `${building} in progress`;
  if (h.length > 1) {
    const ref = [...h].reverse().find((s) => Date.parse(s.date) <= Date.now() - 7 * DAY) || h[0];
    const d = shipped - ref.shipped;
    shipBadge = { dir: d === 0 ? null : d, text: d === 0 ? '±0' : `${d > 0 ? '+' : ''}${d}` };
    shipCap = `Since ${fmtDate(ref.date)} · ${building} building`;
  }
  if (state.income) {
    const inc = state.income;
    const d = periodDelta(inc.series, 30);
    setKpi(0, {
      label: 'Earned', num: fmtMoney(inc.total),
      caption: inc.firstDate ? `Since ${fmtDate(inc.firstDate)} · ${inc.count} payment${inc.count === 1 ? '' : 's'}` : 'No income logged yet',
    });
    setKpi(1, {
      label: 'This month', num: fmtMoney(inc.thisMonth),
      badge: d.pct == null ? null : { dir: d.pct, text: `${Math.round(d.pct * 100)}%` },
      caption: d.pct == null ? `${fmtMoney(d.cur)} in the last 30 days` : `Last 30 days vs the 30 before`,
    });
  } else {
    setKpi(0, { label: 'Missions complete', num: `${done}<small>/${rs.length}</small>`, caption: `${live} still open` });
    setKpi(1, { label: 'Projects building', num: String(building), caption: `${ps.length} live projects` });
  }
  // A manual "projects done" goal (my own done rule, private projects included) wins over the 4/4 count.
  const doneGoal = g.missions.find((m) => m.source === 'manual' && m.unit === 'projects');
  if (doneGoal) {
    setKpi(2, { label: 'Projects done', num: `${doneGoal.value || 0}<small>/${doneGoal.target}</small>`, caption: `Goal by ${fmtDate(doneGoal.deadline)} · ${shipped} at 4/4` });
  } else {
    setKpi(2, { label: 'Shipped 4/4', num: shipGoal ? `${shipped}<small>/${shipGoal.target}</small>` : String(shipped), badge: shipBadge, caption: shipCap });
  }
  const testi = g.missions.find((m) => /testimonial/i.test(m.unit || '') || /testimonial/i.test(m.label));
  if (testi) {
    const tr = rs[g.missions.indexOf(testi)];
    setKpi(3, { label: 'Testimonials', num: `${tr.value ?? 0}<small>/${testi.target}</small>`, caption: `Goal by ${fmtDate(testi.deadline)}` });
  } else {
    setKpi(3, { label: 'Goals open', num: String(live), caption: 'Across all missions' });
  }
  const nxt = nextMission(g.missions, rs);
  setKpi(4, nxt
    ? { label: 'Next deadline', num: `${Math.max(0, Math.floor(nxt.r.msLeft / DAY))}<small> days</small>`, caption: nxt.m.label }
    : { label: 'Next deadline', num: '—', caption: 'Set a new goal' });

  $('foot-upd').textContent = state.pub?.updated ? `Projects exported ${fmtDate(state.pub.updated, { day: 'numeric', month: 'short', year: 'numeric' })}` : '';
}

/* ---------------- 1 Hz tick ---------------- */
function tick() {
  const now = new Date();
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
    el.textContent = r.status === 'done' ? '' : el.dataset.short ? `· ${r.msLeft < 0 ? 'overdue' : Math.floor(r.msLeft / DAY) + 'd left'}` : tminus(r.msLeft);
  });
}

/* ---------------- money ---------------- */
/** Income card (JARVIS only — on the public page the card and its nav link are hidden). */
function renderMoney() {
  const card = $('card-money');
  const m = state.income;
  if (!m) {
    card.hidden = true;
    document.querySelector('#side-nav [data-nav="income"]')?.setAttribute('hidden', '');
    return;
  }
  card.hidden = false;
  const d = periodDelta(m.series, 30);
  const growth = m.total - d.cur > 0 ? d.cur / (m.total - d.cur) : null; // total now vs 30 days ago

  // Chart header (reference: title + sentence left, big number + badge right)
  $('m-total').textContent = fmtMoney(m.total);
  setBadge('m-badge', growth, growth == null ? '' : `${Math.round(growth * 100)}%`);
  $('m-delta').textContent = m.count
    ? `${fmtMoney(d.cur)} earned in the last 30 days · ${m.count} payment${m.count === 1 ? '' : 's'} logged.`
    : 'No income logged yet. Add your first payment below.';
  if (!m.series.length) $('chart').innerHTML = '<div class="offline">Nothing to chart yet</div>';
  renderChart();
}

function renderChart() {
  const el = $('chart');
  const m = state.income;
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
  building: ['accent', 'Building'], 'finished-upgradeable': ['good', 'Finished'], finished: ['good', 'Shipped'],
  paused: ['muted', 'Paused'], idea: ['muted', 'Idea'],
};
/** Projects as a table, like the reference's "Sales by region". */
function renderProjects() {
  const ps = [...(state.pub?.projects || [])].sort((a, b) =>
    ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || String(b.lastActivity).localeCompare(String(a.lastActivity)));
  $('p-meta').textContent = `${ps.length} live · ${shippedCount(ps)} shipped 4/4`;
  $('projects').innerHTML = `<thead><tr><th>Project</th><th>Status</th><th>Shipped</th><th class="r">Last activity</th></tr></thead><tbody>` +
    ps.map((p) => {
      const n = +(/^(\d)\/4/.exec(p.ship || '')?.[1] ?? 0);
      const [cls, lab] = PST[p.status] || ['muted', p.status];
      const pips = ['Repo', 'URL', 'README', 'Post'].map((t, i) => `<i class="${i < n ? 'on' : ''}" title="${t}"></i>`).join('');
      return `<tr>
        <td class="pn">${esc(p.name.replace(/\s*\(web\)$/, ''))}</td>
        <td><span class="badge ${cls}">${lab}</span></td>
        <td><span class="pips ${n === 4 ? 'full' : ''}" aria-label="${n} of 4 shipped">${pips}</span><span class="mono pip-n">${p.ship ? esc(p.ship.split(' ')[0]) : '—'}</span></td>
        <td class="r mono">${p.lastActivity ? fmtDate(p.lastActivity, { day: 'numeric', month: 'short' }) : '—'}</td>
      </tr>`;
    }).join('') + '</tbody>';
}

/* ---------------- sidebar ---------------- */
const SIDE_KEY = 'mc-side-collapsed';
function initSidebar() {
  const app = $('app');
  const btn = $('side-toggle');
  const setCollapsed = (on) => {
    app.classList.toggle('side-collapsed', on);
    btn.setAttribute('aria-expanded', String(!on));
    btn.setAttribute('aria-label', on ? 'Expand sidebar' : 'Collapse sidebar');
  };
  try { setCollapsed(localStorage.getItem(SIDE_KEY) === '1'); } catch { /* storage blocked */ }
  btn.addEventListener('click', () => {
    const on = !app.classList.contains('side-collapsed');
    setCollapsed(on);
    try { localStorage.setItem(SIDE_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  });
  // Disabled items ("soon") don't navigate.
  $('side-nav').addEventListener('click', (e) => {
    const a = e.target.closest('a.soon');
    if (a) e.preventDefault();
  });
}
initSidebar();

/* ---------------- pages (hash routes) ---------------- */
// Each sidebar item is its own page: #home, #missions, … A route lists the cards it shows.
// JARVIS mode replaces the routes with its own (setRoutes). #assistant is handled by assist.js.
let routes = {
  home: { label: 'Home', ids: ['kpis', 'card-hero'] },
  missions: { label: 'Missions', ids: ['card-missions'] },
  projects: { label: 'Projects', ids: ['card-projects'] },
};
const ROUTED = () => [...new Set(Object.values(routes).flatMap((r) => r.ids))];

function route() {
  let page = location.hash.slice(1) || 'home';
  document.querySelectorAll('#side-nav a[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === page));
  if (page === 'assistant') return; // its own full-screen view (assist.js)
  if (!routes[page]) page = 'home';
  const show = new Set(routes[page].ids);
  for (const id of ROUTED()) $(id)?.classList.toggle('page-off', !show.has(id));
  const app = $('app');
  app.dataset.page = page;
  // A page with a single card shows it full width.
  app.toggleAttribute('data-single', routes[page].ids.filter((id) => id !== 'kpis').length === 1);
  // Title: "Overview" on Home, the page name elsewhere (same header on every page).
  $('page-title').textContent = page === 'home' ? 'Overview' : routes[page].label;
  document.querySelectorAll('#side-nav a[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === page));
  scrollTo(0, 0);
}
addEventListener('hashchange', route);

/** Called by JARVIS mode before the first render. */
function setRoutes(r) { routes = r; }

boot().catch((e) => {
  console.error('[mission-control]', e);
  $('hero-title').textContent = 'Could not load data';
});
