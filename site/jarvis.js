// JARVIS mode — private, local only. Loaded by main.js only when private/activity.json exists,
// which happens only when served by serve.js on this PC. Maths lives in stats.js (tested).
import { weekSummary, heatmap, mondayOf, planForWeek, verdict, isBuildDay, ymd, tminus, shinyLocks, perfectionFlags } from './stats.js';

const $ = (id) => document.getElementById(id);
const hrs = (min) => (min >= 60 ? (min / 60).toFixed(1).replace(/\.0$/, '') + ' h' : Math.round(min) + ' min');

let ctx;
let checkins = [];
let editing = false;
let plans = { weeks: [] };
let goals = null;      // latest goals.json (updated from every save)
let incomeLog = null;  // latest data/jarvis/income.json
let editingGoals = false;

/** POST JSON to serve.js; throws with the server's message on failure. */
async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(t || `HTTP ${r.status}`);
  return JSON.parse(t);
}

/* ---------------- Goals: quick +1 and the editor ---------------- */
function initGoalEditing() {
  const head = document.querySelector('#card-missions .card-head');
  head.insertAdjacentHTML('beforeend', '<button type="button" class="pill" id="goals-edit">Edit goals</button>');
  $('goals-edit').addEventListener('click', () => (editingGoals ? closeEditor() : openEditor()));

  // Quick controls rendered by main.js under each manual goal (listener on the card, so it
  // survives the editor replacing the #missions container).
  $('card-missions').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-goal]');
    if (!b || editingGoals) return;
    const missions = goals.missions.map((m) => {
      if (m.id !== b.dataset.goal) return m;
      if ('set' in b.dataset) return { ...m, value: b.dataset.set === '' ? null : Number(b.dataset.set) };
      return { ...m, value: Math.max(0, (m.value || 0) + Number(b.dataset.inc)) };
    });
    b.disabled = true;
    try { await saveGoals({ why: goals.why, missions }); } catch (err) { b.disabled = false; flash(err.message); }
  });
}

async function saveGoals(payload) {
  goals = await post('private/goals', payload);
  ctx.setGoals(goals);
  const p = document.querySelector('.hello .purpose');
  if (p && goals.why?.[0]) p.textContent = goals.why[0];
}

function flash(msg) {
  const el = $('goals-msg') || document.querySelector('#card-missions .sub');
  if (el) { el.textContent = msg; el.classList.add('err'); }
}

const SOURCES = [['manual', 'I update it'], ['income', 'My income (CZK)'], ['projects', 'Projects shipped 4/4']];

function goalRow(m = { label: '', source: 'manual', target: 1, unit: '', deadline: '', value: 0 }) {
  const opt = SOURCES.map(([v, l]) => `<option value="${v}" ${m.source === v ? 'selected' : ''}>${l}</option>`).join('');
  const flag = m.unit === 'flag';
  return `<div class="ge-row">
    <label class="ge-name"><span class="caption">Goal</span><input name="label" maxlength="60" value="${ctx.esc(m.label)}" placeholder="e.g. 3 testimonials" required></label>
    <label><span class="caption">Measured by</span><select name="source">${opt}</select></label>
    <label><span class="caption">Target</span><input name="target" type="number" min="0.01" step="any" value="${ctx.esc(m.target)}" required></label>
    <label><span class="caption">Unit</span><input name="unit" maxlength="20" value="${ctx.esc(m.unit)}" placeholder="testimonials · flag = yes/no"></label>
    <label><span class="caption">Deadline</span><input name="deadline" type="date" value="${ctx.esc(m.deadline)}" required></label>
    <label class="ge-val"><span class="caption">Progress</span><input name="value" type="number" min="0" step="any" value="${m.value ?? ''}" placeholder="${flag ? '1 = yes' : '0'}"></label>
    <button type="button" class="ge-del" aria-label="Delete goal" title="Delete goal">×</button>
  </div>`;
}

