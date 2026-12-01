// JARVIS AI Assistant view (private, local only). Opened from the sidebar (#assistant).
// Prompt box ported from Kokonut UI's ai-prompt (React) to plain JS: auto-growing textarea,
// "/" command menu, model picker, send ↔ stop. Replies come from `claude -p` via serve.js.
import { MODELS, DEFAULT_MODEL, isModel, COMMANDS, matchCommands, groupChats, mdLite } from './assist-core.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const MODEL_KEY = 'jarvis-model';
const SUGGESTIONS = [
  { title: 'Summarize my week', text: 'What I did, what went wrong, what to fix next.', prompt: COMMANDS.find((c) => c.cmd === 'week').prompt },
  { title: 'What should I do today?', text: 'One concrete move toward my goals, sized for today.', prompt: 'What is the single most useful thing I should do today, given my goals, plan and time? Be specific.' },
  { title: 'Where am I losing focus?', text: 'Side projects, polishing, and what pulls me off track.', prompt: COMMANDS.find((c) => c.cmd === 'focus').prompt },
];

let chats = [];
let current = null;     // chat object or null (new chat)
let pending = null;     // AbortController while JARVIS is answering
let model = (() => { try { const m = localStorage.getItem(MODEL_KEY); return isModel(m) ? m : DEFAULT_MODEL; } catch { return DEFAULT_MODEL; } })();
let menuIndex = 0;

const icon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">${d}</svg>`;
const SPARK = '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>';

