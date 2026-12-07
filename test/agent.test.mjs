import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { loadConfig, validateConfig } from '../src/config.mjs';
import { createRulesModel, createGeminiModel, responseSchema } from '../src/model.mjs';
import { createMemoryStore } from '../src/store.mjs';
import { checkModelText } from '../src/guard.mjs';
import { emptyLead, runTurn } from '../src/agent.mjs';
import { createApp } from '../src/server.mjs';
import { scenarios } from './scenarios.mjs';

const config = loadConfig();
const PRICE_OR_DATE_PROMISE = /₪|ש"ח|שקל|\d+\s*(?:לאיש|למנה)|פנויים|פנוי ב|תאריך פנוי|שריינו|אישרנו/u;

async function play(turns, model = createRulesModel()) {
  let lead = emptyLead(randomUUID());
  const history = [];
  const replies = [];
  for (const message of turns) {
    const r = await runTurn({ config, model, lead, history, message });
    lead = r.lead;
    history.push({ role: 'customer', text: message }, { role: 'agent', text: r.reply });
    replies.push(r.reply);
  }
  return { lead, replies };
}

const questionFor = (key) => config.questions.find((q) => q.fields.includes(key)).text;

for (const s of scenarios) {
  test(s.name, async () => {
    const { lead, replies } = await play(s.turns);
    assert.equal(lead.status, s.expect.status);
    for (const r of replies) assert.doesNotMatch(r, PRICE_OR_DATE_PROMISE);
    for (const r of replies) assert.ok((r.match(/\?/g) ?? []).length <= 1, 'one question per message: ' + r);
    assert.ok(lead.agentMessages <= config.maxAgentMessages);
    if (s.expect.notAsked) for (const k of s.expect.notAsked) for (const r of replies) assert.ok(!r.includes(questionFor(k)), `asked again for ${k}`);
    if (s.expect.noPrice || s.expect.noAvailability) assert.ok(replies[0].includes(config.texts.priceOrAvailability));
    if (s.expect.unknownLine) assert.ok(replies[0].includes(config.texts.unknown));
  });
}

test('no question is ever asked twice when the customer answers', async () => {
  const { replies } = await play(scenarios[0].turns);
  const asked = replies.flatMap((r) => config.questions.filter((q) => r.includes(q.text)).map((q) => q.text));
  assert.equal(new Set(asked).size, asked.length);
  assert.ok(replies.at(-2).includes(config.texts.summaryIntro));
  assert.equal(replies.at(-1), config.texts.closing);
});

test('a correction after the summary shows the summary again and does not close', async () => {
  const turns = [...scenarios[0].turns.slice(0, -1), 'בעצם 90 איש'];
  const { lead, replies } = await play(turns);
  assert.equal(lead.status, 'partial');
  assert.match(replies.at(-1), /אורחים: 90/u);
});

test('the message limit hands over instead of asking forever', async () => {
  const { lead, replies } = await play(Array(12).fill('אה'));
  assert.equal(lead.closed, true);
  assert.equal(lead.status, 'new');
  assert.ok(replies.includes(config.texts.limit));
  assert.ok(lead.agentMessages <= config.maxAgentMessages);
});

test('"I don\'t know" is recorded as "not provided" and not asked again', async () => {
  const { lead, replies } = await play(['חתונה ב-1.9', 'עוד לא סגור', '200 אורחים']);
  assert.equal(lead.fields.area, config.texts.notProvided);
  assert.ok(replies[1].includes(questionFor('guests')));
  assert.ok(replies[2].includes(questionFor('dietary')));
  assert.ok(!replies.slice(1).some((r) => r.includes(questionFor('area'))));
});

test('the guard drops model text with prices, dates, links or questions', () => {
  for (const bad of ['המחיר 120 ₪ לאיש', 'אנחנו פנויים בתאריך הזה', 'ראו www.example.com', 'מה התאריך?', 'מנה ב-90', 'נשריין לכם']) {
    assert.equal(checkModelText(bad).ok, false, bad);
  }
  assert.equal(checkModelText('תודה, נשמע אירוע משמח.').ok, true);
});