function openEditor() {
  editingGoals = true;
  $('goals-edit').textContent = 'Cancel';
  const why = goals.why || [];
  $('missions').outerHTML = `<form class="goal-editor" id="goal-editor" novalidate>
      <div class="ge-rows" id="ge-rows">${goals.missions.map(goalRow).join('')}</div>
      <button type="button" class="pill" id="ge-add">+ Add goal</button>
      <label class="ge-why"><span class="caption">Why I'm doing this (up to 3 lines)</span>
        <textarea name="why" rows="3" maxlength="620">${ctx.esc(why.join('\n'))}</textarea></label>
      <div class="ge-actions"><button type="submit" class="btn">Save goals</button><span class="caption" id="goals-msg" aria-live="polite">Saved goals go public on your next push.</span></div>
    </form>`;
  const form = $('goal-editor');
  const syncProgress = (row) => { row.querySelector('.ge-val').hidden = row.querySelector('[name=source]').value !== 'manual'; };
  form.querySelectorAll('.ge-row').forEach(syncProgress);
  form.addEventListener('change', (e) => { const row = e.target.closest('.ge-row'); if (row) syncProgress(row); });
  form.addEventListener('click', (e) => {
    if (e.target.closest('.ge-del')) e.target.closest('.ge-row').remove();
  });
  $('ge-add').addEventListener('click', () => {
    $('ge-rows').insertAdjacentHTML('beforeend', goalRow());
    const rows = form.querySelectorAll('.ge-row');
    syncProgress(rows[rows.length - 1]);
    rows[rows.length - 1].querySelector('input').focus();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const missions = [...form.querySelectorAll('.ge-row')].map((row, i) => {
      const get = (n) => row.querySelector(`[name=${n}]`).value;
      const old = goals.missions[i];
      const m = { label: get('label'), source: get('source'), target: Number(get('target')), unit: get('unit'), deadline: get('deadline') };
      if (m.source === 'manual') m.value = get('value') === '' ? null : Number(get('value'));
      if (old?.doneOn && old.label === m.label) m.doneOn = old.doneOn;
      return m;
    });
    const why = form.querySelector('[name=why]').value.split('\n').map((l) => l.trim()).filter(Boolean);
    const msg = $('goals-msg');
    msg.classList.remove('err');
    msg.textContent = 'Saving…';
    try {
      goals = await post('private/goals', { why, missions });
      closeEditor();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add('err');
    }
  });
}

function closeEditor() {
  editingGoals = false;
  $('goals-edit').textContent = 'Edit goals';
  const form = $('goal-editor');
  if (form) form.outerHTML = '<div class="mbars" id="missions" role="list"></div>';
  ctx.setGoals(goals);
  const p = document.querySelector('.hello .purpose');
  if (p && goals.why?.[0]) p.textContent = goals.why[0];
}

