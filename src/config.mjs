// Loads and checks config/agent.json, the only business-specific file.
// A broken config stops the server at startup instead of misbehaving in a chat.
import { readFileSync } from 'node:fs';

const KEY = /^[a-z][a-z0-9_]{0,31}$/;

export function loadConfig(path = new URL('../config/agent.json', import.meta.url)) {
  return validateConfig(JSON.parse(readFileSync(path, 'utf8')));
}

export function validateConfig(raw) {
  const fail = (msg) => { throw new Error('config/agent.json: ' + msg); };
  const text = (v, name, max = 600) => {
    if (typeof v !== 'string' || !v.trim() || v.length > max) fail(`"${name}" must be non-empty text up to ${max} characters`);
    return v.trim();
  };
  if (!raw || typeof raw !== 'object') fail('must be a JSON object');

  const fieldList = (list, name) => {
    if (!Array.isArray(list)) fail(`"${name}" must be a list`);
    return list.map((f, i) => {
      if (!f || !KEY.test(f.key)) fail(`${name}[${i}].key must be lowercase english, e.g. "event_type"`);
      return { key: f.key, label: text(f.label, `${name}[${i}].label`, 40) };
    });
  };
  const fields = fieldList(raw.fields, 'fields');
  const optionalFields = fieldList(raw.optionalFields ?? [], 'optionalFields');
  if (!fields.length) fail('"fields" needs at least one field');
  const all = [...fields, ...optionalFields];
  if (new Set(all.map((f) => f.key)).size !== all.length) fail('field keys must be unique');

  if (!Array.isArray(raw.questions)) fail('"questions" must be a list');
  const questions = raw.questions.map((q, i) => {
    if (!Array.isArray(q?.fields) || !q.fields.length) fail(`questions[${i}].fields must list field keys`);
    for (const k of q.fields) if (!fields.some((f) => f.key === k)) fail(`questions[${i}] asks for unknown field "${k}"`);
    const t = text(q.text, `questions[${i}].text`, 200);
    if ((t.match(/\?/g) ?? []).length !== 1) fail(`questions[${i}].text must contain exactly one question mark`);
    return { fields: [...q.fields], text: t };
  });
  for (const f of fields) {
    if (!questions.some((q) => q.fields.includes(f.key))) fail(`field "${f.key}" has no question in "questions"`);
  }

  const keys = all.map((f) => f.key);
  const ownerColumns = (raw.ownerColumns ?? keys).map((c) => (c && typeof c === 'object' ? c.key : c));
  if (!Array.isArray(ownerColumns) || ownerColumns.some((k) => !keys.includes(k))) fail('"ownerColumns" may list only field keys');
  const ordered = [...new Set([...ownerColumns, ...keys])].map((k) => all.find((f) => f.key === k));

  const t = raw.texts ?? {};
  const texts = {};
  for (const k of ['priceOrAvailability', 'unknown', 'summaryIntro', 'summaryAsk', 'closing', 'afterClosing', 'limit', 'notProvided']) {
    texts[k] = text(t[k], `texts.${k}`, 300);
  }

  const knowledge = (raw.knowledge ?? []).map((k, i) => text(k, `knowledge[${i}]`, 1000));
  const max = raw.maxAgentMessages;
  if (!Number.isInteger(max) || max < 3 || max > 30) fail('"maxAgentMessages" must be a whole number between 3 and 30');

  return Object.freeze({
    businessName: text(raw.businessName, 'businessName', 120),
    ownerName: text(raw.ownerName, 'ownerName', 120),
    website: text(raw.website, 'website', 300),
    tone: text(raw.tone, 'tone', 120),
    greeting: text(raw.greeting, 'greeting', 400),
    knowledge,
    fields,
    optionalFields,
    questions,
    ownerColumns: ordered,
    texts,
    maxAgentMessages: max,
  });
}
