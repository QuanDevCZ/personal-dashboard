// JARVIS mode — private, local only. Loaded by main.js only when private/activity.json exists,
// which happens only when served by serve.js on this PC. Maths lives in stats.js (tested).
import { weekSummary, mondayOf, planForWeek, verdict, isBuildDay, ymd, tminus, shinyLocks, perfectionFlags, nextMove } from './stats.js';
import { terrainSeries } from './terrain-core.js';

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

/**
 * Tab icon: the voice-bars mark cut out of the private logo (866×650, black on white), drawn white
 * on a dark rounded square. Built at runtime so the logo never has to be committed.
 */
function setJarvisFavicon() {
  const img = new Image();
  img.onload = () => {
    const S = 64;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.fillStyle = '#0c0c0e';
    g.beginPath();
    g.roundRect(0, 0, S, S, 14);
    g.fill();
    // Bars region of the artwork (x 108–238, y 240–410), fitted into a 40px box, centred.
    const sx = 108, sy = 240, sw = 130, sh = 170;
    const k = 40 / sh;
    const w = sw * k;
    const tmp = document.createElement('canvas');
    tmp.width = Math.round(w);
    tmp.height = 40;
    const t = tmp.getContext('2d');
    t.drawImage(img, sx, sy, sw, sh, 0, 0, tmp.width, tmp.height);
    // Black-on-white → white glyph on transparent (alpha from darkness).
    const d = t.getImageData(0, 0, tmp.width, tmp.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const lum = (d.data[i] + d.data[i + 1] + d.data[i + 2]) / 3;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
      d.data[i + 3] = 255 - lum;
    }
    t.putImageData(d, 0, 0);
    g.drawImage(tmp, (S - tmp.width) / 2, (S - 40) / 2);
    let link = document.querySelector('link[rel="icon"]');
    if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.append(link); }
    link.type = 'image/png';
    link.href = c.toDataURL('image/png');
  };
  img.src = 'private/logo.webp';
}