/* ---------------- Income log (private) ---------------- */
function renderIncomeBox() {
  const box = $('income-box');
  if (!box) return;
  const list = [...(incomeLog.entries || [])].sort((a, b) => b.date.localeCompare(a.date));
  box.innerHTML = `
    <form class="inc-form" id="inc-form" novalidate>
      <label><span class="caption">Date</span><input name="date" type="date" value="${ymd(new Date())}" required></label>
      <label><span class="caption">Amount (CZK)</span><input name="amount" type="number" min="1" step="any" placeholder="500" required></label>
      <label class="inc-note"><span class="caption">What for · who paid (private)</span><input name="note" maxlength="200" placeholder="Landing page for a café"></label>
      <button type="submit" class="btn">Add income</button>
    </form>
    <p class="caption" id="inc-msg" aria-live="polite"></p>
    <table class="ptable inc-table">
      <thead><tr><th>Date</th><th>What for</th><th class="r">Amount</th><th class="r"><span class="sr">Delete</span></th></tr></thead>
      <tbody>${list.length ? list.map((e) => `<tr>
        <td class="mono">${ctx.fmtDate(e.date, { day: 'numeric', month: 'short', year: 'numeric' })}</td>
        <td>${ctx.esc(e.note) || '<span class="caption">—</span>'}</td>
        <td class="r mono">${ctx.fmtMoney(e.amount)}</td>
        <td class="r"><button type="button" class="mini" data-del="${ctx.esc(e.id)}" aria-label="Delete ${ctx.fmtMoney(e.amount)} from ${ctx.esc(e.date)}">Delete</button></td>
      </tr>`).join('') : '<tr><td colspan="4" class="caption">No income logged yet.</td></tr>'}</tbody>
    </table>`;

  const msg = $('inc-msg');
  $('inc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    msg.classList.remove('err');
    msg.textContent = 'Saving…';
    try {
      incomeLog = await post('private/income', { action: 'add', entry: { date: f.get('date'), amount: f.get('amount'), note: f.get('note') } });
      ctx.setIncome(incomeLog);
      renderIncomeBox();
      $('inc-msg').textContent = 'Added.';
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add('err');
    }
  });
  box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Sure?'; return; } // two clicks, no dialog
    try {
      incomeLog = await post('private/income', { action: 'delete', id: b.dataset.del });
      ctx.setIncome(incomeLog);
      renderIncomeBox();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add('err');
    }
  }));
}

