'use strict';
// Customer chat. The conversation id stays in this browser so a refresh keeps the chat.
const log = document.querySelector('#log');
const form = document.querySelector('#form');
const input = document.querySelector('#message');
const statusLine = document.querySelector('#status');
const KEY = 'lead-agent-conversation';
let conversationId = localStorage.getItem(KEY);
let greeting = '';
let pending = false;

function bubble(text, role) {
  const p = document.createElement('p');
  p.className = 'bubble ' + role;
  p.dir = 'auto';
  p.textContent = text; // text only, never HTML
  log.append(p);
  log.scrollTop = log.scrollHeight;
}

function busy(on) {
  pending = on;
  input.disabled = on;
  form.querySelector('button').disabled = on;
  statusLine.textContent = on ? 'מקליד…' : 'מחובר';
}

async function start() {
  const cfg = await fetch('/api/config').then((r) => r.json());
  document.querySelector('#business').textContent = cfg.businessName;
  document.title = 'צ׳אט לידים | ' + cfg.businessName;
  greeting = cfg.greeting;
  if (cfg.storeKind === 'memory') document.querySelector('#note').textContent += ' (מצב מקומי: השיחות לא נשמרות אחרי הפעלה מחדש)';
  await open();
}

async function open() {
  log.replaceChildren();
  bubble(greeting, 'agent');
  if (!conversationId) {
    conversationId = crypto.randomUUID();
    localStorage.setItem(KEY, conversationId);
    return;
  }
  const r = await fetch('/api/chat/' + conversationId);
  if (!r.ok) return;
  for (const m of (await r.json()).messages) bubble(m.text, m.role);
}

async function send(text) {
  if (!text || pending) return;
  bubble(text, 'customer');
  input.value = '';
  busy(true);
  try {
    const r = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversationId, message: text }),
    });
    const data = await r.json();
    bubble(r.ok ? data.reply : data.error || 'משהו השתבש. נסו שוב.', r.ok ? 'agent' : 'system');
  } catch {
    bubble('אין חיבור לשרת. אם האתר ישן, ההודעה הראשונה יכולה לקחת עד דקה. נסו שוב.', 'system');
  } finally {
    busy(false);
    input.focus();
  }
}

form.addEventListener('submit', (e) => { e.preventDefault(); send(input.value.trim()); });
document.querySelector('#reset').addEventListener('click', () => {
  conversationId = null;
  localStorage.removeItem(KEY);
  open();
  input.focus();
});
start().catch(() => bubble('השרת לא זמין כרגע. נסו לרענן בעוד דקה.', 'system'));
