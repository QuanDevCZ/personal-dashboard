// JARVIS mode — private, local only. Loaded by main.js only when private/activity.json exists,
// which happens only when served by serve.js on this PC. Maths lives in stats.js (tested).
import { weekSummary, heatmap, mondayOf, planForWeek, verdict, isBuildDay, ymd, tminus, shinyLocks, perfectionFlags } from './stats.js';

const $ = (id) => document.getElementById(id);
const hrs = (min) => (min >= 60 ? (min / 60).toFixed(1).replace(/\.0$/, '') + ' h' : Math.round(min) + ' min');

let ctx;
let checkins = [];
let editing = false;
let plans = { weeks: [] };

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
}

/* ---------------- Verdict + steps ---------------- */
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
      <span class="label" id="h-verdict"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/></svg>Status</span>
      <span class="pill st st-pending">${upcoming ? 'Starts' : 'Week of'} ${ctx.fmtDate(week)}</span>
    </div>
    <div class="v-head" role="status">${v.headline}</div>
    <ul class="v-reasons">${v.reasons.map((r) => `<li>${ctx.esc(r)}</li>`).join('')}${v.warnings.map((r) => `<li class="warn">${ctx.esc(r)}</li>`).join('')}</ul>
    <div class="v-stats">
      <div><b>${v.done}<small>/${v.total}</small></b><span class="caption">Steps</span></div>
      <div><b>${upcoming ? '—' : ws.cur.buildDays}<small>/${buildHabit?.target ?? '–'}</small></b><span class="caption">Build days</span></div>
      <div><b>${postsDone}<small>/${postHabit?.target ?? '–'}</small></b><span class="caption">Posts</span></div>
    </div>
    <div class="v-foot caption"><span>Week ends</span><span class="mono" id="v-clock"></span></div>`;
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
  $('j-week').innerHTML = `
    <div class="card-head">
      <span class="label" id="h-week"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>This week</span>
      <span class="pill st st-pending">Day ${w.daysSoFar} of 7</span>
    </div>
    <div class="wk-stats">
      <div><div class="kpi">${cur.buildDays}<small>/7</small></div><div class="caption">Build days</div></div>
      <div><div class="kpi">${hrs(cur.minutes)}</div><div class="caption">Active</div></div>
      <div><div class="kpi">${cur.commits}</div><div class="caption">Commits</div></div>
    </div>
    <div class="delta">${deltaTxt}</div>
    <div class="focus">
      <div class="focus-head"><span class="label">Focus</span><span class="caption">${mainPct == null ? 'No activity yet' : `${mainPct}% on main goals`}</span></div>
      <div class="split" role="img" aria-label="${mainPct == null ? 'No activity' : `Main ${mainPct} percent, side ${100 - mainPct} percent`}">
        ${mainPct == null ? '<i class="sd" style="width:100%"></i>' : `<i class="mn" style="width:${mainPct}%"></i><i class="sd" style="width:${100 - mainPct}%"></i>`}
      </div>
      <div class="split-legend">
        <span><i class="sw mn"></i>Main · ${hrs(cur.main)}</span>
        <span><i class="sw sd"></i>Side · ${hrs(cur.side)}</span>
      </div>
    </div>
    <div class="top-proj caption">${cur.top ? `Most time: <b>${ctx.esc(cur.top.name)}</b> · ${hrs(cur.top.minutes)} · ${cur.top.focus}` : 'Nothing logged yet this week'}</div>`;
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