export async function mountJarvis(c) {
  ctx = c;
  document.documentElement.classList.add('jarvis');
  document.title = 'JARVIS';
  setJarvisFavicon();

  // Brand: logo instead of the Mission Control mark.
  $('brand').innerHTML = '<span class="jlogo" role="img" aria-label="JARVIS"><img src="private/logo.webp" alt=""></span>';

  [checkins, plans] = await Promise.all([
    ctx.getJSON('private/checkins.json').catch(() => []),
    ctx.getJSON('private/plans.json').catch(() => ({ weeks: [] })),
  ]);

  // Row 1: verdict + this week's steps (replaces the public countdown hero, which stays hidden).
  document.querySelector('.card.hero').hidden = true;
  const money = $('card-money');
  money.insertAdjacentHTML('beforebegin', `
    <section class="card c12 next-move" id="j-next" aria-labelledby="h-next"></section>
    <section class="card hero c5 verdict" id="j-verdict" aria-labelledby="h-verdict"></section>
    <section class="card c7" id="j-steps" aria-labelledby="h-steps"></section>`);
  // Row 2: money + week stats. Row 3: heatmap.
  money.insertAdjacentHTML('afterend', `
    <section class="card c5" id="j-week" aria-labelledby="h-week"></section>
    <section class="card c12" id="j-heat" aria-labelledby="h-heat"></section>`);
  $('card-projects').insertAdjacentHTML('beforebegin', '<section class="card c12" id="j-check" aria-labelledby="h-check"></section>');

  renderPlan();
  renderWeek();
  renderHeat().catch((e) => console.error('[jarvis] terrain', e));
  renderCheckin();
  setInterval(tickVerdict, 1000);

  // Editing: goals (+1 / edit mode) and my income log, saved through serve.js.
  goals = ctx.goals;
  incomeLog = ctx.income || { currency: 'CZK', entries: [] };
  ctx.enableEditing();
  initGoalEditing();
  renderIncomeBox();

  // Sidebar: one page per feature (hash routes, see route() in main.js).
  const ic = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">${d}</svg>`;
  const nav = $('side-nav');
  const item = (id, label, icon) => `<a href="#${id}" data-nav="${id}">${ic(icon)}<span>${label}</span></a>`;
  nav.querySelector('[data-nav="income"]').insertAdjacentHTML('afterend', item('activity', 'Activity', '<rect x="3" y="3" width="5" height="5" rx="1"/><rect x="10" y="3" width="5" height="5" rx="1"/><rect x="17" y="3" width="4" height="5" rx="1"/><rect x="3" y="10" width="5" height="5" rx="1"/><rect x="10" y="10" width="5" height="5" rx="1"/>'));
  nav.insertAdjacentHTML('beforeend',
    item('checkin', 'Check-in', '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>') +
    `<a href="#assistant" data-nav="assistant">${ic('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>')}<span>AI Assistant</span></a>`);
  ctx.setRoutes({
    home: { label: 'Home', ids: ['kpis', 'j-next', 'j-verdict', 'j-steps', 'card-why'] },
    income: { label: 'Income', ids: ['card-money'] },
    activity: { label: 'Activity', ids: ['j-week', 'j-heat'] },
    missions: { label: 'Missions', ids: ['card-missions'] },
    projects: { label: 'Projects', ids: ['card-projects'] },
    checkin: { label: 'Sunday check-in', ids: ['j-check'] },
  });
  $('side-bottom').insertAdjacentHTML('afterbegin', `<a href="https://quandevcz.github.io/personal-dashboard/" target="_blank" rel="noopener">${ic('<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>')}<span>Public page</span></a>`);

  // Bento board: drag to reorder, resize, layout saved per browser (Kokonut UI behaviour, plain JS).
  const order = [
    ['j-next', 12, 'Next move'], ['j-verdict', 5, 'Status'], ['j-steps', 7, "This week's steps"],
    ['card-money', 12, 'Income'], ['j-week', 5, 'This week'],
    ['j-heat', 12, 'Activity'], ['card-missions', 12, 'Missions'], ['card-why', 12, 'Why'],
    ['j-check', 12, 'Sunday check-in'], ['card-projects', 12, 'Projects'],
  ];
  const cells = order.map(([id, span, label]) => ({ id, span, label, el: $(id) })).filter((c) => c.el);
  const { mountBento } = await import('./bento.js');
  mountBento(document.querySelector('.grid'), cells); // the chart redraws itself via its ResizeObserver

  // AI Assistant: chat with JARVIS (claude -p via serve.js, on the user's Claude plan, no tools).
  const { mountAssistant } = await import('./assist.js');
  await mountAssistant({ fmtDate: ctx.fmtDate });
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

/** Tick/untick one step through serve.js and keep the local copy in sync. */
async function saveStep(week, id, done) {
  const r = await fetch('private/step', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ week, id, done }),
  });
  if (!r.ok) throw new Error(await r.text());
  const updated = await r.json();
  plans = { ...plans, weeks: plans.weeks.map((w) => (w.week === week ? updated : w)) };
}

/* ---------------- Next move: one step, one click to start ---------------- */
let skip = 0; // "Not tonight" rotates through open steps; resets on reload