export async function mountAssistant({ fmtDate }) {
  // Sidebar (chat mode) + main view, hidden until #assistant.
  $('side-nav').insertAdjacentHTML('afterend', `
    <div class="assist-side" id="assist-side" hidden>
      <div class="side-nav">
        <a href="#home" id="as-back">${icon('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>')}<span>Back</span></a>
        <button type="button" class="side-link" id="as-new">${icon('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/>')}<span>New chat</span></button>
      </div>
      <div class="as-history" id="as-history"></div>
    </div>`);
  document.querySelector('.main').insertAdjacentHTML('beforeend', `
    <section class="assist" id="assist" aria-label="AI Assistant" hidden>
      <header class="head">
        <div class="hello"><h1>AI Assistant</h1><p>JARVIS reads your dashboard and answers in your chosen tone. Runs on your Claude plan, on this PC only.</p></div>
        <div class="head-ctrl"><span class="pill"><span class="dot on"></span><span>No tools · can't change data</span></span></div>
      </header>
      <div class="as-thread" id="as-thread" aria-live="polite"></div>
      <div class="as-bottom">
        <div class="as-cards" id="as-cards">${SUGGESTIONS.map((s, i) => `
          <button type="button" class="card as-card" data-sug="${i}"><b>${esc(s.title)}</b><span>${esc(s.text)}</span></button>`).join('')}
        </div>
        <form class="prompt" id="prompt" autocomplete="off">
          <div class="cmd-menu" id="cmd-menu" role="listbox" aria-label="Commands" hidden></div>
          <label class="sr" for="pr-input">Message JARVIS</label>
          <textarea id="pr-input" rows="1" maxlength="4000" placeholder="Ask JARVIS anything… type / for commands"></textarea>
          <div class="pr-bar">
            <div class="pr-model-wrap">
              <button type="button" class="pr-model" id="pr-model" aria-haspopup="listbox" aria-expanded="false">${icon(SPARK)}<span id="pr-model-name"></span>${icon('<path d="M6 9l6 6 6-6"/>')}</button>
              <div class="model-menu" id="model-menu" role="listbox" aria-label="Model" hidden></div>
            </div>
            <span class="pr-hint"><kbd>↵</kbd> send · <kbd>⇧↵</kbd> new line · <kbd>/</kbd> commands</span>
            <button type="submit" class="pr-send" id="pr-send" aria-label="Send" disabled>${icon('<path d="M12 19V5M5 12l7-7 7 7"/>')}</button>
          </div>
        </form>
        <p class="caption as-err" id="as-err" aria-live="assertive"></p>
      </div>
    </section>`);


  chats = (await fetch('private/chats.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : { chats: [] })).catch(() => ({ chats: [] }))).chats || [];
  wire(fmtDate);
  renderModel();
  renderHistory(fmtDate);
  renderThread(fmtDate);
  addEventListener('hashchange', () => sync());
  sync();
}

function sync() {
  const open = location.hash === '#assistant';
  document.body.classList.toggle('assist-open', open);
  $('assist').hidden = !open;
  $('assist-side').hidden = !open;
  if (open) { scrollTo(0, 0); setTimeout(() => $('pr-input').focus(), 50); }
}

/* ---------------- wiring ---------------- */
function wire(fmtDate) {
  const input = $('pr-input');
  const form = $('prompt');

  $('as-back').addEventListener('click', (e) => { e.preventDefault(); location.hash = 'home'; });
  $('as-new').addEventListener('click', () => { current = null; renderThread(fmtDate); renderHistory(fmtDate); input.focus(); });
  $('as-cards').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sug]');
    if (b) send(SUGGESTIONS[+b.dataset.sug].prompt, fmtDate);
  });

  // Auto-growing textarea (Kokonut's useAutoResizeTextarea).
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 220) + 'px'; };
  input.addEventListener('input', () => {
    grow();
    $('pr-send').disabled = !input.value.trim() && !pending;
    const m = /^\/(\w*)$/.exec(input.value);
    if (m) showCommands(m[1]); else hideCommands();
  });
  input.addEventListener('keydown', (e) => {
    const menu = $('cmd-menu');
    if (!menu.hidden) {
      const items = [...menu.querySelectorAll('[role=option]')];
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        menuIndex = (menuIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach((it, i) => it.setAttribute('aria-selected', String(i === menuIndex)));
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && items[menuIndex]) { e.preventDefault(); pickCommand(items[menuIndex].dataset.cmd); return; }
      if (e.key === 'Escape') { hideCommands(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  $('cmd-menu').addEventListener('mousedown', (e) => {
    const it = e.target.closest('[data-cmd]');
    if (it) { e.preventDefault(); pickCommand(it.dataset.cmd); }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (pending) { pending.abort(); return; } // the send button is "stop" while thinking
    const text = input.value.trim();
    if (text) send(text, fmtDate);
  });

  // Model picker.
  $('pr-model').addEventListener('click', () => toggleModelMenu());
  $('model-menu').addEventListener('click', (e) => {
    const o = e.target.closest('[data-model]');
    if (!o) return;
    model = o.dataset.model;
    try { localStorage.setItem(MODEL_KEY, model); } catch { /* ignore */ }
    renderModel();
    toggleModelMenu(false);
    input.focus();
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.pr-model-wrap')) toggleModelMenu(false); });

  // History: open / delete (two clicks, no dialog).
  $('as-history').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.textContent = 'Delete?'; return; }
      const r = await fetch('private/chat-delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: del.dataset.del }) });
      if (r.ok) {
        chats = chats.filter((c) => c.id !== del.dataset.del);
        if (current?.id === del.dataset.del) current = null;
        renderHistory(fmtDate);
        renderThread(fmtDate);
      }
      return;
    }
    const open = e.target.closest('[data-open]');
    if (open) { current = chats.find((c) => c.id === open.dataset.open) || null; renderHistory(fmtDate); renderThread(fmtDate); }
  });
}

function showCommands(q) {
  const list = matchCommands(q);
  const menu = $('cmd-menu');
  if (!list.length) return hideCommands();
  menuIndex = 0;
  menu.innerHTML = list.map((c, i) => `<div role="option" class="cmd" data-cmd="${c.cmd}" aria-selected="${i === 0}">
      <span class="cmd-k">/${c.cmd}</span><span class="cmd-l">${esc(c.label)}</span></div>`).join('') +
    '<div class="cmd-foot"><span><kbd>↑</kbd><kbd>↓</kbd> navigate</span><span><kbd>↵</kbd> select</span><span><kbd>esc</kbd> close</span></div>';
  menu.hidden = false;
}
function hideCommands() { $('cmd-menu').hidden = true; }
function pickCommand(cmd) {
  const c = COMMANDS.find((x) => x.cmd === cmd);
  const input = $('pr-input');
  input.value = c.prompt;
  hideCommands();
  input.dispatchEvent(new Event('input'));
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

function renderModel() {
  const m = MODELS.find((x) => x.id === model);
  $('pr-model-name').textContent = m.label;
  $('model-menu').innerHTML = '<div class="mm-label">Model · runs on your Claude plan</div>' + MODELS.map((x) => `
    <button type="button" role="option" class="mm-opt" data-model="${x.id}" aria-selected="${x.id === model}">
      <span><b>${x.label}</b><small>${x.hint}</small></span>${x.id === model ? icon('<path d="M5 12l5 5L20 7"/>') : ''}
    </button>`).join('');
}
function toggleModelMenu(force) {
  const menu = $('model-menu');
  const open = force ?? menu.hidden;
  menu.hidden = !open;
  $('pr-model').setAttribute('aria-expanded', String(open));
}

/* ---------------- rendering ---------------- */
function renderHistory(fmtDate) {
  const groups = groupChats(chats);
  $('as-history').innerHTML = groups.length
    ? groups.map(([name, list]) => `<p class="as-group">${name}</p>` + list.map((c) => `
        <div class="as-item${current?.id === c.id ? ' active' : ''}">
          <button type="button" class="as-open" data-open="${c.id}" title="${esc(c.title)} · ${fmtDate(new Date(c.updated).toISOString().slice(0, 10))}">${esc(c.title)}</button>
          <button type="button" class="as-del" data-del="${c.id}" aria-label="Delete chat ${esc(c.title)}">×</button>
        </div>`).join('')).join('')
    : '<p class="as-group">No chats yet</p>';
}

function bubble(m) {
  if (m.role === 'user') return `<div class="msg user"><div class="msg-body">${esc(m.text).replace(/\n/g, '<br>')}</div></div>`;
  return `<div class="msg bot"><span class="msg-av" aria-hidden="true">${icon(SPARK)}</span><div class="msg-body">${mdLite(m.text)}${m.model ? `<span class="msg-meta">${esc(m.model)}</span>` : ''}</div></div>`;
}

function renderThread() {
  const msgs = current?.messages || [];
  $('as-thread').innerHTML = msgs.map(bubble).join('');
  $('as-cards').hidden = msgs.length > 0;
  $('as-thread').classList.toggle('empty', !msgs.length);
  $('as-err').textContent = '';
  const t = $('as-thread');
  t.scrollTop = t.scrollHeight;
}

function setThinking(on) {
  const btn = $('pr-send');
  btn.classList.toggle('stop', on);
  btn.disabled = on ? false : !$('pr-input').value.trim();
  btn.setAttribute('aria-label', on ? 'Stop' : 'Send');
  btn.innerHTML = on ? '<span class="stop-sq"></span>' : icon('<path d="M12 19V5M5 12l7-7 7 7"/>');
}

async function send(text, fmtDate) {
  if (pending) return;
  const input = $('pr-input');
  input.value = '';
  input.dispatchEvent(new Event('input'));
  $('as-cards').hidden = true;
  $('as-err').textContent = '';
  const thread = $('as-thread');
  thread.classList.remove('empty');
  thread.insertAdjacentHTML('beforeend', bubble({ role: 'user', text }) +
    `<div class="msg bot thinking" id="as-thinking"><span class="msg-av" aria-hidden="true">${icon(SPARK)}</span><div class="msg-body"><span class="dots"><i></i><i></i><i></i></span><span class="caption">JARVIS is thinking · ${esc(MODELS.find((m) => m.id === model).label)}</span></div></div>`);
  thread.scrollTop = thread.scrollHeight;

  pending = new AbortController();
  setThinking(true);
  try {
    const r = await fetch('private/ask', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: pending.signal,
      body: JSON.stringify({ chatId: current?.id || null, message: text, model }),
    });
    const data = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    current = data.chat;
    chats = [...chats.filter((c) => c.id !== current.id), current];
    renderThread(fmtDate);
    renderHistory(fmtDate);
  } catch (err) {
    $('as-thinking')?.remove();
    $('as-err').textContent = err.name === 'AbortError' ? 'Stopped. Your question was not saved.' : err.message;
    input.value = text; // give the question back so it can be re-sent
    input.dispatchEvent(new Event('input'));
  } finally {
    pending = null;
    setThinking(false);
    input.focus();
  }
}
