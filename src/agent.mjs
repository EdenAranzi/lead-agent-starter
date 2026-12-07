// One conversation turn. The code, not the model, decides what happens next:
// next missing question in a fixed order (adapted from generic-lead-age
// src/discovery-policy.ts), fixed lines for price/availability/unknowns,
// a summary for confirmation, then "ready for quote".
import { checkModelText, cleanValue } from './guard.mjs';

export const STATUS = Object.freeze({ new: 'חדש', partial: 'חלקי', ready: 'מוכן להצעה' });

export function emptyLead(id) {
  return { id, status: 'new', fields: {}, summarySent: false, closed: false, agentMessages: 0 };
}

export function nextQuestion(config, fields) {
  return config.questions.find((q) => q.fields.some((k) => !fields[k])) ?? null;
}

export function missingLabels(config, fields) {
  return config.fields.filter((f) => !fields[f.key] || fields[f.key] === config.texts.notProvided).map((f) => f.label);
}

export function summaryText(config, fields) {
  const lines = [...config.fields, ...config.optionalFields]
    .filter((f) => fields[f.key] || config.fields.includes(f))
    .map((f) => `${f.label}: ${fields[f.key] || config.texts.notProvided}`);
  return [config.texts.summaryIntro, ...lines, config.texts.summaryAsk].join('\n');
}

// Returns { lead, reply } and never throws on model content: bad model output
// just means no new facts and no acknowledgement.
export async function runTurn({ config, model, lead, history, message }) {
  const state = structuredClone(lead);

  if (state.closed) {
    return { lead: state, reply: config.texts.afterClosing, counted: false };
  }

  const out = await model.extract({ config, history, message, state: { fields: state.fields, summarySent: state.summarySent } });

  // 1. Merge only known field keys; ignore anything else the model returns.
  const before = JSON.stringify(state.fields);
  const allowed = [...config.fields, ...config.optionalFields].map((f) => f.key);
  for (const key of allowed) {
    const value = cleanValue(out?.fields?.[key]);
    if (value) state.fields[key] = value;
  }
  const changed = JSON.stringify(state.fields) !== before;
  if (Object.keys(state.fields).length && state.status === 'new') state.status = 'partial';

  // 2. The model's acknowledgement passes the guard or is dropped.
  const ack = checkModelText(out?.ack).ok ? out.ack.trim() : '';
  const parts = [];
  if (ack) parts.push(ack);

  // 3. Fixed lines: the agent never prices, never confirms a date, never invents.
  if (out?.asks_price === true || out?.asks_availability === true) parts.push(config.texts.priceOrAvailability);
  else if (out?.asks_unknown === true) parts.push(config.texts.unknown);

  // 4. Confirmation of the summary closes the lead as ready for a quote.
  const question = nextQuestion(config, state.fields);
  if (!question && state.summarySent && !changed && out?.confirms_summary === true) {
    state.status = 'ready';
    state.closed = true;
    state.agentMessages += 1;
    return { lead: state, reply: config.texts.closing, counted: true };
  }

  // 5. Message limit: hand over what we have instead of asking forever.
  if (state.agentMessages + 1 >= config.maxAgentMessages && question) {
    state.closed = true;
    state.agentMessages += 1;
    return { lead: state, reply: config.texts.limit, counted: true };
  }

  // 6. Ask the next missing detail, or send the summary for confirmation.
  if (question) {
    parts.push(question.text);
    state.summarySent = false;
  } else {
    parts.push(summaryText(config, state.fields));
    state.summarySent = true;
  }
  state.agentMessages += 1;
  return { lead: state, reply: parts.join('\n'), counted: true };
}