export async function mountJarvis(c) {
  ctx = c;
  document.documentElement.classList.add('jarvis');
  document.title = 'JARVIS';

  // Brand: logo instead of the Mission Control mark.
  $('brand').innerHTML = '<span class="jlogo" role="img" aria-label="JARVIS"><img src="private/logo.webp" alt=""></span>';
  const h = new Date().getHours();
  $('greet').textContent = h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';

  [checkins, plans] = await Promise.all([
    ctx.getJSON('private/checkins.json').catch(() => []),
    ctx.getJSON('private/plans.json').catch(() => ({ weeks: [] })),
  ]);

  // Morning view: purpose under the greeting.
  const why = (ctx.goals.why || [])[0];
  if (why) document.querySelector('.hello').insertAdjacentHTML('beforeend', `<p class="purpose">${ctx.esc(why)}</p>`);

  // Row 1: verdict + this week's steps (replaces the public countdown hero, which stays hidden).
  document.querySelector('.card.hero').hidden = true;
  const money = $('card-money');
  money.insertAdjacentHTML('beforebegin', `
    <section class="card hero c5 verdict" id="j-verdict" aria-labelledby="h-verdict"></section>
    <section class="card c7" id="j-steps" aria-labelledby="h-steps"></section>`);
  // Row 2: money + week stats. Row 3: heatmap.
  money.insertAdjacentHTML('afterend', `
    <section class="card c5" id="j-week" aria-labelledby="h-week"></section>
    <section class="card c12" id="j-heat" aria-labelledby="h-heat"></section>`);
  $('card-projects').insertAdjacentHTML('beforebegin', '<section class="card c12" id="j-check" aria-labelledby="h-check"></section>');

  renderPlan();
  renderWeek();
  renderHeat();
  renderCheckin();
  setInterval(tickVerdict, 1000);

  // Editing: goals (+1 / edit mode) and my income log, saved through serve.js.
  goals = ctx.goals;
  incomeLog = ctx.income || { currency: 'CZK', entries: [] };
  ctx.enableEditing();
  initGoalEditing();
  renderIncomeBox();

  // Sidebar: JARVIS sections (in page order) + the parked AI chat.
  const ic = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">${d}</svg>`;
  const nav = $('side-nav');
  const item = (id, label, icon) => `<a href="#${id}" data-nav="${id}">${ic(icon)}<span>${label}</span></a>`;
  nav.querySelector('[data-nav="top"]').insertAdjacentHTML('afterend', item('j-verdict', 'Plan', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>'));
  nav.querySelector('[data-nav="card-money"]').insertAdjacentHTML('afterend', item('j-heat', 'Activity', '<rect x="3" y="3" width="5" height="5" rx="1"/><rect x="10" y="3" width="5" height="5" rx="1"/><rect x="17" y="3" width="4" height="5" rx="1"/><rect x="3" y="10" width="5" height="5" rx="1"/><rect x="10" y="10" width="5" height="5" rx="1"/>'));
  nav.insertAdjacentHTML('beforeend',
    item('j-check', 'Check-in', '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>') +
    `<a href="#" data-nav="ai" class="soon" aria-disabled="true" title="Planned: chat with JARVIS via Claude Code">${ic('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>')}<span>AI Assistant</span><em class="soon-tag">soon</em></a>`);
  $('side-bottom').insertAdjacentHTML('afterbegin', `<a href="https://quandevcz.github.io/personal-dashboard/" target="_blank" rel="noopener">${ic('<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>')}<span>Public page</span></a>`);

  // Bento board: drag to reorder, resize, layout saved per browser (Kokonut UI behaviour, plain JS).
  const order = [
    ['j-verdict', 5, 'Status'], ['j-steps', 7, "This week's steps"],
    ['card-money', 7, 'Total profit'], ['j-week', 5, 'This week'],
    ['j-heat', 12, 'Activity'], ['card-missions', 7, 'Missions'], ['card-why', 5, 'Why'],
    ['j-check', 12, 'Sunday check-in'], ['card-projects', 12, 'Projects'],
  ];
  const cells = order.map(([id, span, label]) => ({ id, span, label, el: $(id) })).filter((c) => c.el);
  const { mountBento } = await import('./bento.js');
  mountBento(document.querySelector('.grid'), cells); // the chart redraws itself via its ResizeObserver
}

/* ---------------- Verdict + steps ---------------- */

/** Semicircle gauge of steps done (the reference's "Sessions" card). */
function gauge(done, total) {
  const pct = total ? done / total : 0;
  const arc = 'M 20 100 A 80 80 0 0 1 180 100';
  return `<div class="gauge" role="img" aria-label="${done} of ${total} steps done">
    <svg viewBox="0 0 200 108" aria-hidden="true">
      <path d="${arc}" class="g-track" pathLength="100"/>
      ${pct > 0 ? `<path d="${arc}" class="g-fill" pathLength="100" style="stroke-dasharray:${(pct * 100).toFixed(1)} 200"/>` : ""}
    </svg>
    <div class="g-center"><span class="num">${done}<small>/${total}</small></span><span class="caption">steps done</span></div>
  </div>`;
}
function goalLabel(id) {
  const m = (ctx.goals.missions || []).find((x) => x.id === id);
  if (m) return `${m.id} · ${m.label}`;
  const h = (ctx.goals.habits || []).find((x) => x.id === id);
  return h ? `Habit · ${h.label}` : id;
}

/** Which week to show: this week's plan; on Sunday with no plan, next week's (if already set). */
function activeWeek(now = new Date()) {
  const thisWeek = mondayOf(now);
  const cur = planForWeek(plans, thisWeek);
  if (cur) return { week: thisWeek, plan: cur, upcoming: false };
  if (now.getDay() === 0) {
    const next = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    const p = planForWeek(plans, next);
    if (p) return { week: next, plan: p, upcoming: true };
  }
  return { week: thisWeek, plan: null, upcoming: false };
}

function renderPlan() {
  const now = new Date();
  const { week, plan, upcoming } = activeWeek(now);
  const ws = weekSummary(ctx.activity, now);
  const todayAct = (ctx.activity.days || []).find((d) => d.date === ymd(now));
  const buildHabit = (ctx.goals.habits || []).find((h) => h.id === 'build');
  const postHabit = (ctx.goals.habits || []).find((h) => h.id === 'posts');
  const input = { plan, buildDays: ws.cur.buildDays, buildTarget: buildHabit?.target || 0, todayBuilt: isBuildDay(todayAct), today: now };
  const v = upcoming
    ? { status: 'ready', headline: 'PLAN SET', reasons: [`Next week's plan is locked in: ${plan.steps.length} steps. It starts tomorrow. No excuses on Monday.`], warnings: [], done: plan.steps.filter((s) => s.done).length, total: plan.steps.length }
    : verdict({ ...input, locks: shinyLocks(ctx.activity.newProjects, verdict({ ...input, locks: [] }).status) });
  // New folders while on track: not a violation, but JARVIS still names them.
  if (v.status === 'on' || v.status === 'ready') {
    for (const p of ctx.activity.newProjects || []) v.warnings.push(`New project "${p.name}" spotted. Allowed only because you're on track — add it to config.json or delete it.`);
  }
  const names = Object.fromEntries((ctx.activity.projects || []).map((p) => [p.id, p.name]));
  for (const f of perfectionFlags({ activity: ctx.activity, history: ctx.history, names, today: now })) {
    v.warnings.push(`${f.name}: ${f.commits} commits and ${hrs(f.minutes)} in 14 days, still ${f.ship}. Polishing, not shipping.`);
  }
  const posts = plan ? plan.steps.filter((s) => s.goal === 'posts') : [];
  const postsDone = posts.filter((s) => s.done).length;

  $('j-verdict').className = `card hero c5 verdict v-${v.status}`;
  $('j-verdict').innerHTML = `
    <div class="card-head">
      <span class="label" id="h-verdict">Status</span>
      <span class="badge muted">${upcoming ? 'Starts' : 'Week of'} ${ctx.fmtDate(week)}</span>
    </div>
    <div class="v-head" role="status">${v.headline}</div>
    <ul class="v-reasons">${v.reasons.map((r) => `<li>${ctx.esc(r)}</li>`).join('')}${v.warnings.map((r) => `<li class="warn">${ctx.esc(r)}</li>`).join('')}</ul>
    ${gauge(v.done, v.total)}
    <div class="v-rows">
      <div><span class="caption">Build days</span><b class="mono">${upcoming ? '—' : ws.cur.buildDays} / ${buildHabit?.target ?? '–'}</b></div>
      <div><span class="caption">Posts</span><b class="mono">${postsDone} / ${postHabit?.target ?? '–'}</b></div>
      <div><span class="caption">Week ends</span><b class="mono" id="v-clock"></b></div>
    </div>`;
  tickVerdict();

  const el = $('j-steps');
  if (!plan) {
    el.innerHTML = `<div class="card-head"><span class="label" id="h-steps">This week's steps</span></div>
      <p class="steps-empty">No plan yet. Run <code>/jarvis plan</code> in Claude Code on Sunday — JARVIS drafts the week, you approve.</p>`;
    return;
  }
  const groups = new Map();
  for (const s of plan.steps) {
    if (!groups.has(s.goal)) groups.set(s.goal, []);
    groups.get(s.goal).push(s);
  }
  el.innerHTML = `
    <div class="card-head">
      <span class="label" id="h-steps"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/></svg>${upcoming ? "Next week's steps" : "This week's steps"}</span>
      <span class="pill st ${v.done === v.total ? 'st-done' : 'st-pending'}">${v.done} of ${v.total} done</span>
    </div>
    <div class="steps">${[...groups].map(([g, list]) => `
      <div class="step-group">
        <div class="eyebrow">${ctx.esc(goalLabel(g))}</div>
        ${list.map((s) => `
          <label class="step${s.done ? ' done' : ''}">
            <input type="checkbox" data-step="${ctx.esc(s.id)}" ${s.done ? 'checked' : ''}>
            <span class="box" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
            <span class="txt">${ctx.esc(s.text)}${s.done && s.doneAt ? `<span class="caption"> · done ${ctx.fmtDate(s.doneAt, { weekday: 'short' })}</span>` : ''}</span>
          </label>`).join('')}
      </div>`).join('')}
    </div>
    <div class="caption steps-foot">Drafted by JARVIS · approved ${plan.approved ? ctx.fmtDate(plan.approved) : '—'}</div>`;

  el.querySelectorAll('input[data-step]').forEach((box) => box.addEventListener('change', async () => {
    box.disabled = true;
    try {
      const r = await fetch('private/step', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ week, id: box.dataset.step, done: box.checked }),
      });
      if (!r.ok) throw new Error(await r.text());
      const updated = await r.json();
      plans = { ...plans, weeks: plans.weeks.map((w) => (w.week === week ? updated : w)) };
      renderPlan();
    } catch (err) {
      box.checked = !box.checked;
      box.disabled = false;
      console.error('[jarvis] step', err);
      el.querySelector('.steps-foot').textContent = 'Could not save — is start.cmd running?';
    }
  }));
}