test('a model that disobeys cannot put a price or extra fields in the reply', async () => {
  const rogue = { name: 'rogue', async extract() {
    return { fields: { date: '1.1', price: '500', __proto__x: 'x' }, ack: 'זה יעלה 500 ₪ ואנחנו פנויים', asks_price: false, asks_availability: false, asks_unknown: false, confirms_summary: true };
  } };
  const r = await runTurn({ config, model: rogue, lead: emptyLead(randomUUID()), history: [], message: 'היי' });
  assert.doesNotMatch(r.reply, /500|פנויים/u);
  assert.deepEqual(Object.keys(r.lead.fields), ['date']);
  assert.equal(r.lead.status, 'partial');
});

test('config validation catches common mistakes', () => {
  const raw = structuredClone(loadConfig());
  assert.throws(() => validateConfig({ ...raw, questions: raw.questions.slice(1) }), /no question/);
  assert.throws(() => validateConfig({ ...raw, questions: [{ fields: ['date'], text: 'מתי? ואיפה?' }, ...raw.questions] }), /exactly one question mark/);
  assert.throws(() => validateConfig({ ...raw, maxAgentMessages: 1 }), /maxAgentMessages/);
});

test('Gemini client sends the key in a header and the schema in the request', async () => {
  let seen;
  const fakeFetch = async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ fields: {}, ack: '', asks_price: true, asks_availability: false, asks_unknown: false, confirms_summary: false }) }] } }] }), { status: 200 });
  };
  const model = createGeminiModel({ apiKey: 'test-key', fetchImpl: fakeFetch });
  const out = await model.extract({ config, history: [], message: 'כמה עולה?', state: { fields: {}, summarySent: false } });
  assert.equal(out.asks_price, true);
  assert.ok(!seen.url.includes('test-key'));
  assert.equal(seen.init.headers['x-goog-api-key'], 'test-key');
  assert.deepEqual(JSON.parse(seen.init.body).generationConfig.responseSchema, responseSchema(config));

  const limited = createGeminiModel({ apiKey: 'k', fetchImpl: async () => new Response('{}', { status: 429 }) });
  await assert.rejects(limited.extract({ config, history: [], message: 'x', state: { fields: {}, summarySent: false } }), { status: 429 });
});

test('HTTP: chat, owner view behind a password, bad input rejected', async (t) => {
  const app = await createApp({ config, store: createMemoryStore(), model: createRulesModel(), ownerPassword: 'owner-secret-123' });
  await new Promise((ok) => app.server.listen(0, '127.0.0.1', ok));
  t.after(() => app.server.close());
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const id = randomUUID();
  const post = (body) => fetch(base + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  const r1 = await post({ conversationId: id, message: 'בר מצווה ל-100 איש' });
  assert.equal(r1.status, 200);
  assert.match((await r1.json()).reply, /תאריך/u);
  assert.equal((await post({ conversationId: 'nope', message: 'x' })).status, 400);
  assert.equal((await post({ conversationId: id, message: 'x'.repeat(1001) })).status, 400);

  assert.equal((await fetch(base + '/api/owner/leads')).status, 401);
  assert.equal((await fetch(base + '/api/owner/leads', { headers: { authorization: 'Bearer wrong' } })).status, 401);
  const owner = await fetch(base + '/api/owner/leads', { headers: { authorization: 'Bearer owner-secret-123' } });
  const data = await owner.json();
  assert.equal(data.leads.length, 1);
  assert.equal(data.leads[0].fields.guests, '100');
  assert.equal(data.leads[0].statusLabel, 'חלקי');
  assert.ok(data.leads[0].open.includes('תאריך'));

  const page = await fetch(base + '/');
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal((await fetch(base + '/../package.json')).status, 404);
});
