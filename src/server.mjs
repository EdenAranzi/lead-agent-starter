// HTTP server: customer chat at "/", owner view at "/owner", JSON API under "/api".
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { loadConfig } from './config.mjs';
import { createGeminiModel, createRulesModel } from './model.mjs';
import { createStore } from './store.mjs';
import { emptyLead, missingLabels, runTurn, STATUS } from './agent.mjs';

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/owner': ['owner.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/owner.js': ['owner.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/heebo-var.woff2': ['heebo-var.woff2', 'font/woff2'],
};
const SECURITY = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
};
const ERRORS = {
  400: 'ההודעה לא תקינה.',
  401: 'צריך סיסמה של בעל העסק.',
  403: 'הבקשה אינה מורשית.',
  404: 'לא נמצא.',
  405: 'פעולה לא זמינה.',
  409: 'רגע, עוד עונים על ההודעה הקודמת.',
  413: 'ההודעה ארוכה מדי.',
  415: 'סוג בקשה לא נתמך.',
  429: 'יותר מדי הודעות בבת אחת. נסו שוב בעוד דקה.',
  502: 'לא התקבלה תשובה תקינה מהסוכן. נסו שוב.',
  503: 'הסוכן לא זמין כרגע. נסו שוב בעוד רגע.',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail = (status) => Object.assign(new Error('rejected'), { status });

async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw fail(415);
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw fail(413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw fail(400);
  }
}

function sameSecret(given, expected) {
  const a = createHash('sha256').update(String(given)).digest();
  const b = createHash('sha256').update(String(expected)).digest();
  return timingSafeEqual(a, b);
}

export async function createApp({
  config = loadConfig(),
  store,
  model,
  ownerPassword = process.env.OWNER_PASSWORD ?? '',
  now = Date.now,
  perConversationPerMinute = 10,
  overallPerMinute = 30,
} = {}) {
  store ??= await createStore(process.env.DATABASE_URL);
  model ??= process.env.GEMINI_API_KEY
    ? createGeminiModel({ apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || undefined })
    : createRulesModel();

  const busy = new Set();
  let windowMinute = -1;
  let counts = new Map();
  let total = 0;

  function rateLimit(id) {
    const minute = Math.floor(now() / 60000);
    if (minute !== windowMinute) { windowMinute = minute; counts = new Map(); total = 0; }
    const n = counts.get(id) ?? 0;
    if (n >= perConversationPerMinute || total >= overallPerMinute) throw fail(429);
    counts.set(id, n + 1);
    total += 1;
  }

  function requireOwner(req) {
    if (!ownerPassword) throw fail(503);
    const given = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!given || !sameSecret(given, ownerPassword)) throw fail(401);
  }

  function ownerLead(lead) {
    const view = {};
    for (const f of [...config.fields, ...config.optionalFields]) view[f.key] = lead.fields[f.key] || '';
    return {
      id: lead.id,
      status: lead.status,
      statusLabel: STATUS[lead.status],
      fields: view,
      open: missingLabels(config, lead.fields),
      closed: lead.closed,
      updatedAt: lead.updatedAt,
    };
  }

  const server = createServer(async (req, res) => {
    const send = (status, data, extra = {}) => {
      if (res.writableEnded) return;
      res.writeHead(status, { ...SECURITY, 'content-type': 'application/json; charset=utf-8', ...extra });
      res.end(JSON.stringify(data));
    };
    try {
      const url = new URL(req.url, 'http://local');
      const path = url.pathname;

      if (path === '/healthz') return send(200, { ok: true, model: model.name, store: store.kind });

      if (path === '/api/config' && req.method === 'GET') {
        return send(200, {
          businessName: config.businessName,
          greeting: config.greeting,
          fields: [...config.fields, ...config.optionalFields],
          modelName: model.name,
          storeKind: store.kind,
        });
      }

      if (path === '/api/chat' && req.method === 'POST') {
        const origin = req.headers.origin;
        if (origin && URL.parse(origin)?.host !== req.headers.host) throw fail(403);
        const body = await readJson(req);
        const id = body?.conversationId;
        const message = typeof body?.message === 'string' ? body.message.trim() : '';
        if (typeof id !== 'string' || !UUID.test(id) || !message || [...message].length > 1000) throw fail(400);
        rateLimit(id);
        if (busy.has(id)) throw fail(409);
        busy.add(id);
        try {
          const lead = (await store.getLead(id)) ?? emptyLead(id);
          const history = (await store.history(id, 12)).map((m) => ({ role: m.role, text: m.text }));
          const result = await runTurn({ config, model, lead, history, message });
          await store.saveTurn(result.lead, [
            { role: 'customer', text: message },
            { role: 'agent', text: result.reply },
          ]);
          return send(200, { reply: result.reply, status: result.lead.status, closed: result.lead.closed });
        } finally {
          busy.delete(id);
        }
      }

      const chatMatch = path.match(/^\/api\/chat\/([0-9a-f-]{36})$/i);
      if (chatMatch && req.method === 'GET') {
        if (!UUID.test(chatMatch[1])) throw fail(400);
        const messages = await store.history(chatMatch[1], 100);
        return send(200, { messages: messages.map((m) => ({ role: m.role, text: m.text })) });
      }

      if (path === '/api/owner/leads' && req.method === 'GET') {
        requireOwner(req);
        const leads = await store.listLeads();
        return send(200, { leads: leads.map(ownerLead), fields: [...config.fields, ...config.optionalFields] });
      }

      const ownerMatch = path.match(/^\/api\/owner\/leads\/([0-9a-f-]{36})\/messages$/i);
      if (ownerMatch && req.method === 'GET') {
        requireOwner(req);
        if (!UUID.test(ownerMatch[1])) throw fail(400);
        return send(200, { messages: await store.history(ownerMatch[1], 200) });
      }

      if (path.startsWith('/api/')) throw fail(404);
      if (req.method !== 'GET') throw fail(405);
      const file = STATIC[path];
      if (!file) throw fail(404);
      const bytes = await readFile(new URL('../web/' + file[0], import.meta.url));
      res.writeHead(200, { ...SECURITY, 'content-type': file[1] });
      res.end(bytes);
    } catch (e) {
      const status = ERRORS[e.status] ? e.status : 503;
      if (!e.status) console.error('[lead-agent] error:', e.message); // never log customer text or keys
      let message = ERRORS[status];
      if (status === 503 && e.message === 'rejected' && req.url.startsWith('/api/owner')) message = 'הגדירו OWNER_PASSWORD ב-.env או ב-Render.';
      if (status === 429 && e.message === 'Model quota reached') message = 'הגענו למכסה החינמית של Gemini לדקה. נסו שוב בעוד דקה.';
      send(status, { error: message }, status === 429 ? { 'retry-after': '60' } : {});
    }
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  return { server, store, model, config };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 3000);
  const app = await createApp();
  app.server.listen(port, () => {
    console.log(`[lead-agent] ${app.config.businessName} | model: ${app.model.name} | store: ${app.store.kind}`);
    console.log(`[lead-agent] customer chat: http://localhost:${port}/   owner view: http://localhost:${port}/owner`);
    if (app.store.kind === 'memory') console.log('[lead-agent] no DATABASE_URL: leads are kept in memory and lost on restart.');
  });
  const stop = () => app.server.close(() => app.store.close().finally(() => process.exit(0)));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