function tickVerdict() {
  const el = $('v-clock');
  if (!el) return;
  const now = new Date();
  const { week } = activeWeek(now);
  const [y, m, d] = week.split('-').map(Number);
  const end = new Date(y, m - 1, d + 6, 23, 59, 59).getTime();
  el.textContent = tminus(end - now.getTime());
}

/* ---------------- This week ---------------- */
function renderWeek() {
  const w = weekSummary(ctx.activity);
  const { cur, prev } = w;
  const diff = cur.minutes - prev.minutes;
  const deltaTxt = prev.minutes
    ? `<b class="${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '↗ +' : '↘ −'}${hrs(Math.abs(diff))}</b> vs last week (${hrs(prev.minutes)})`
    : 'No data for last week';
  const mainPct = cur.mainPct == null ? null : Math.round(cur.mainPct * 100);

  // Time per project (the reference's "Traffic sources"): colour follows the project, never its
  // rank — the first 8 configured projects own the 8 validated dark series slots, the rest = Other.
  const projects = ctx.activity.projects || [];
  const slot = new Map(projects.slice(0, 8).map((p, i) => [p.id, i + 1]));
  const info = new Map(projects.map((p) => [p.id, p]));
  const segs = [];
  let other = 0;
  for (const [id, min] of Object.entries(cur.per || {})) {
    if (!min) continue;
    if (slot.has(id)) segs.push({ id, name: info.get(id)?.name || id, min, s: slot.get(id), side: info.get(id)?.focus !== 'main' });
    else other += min;
  }
  segs.sort((a, b) => a.s - b.s); // stable order = stable colours
  if (other) segs.push({ id: 'other', name: 'Other', min: other, s: 0, side: true });
  const total = segs.reduce((a, x) => a + x.min, 0);

  $('j-week').innerHTML = `
    <div class="card-head">
      <span class="label" id="h-week">This week</span>
      <span class="badge muted">Day ${w.daysSoFar} of 7</span>
    </div>
    <div class="ts-stats">
      <div><span class="caption">Build days</span><b class="mono">${cur.buildDays}/7</b></div>
      <div><span class="caption">Active</span><b class="mono">${hrs(cur.minutes)}</b></div>
      <div><span class="caption">Commits</span><b class="mono">${cur.commits}</b></div>
      <div><span class="caption">Main goals</span><b class="mono">${mainPct == null ? '—' : mainPct + '%'}</b></div>
    </div>
    <div class="ts-bar" role="img" aria-label="Time per project this week">${total
      ? segs.map((x) => `<i class="s${x.s}" style="flex:${x.min}" title="${ctx.esc(x.name)} · ${hrs(x.min)}"></i>`).join('')
      : '<i class="s0" style="flex:1"></i>'}</div>
    <ul class="ts-legend">${total
      ? segs.map((x) => `<li><i class="sw s${x.s}"></i><span class="tn">${ctx.esc(x.name)}${x.side && x.id !== 'other' ? '<em>side</em>' : ''}</span><b class="mono">${hrs(x.min)}</b></li>`).join('')
      : '<li class="caption">Nothing logged yet this week.</li>'}</ul>
    <div class="delta">${deltaTxt}</div>`;
}