function renderNext() {
  const el = $('j-next');
  if (!el) return;
  const { week, plan, upcoming } = activeWeek();
  const m = nextMove(plan, ctx.activity.projects || [], skip);
  const head = (right = '') => `<div class="card-head">
      <span class="label" id="h-next"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>Next move</span>${right}</div>`;

  if (!m) {
    el.innerHTML = `${head()}<p class="nm-text nm-quiet">No plan this week. Run <code>/jarvis plan</code> in Claude Code. Your next move comes from it.</p>`;
    return;
  }
  if (m.allDone) {
    el.innerHTML = `${head(`<span class="badge good">${m.total} of ${m.total} done</span>`)}<p class="nm-text nm-quiet">Every step is done${upcoming ? ' for next week already' : ''}. Ship something extra, or rest.</p>`;
    return;
  }

  const { step, kind, project } = m;
  const hint = kind === 'message'
    ? 'This is a message, not a build. "Draft it" copies a drafting prompt. Paste it into Claude Code.'
    : project
      ? `Start opens ${ctx.esc(project.name)} in VS Code and copies the prompt. Paste it into Claude Code.`
      : 'Start copies the prompt. Paste it into Claude Code.';
  el.innerHTML = `${head(`<span class="caption">${m.index + 1} of ${m.open} open${upcoming ? ' · next week' : ''}</span>`)}
    <div class="eyebrow nm-goal">${ctx.esc(goalLabel(step.goal))}${project ? ` · ${ctx.esc(project.name)}` : ''}</div>
    <p class="nm-text">${ctx.esc(step.text)}</p>
    <div class="nm-actions">
      <button type="button" class="btn" id="nm-start">${kind === 'message' ? 'Draft it' : 'Start'}</button>
      <button type="button" class="pill" id="nm-done">Mark done</button>
      ${m.open > 1 ? '<button type="button" class="pill" id="nm-skip">Not tonight</button>' : ''}
    </div>
    <p class="caption nm-msg" id="nm-msg" role="status">${hint}</p>`;

  const msg = (t, err = false) => { const p = $('nm-msg'); p.textContent = t; p.classList.toggle('err', err); };

  $('nm-start').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    let copied = true;
    try { await navigator.clipboard.writeText(m.prompt); } catch { copied = false; }
    try {
      if (kind === 'build' && project) {
        const r = await fetch('private/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: project.id }) });
        if (!r.ok) throw new Error(await r.text());
        msg(copied ? `Opening ${project.name} in VS Code. The prompt is copied, so paste it into Claude Code.` : `Opening ${project.name}. Couldn't copy the prompt: ${m.prompt}`);
      } else {
        msg(copied ? 'Prompt copied. Paste it into Claude Code.' : `Couldn't copy. Prompt: ${m.prompt}`, !copied);
      }
    } catch (err) {
      msg(`Couldn't open VS Code (${err.message || 'is start.cmd running?'}).${copied ? ' The prompt is still copied.' : ''}`, true);
    }
    b.disabled = false;
  });

  $('nm-done').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      await saveStep(week, step.id, true);
      skip = 0;
      renderPlan(); // re-renders the steps, the verdict and this card
    } catch {
      e.currentTarget.disabled = false;
      msg('Could not save. Is start.cmd running?', true);
    }
  });

  $('nm-skip')?.addEventListener('click', () => { skip += 1; renderNext(); });
}

function renderPlan() {
  renderNext();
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
      await saveStep(week, box.dataset.step, box.checked);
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

/* ---------------- Activity terrain (GitHub-style graph that tilts into 3D) ---------------- */
const TERRAIN_WEEKS = 26;
let terrain = null;

async function renderHeat() {
  const names = new Map((ctx.activity.projects || []).map((p) => [p.id, p.name]));
  const byDate = new Map((ctx.activity.days || []).map((d) => [d.date, d]));
  const sr = terrainSeries(ctx.activity, TERRAIN_WEEKS, ymd(new Date()));
  const active = sr.minutes.filter((m) => m > 0).length;
  const commits = sr.commits.reduce((a, n) => a + n, 0);

  $('j-heat').innerHTML = `
    <div class="card-head">
      <span class="label" id="h-heat"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="10" y="3" width="5" height="5" rx="1"/><rect x="17" y="3" width="4" height="5" rx="1"/><rect x="3" y="10" width="5" height="5" rx="1"/><rect x="10" y="10" width="5" height="5" rx="1"/><rect x="3" y="17" width="5" height="4" rx="1"/></svg>Activity</span>
      <span class="caption">${active} active days · ${commits} commits</span>
    </div>
    <div id="j-terrain"></div>`;

  const { mountTerrain } = await import('./terrain.js');
  terrain?.destroy();
  terrain = mountTerrain($('j-terrain'), {
    values: sr.minutes,
    endDate: sr.endDate,
    // GitHub's wording: "3 contributions on Tue, 1 Dec", here in build time + commits + top projects.
    describe: (i, minutes) => {
      const date = sr.dates[i];
      const when = ctx.fmtDate(date, { weekday: 'short', day: 'numeric', month: 'short' });
      if (!minutes && !sr.commits[i]) return `No activity on ${when}`;
      const top = Object.entries(byDate.get(date)?.projects || {}).filter(([, p]) => p.minutes)
        .sort((a, b) => b[1].minutes - a[1].minutes).slice(0, 2).map(([id]) => names.get(id) || id);
      const c = sr.commits[i];
      return `${hrs(minutes)}${c ? ` · ${c} commit${c === 1 ? '' : 's'}` : ''} on ${when}${top.length ? ` · ${top.join(', ')}` : ''}`;
    },
    summary: (minutes, weeks) => `${hrs(minutes)} of building in the last ${weeks} weeks`,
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

