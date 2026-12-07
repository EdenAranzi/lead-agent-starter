'use strict';
// Owner view. The password is kept only for this tab (sessionStorage).
const KEY = 'lead-agent-owner';
const login = document.querySelector('#login');
const board = document.querySelector('#board');
const table = document.querySelector('#leads');
const transcript = document.querySelector('#transcript');
const title = document.querySelector('#chat-title');
let password = sessionStorage.getItem(KEY) || '';
let selected = null;

const api = (path) => fetch(path, { headers: { authorization: 'Bearer ' + password } });
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };

async function load() {
  const r = await api('/api/owner/leads');
  const data = await r.json();
  if (!r.ok) {
    sessionStorage.removeItem(KEY);
    board.hidden = true;
    login.hidden = false;
    document.querySelector('#login-error').textContent = data.error || 'הכניסה נכשלה.';
    return;
  }
  sessionStorage.setItem(KEY, password);
  login.hidden = true;
  board.hidden = false;

  const head = el('tr');
  for (const f of data.fields) head.append(el('th', f.label));
  head.append(el('th', 'מה פתוח'), el('th', 'סטטוס'));
  const rows = data.leads.map((lead) => {
    const tr = el('tr');
    tr.tabIndex = 0;
    if (lead.id === selected) tr.className = 'selected';
    for (const f of data.fields) tr.append(el('td', lead.fields[f.key] || '—'));
    tr.append(el('td', lead.open.length ? lead.open.join(', ') : 'הכול נאסף'));
    tr.append(el('td', lead.statusLabel, 'status ' + lead.status));
    const pick = () => show(lead, tr);
    tr.addEventListener('click', pick);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(); });
    return tr;
  });
  table.replaceChildren(el('thead'), el('tbody'));
  table.tHead.append(head);
  table.tBodies[0].append(...rows);
  document.querySelector('#empty').hidden = data.leads.length > 0;
}

async function show(lead, tr) {
  selected = lead.id;
  table.querySelectorAll('tr.selected').forEach((r) => r.classList.remove('selected'));
  tr.classList.add('selected');
  title.textContent = 'השיחה עם ' + (lead.fields.name || 'לקוח בלי שם') + ' · ' + lead.statusLabel;
  const r = await api('/api/owner/leads/' + lead.id + '/messages');
  if (!r.ok) return;
  transcript.replaceChildren(...(await r.json()).messages.map((m) => {
    const p = el('p', m.text, 'bubble ' + m.role);
    p.dir = 'auto';
    return p;
  }));
}

login.addEventListener('submit', (e) => {
  e.preventDefault();
  password = document.querySelector('#password').value;
  load();
});
document.querySelector('#refresh').addEventListener('click', load);
if (password) load();