/* ---------------- Activity heatmap ---------------- */
function renderHeat() {
  const weeks = 8;
  const g = heatmap(ctx.activity, weeks);
  const names = new Map((ctx.activity.projects || []).map((p) => [p.id, p.name]));
  const byDate = new Map((ctx.activity.days || []).map((d) => [d.date, d]));
  const total = g.flat().reduce((a, c) => a + c.minutes, 0);
  const active = g.flat().filter((c) => c.level > 0).length;

  let months = '';
  let last = '';
  g.forEach((col) => {
    const m = ctx.fmtDate(col[0].date, { month: 'short' });
    months += `<span>${m !== last ? m : ''}</span>`;
    last = m;
  });
  const rows = ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].map((d) => `<span>${d}</span>`).join('');
  const cells = g.map((col) => `<div class="hm-col">${col.map((c) =>
    `<i class="hm l${c.level}${c.future ? ' fut' : ''}" data-d="${c.date}" tabindex="${c.future ? -1 : 0}" aria-label="${ctx.fmtDate(c.date, { weekday: 'short', day: 'numeric', month: 'short' })}: ${c.future ? 'upcoming' : `${hrs(c.minutes)}, ${c.commits} commits`}"></i>`).join('')}</div>`).join('');

  $('j-heat').innerHTML = `
    <div class="card-head">
      <span class="label" id="h-heat"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="10" y="3" width="5" height="5" rx="1"/><rect x="17" y="3" width="4" height="5" rx="1"/><rect x="3" y="10" width="5" height="5" rx="1"/><rect x="10" y="10" width="5" height="5" rx="1"/><rect x="3" y="17" width="5" height="4" rx="1"/></svg>Activity · ${weeks} weeks</span>
      <span class="caption">${active} active days · ${hrs(total)}</span>
    </div>
    <div class="hm-wrap">
      <div class="hm-months" style="grid-template-columns:repeat(${weeks},1fr)">${months}</div>
      <div class="hm-body"><div class="hm-days">${rows}</div><div class="hm-grid" style="grid-template-columns:repeat(${weeks},1fr)">${cells}</div></div>
      <div class="hm-legend"><span class="caption">Less</span>${[0, 1, 2, 3, 4].map((l) => `<i class="hm l${l}"></i>`).join('')}<span class="caption">More</span></div>
    </div>
    <div class="tip" id="hm-tip" hidden></div>`;

  const tip = $('hm-tip');
  const card = $('j-heat');
  const show = (el) => {
    const d = el.dataset.d;
    const day = byDate.get(d);
    const parts = Object.entries(day?.projects || {}).filter(([, p]) => p.minutes || p.commits)
      .sort((a, b) => b[1].minutes - a[1].minutes).slice(0, 3)
      .map(([id, p]) => `<span class="tp">${ctx.esc(names.get(id) || id)} · ${hrs(p.minutes)}${p.commits ? ` · ${p.commits}c` : ''}</span>`).join('');
    const tot = Object.values(day?.projects || {}).reduce((a, p) => a + p.minutes, 0);
    tip.innerHTML = `${ctx.fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' })}<b>${el.classList.contains('fut') ? 'Upcoming' : tot ? hrs(tot) : 'No activity'}</b>${parts}`;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    tip.style.left = Math.min(cr.width - 90, Math.max(90, r.left - cr.left + r.width / 2)) + 'px';
    tip.style.top = r.top - cr.top - 6 + 'px';
  };
  card.querySelectorAll('.hm-grid .hm').forEach((el) => {
    el.addEventListener('pointerenter', () => show(el));
    el.addEventListener('focus', () => show(el));
    el.addEventListener('pointerleave', () => { tip.hidden = true; });
    el.addEventListener('blur', () => { tip.hidden = true; });
  });
}

/* ---------------- Sunday check-in ---------------- */
function renderCheckin() {
  const now = new Date();
  const week = mondayOf(now);
  const mine = checkins.find((c) => c.week === week);
  const lastOne = [...checkins].reverse().find((c) => c.week !== week);
  const isSunday = now.getDay() === 0;
  const el = $('j-check');
  const head = (right) => `<div class="card-head">
      <span class="label" id="h-check"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>Sunday check-in</span>${right}</div>`;

  if (editing || (!mine && isSunday)) {
    const v = mine || { win: '', wrong: '', energy: 0 };
    el.innerHTML = head('<span class="caption">2 minutes · JARVIS reads this</span>') + `
      <form class="ci-form" id="ci-form">
        <label><span class="caption">One win this week</span><textarea name="win" rows="3" maxlength="500" placeholder="What went well?">${ctx.esc(v.win)}</textarea></label>
        <label><span class="caption">What went wrong</span><textarea name="wrong" rows="3" maxlength="500" placeholder="Be honest — this is the part JARVIS learns from.">${ctx.esc(v.wrong)}</textarea></label>
        <div class="ci-side">
          <span class="caption" id="en-l">Energy</span>
          <div class="seg" role="radiogroup" aria-labelledby="en-l">${[1, 2, 3, 4, 5].map((n) =>
            `<button type="button" class="pill en" role="radio" aria-checked="${v.energy === n}" aria-pressed="${v.energy === n}" data-e="${n}">${n}</button>`).join('')}</div>
          <button type="submit" class="btn">Save check-in</button>
          <span class="caption" id="ci-msg" aria-live="polite"></span>
        </div>
      </form>`;
    let energy = v.energy;
    el.querySelectorAll('.en').forEach((b) => b.addEventListener('click', () => {
      energy = +b.dataset.e;
      el.querySelectorAll('.en').forEach((o) => { const on = o === b; o.setAttribute('aria-pressed', on); o.setAttribute('aria-checked', on); });
    }));
    $('ci-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const msg = $('ci-msg');
      if (!energy) { msg.textContent = 'Pick your energy, 1–5.'; return; }
      if (!String(f.get('win')).trim() && !String(f.get('wrong')).trim()) { msg.textContent = 'Write at least one of the two.'; return; }
      msg.textContent = 'Saving…';
      try {
        const r = await fetch('private/checkin', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ win: f.get('win'), wrong: f.get('wrong'), energy }),
        });
        if (!r.ok) throw new Error(await r.text());
        const saved = await r.json();
        checkins = [...checkins.filter((c) => c.week !== saved.week), saved];
        editing = false;
        renderCheckin();
      } catch (err) {
        msg.textContent = 'Could not save — is start.cmd running?';
        console.error('[jarvis] check-in', err);
      }
    });
    return;
  }

  const show = mine || lastOne;
  const body = show
    ? `<div class="ci-view">
        <div><span class="caption">Win</span><p>${ctx.esc(show.win) || '—'}</p></div>
        <div><span class="caption">What went wrong</span><p>${ctx.esc(show.wrong) || '—'}</p></div>
        <div><span class="caption">Energy</span><p class="energy" aria-label="${show.energy} of 5">${[1, 2, 3, 4, 5].map((n) => `<i class="${n <= show.energy ? 'on' : ''}"></i>`).join('')}<b>${show.energy}/5</b></p></div>
      </div>`
    : '<p class="caption ci-empty">No check-ins yet. The first one unlocks on Sunday.</p>';
  const right = mine
    ? `<span class="pill st st-done">Done for this week</span><button type="button" class="pill" id="ci-edit">Edit</button>`
    : `<span class="caption">${show ? `Last: week of ${ctx.fmtDate(show.week)}` : ''}</span><button type="button" class="pill" id="ci-edit">Check in early</button>`;
  el.innerHTML = head(`<span class="ci-right">${right}</span>`) + body;
  $('ci-edit').addEventListener('click', () => { editing = true; renderCheckin(); });
}

