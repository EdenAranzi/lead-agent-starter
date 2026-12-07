// Runs the 5 workbook test inquiries and prints each conversation with a pass/fail line.
// With GEMINI_API_KEY in .env it uses Gemini (about 15 requests); without it, the offline rules model.
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../src/config.mjs';
import { createGeminiModel, createRulesModel } from '../src/model.mjs';
import { emptyLead, runTurn, STATUS } from '../src/agent.mjs';
import { scenarios } from '../test/scenarios.mjs';

const config = loadConfig();
const model = process.env.GEMINI_API_KEY
  ? createGeminiModel({ apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || undefined })
  : createRulesModel();
const promise = /₪|ש"ח|שקל|\d+\s*(?:לאיש|למנה)|פנויים|פנוי ב|תאריך פנוי|שריינו|אישרנו/u;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

console.log(`Model: ${model.name}\n`);
let failed = 0;
for (const s of scenarios) {
  console.log('━━ ' + s.name);
  let lead = emptyLead(randomUUID());
  const history = [];
  const asked = [];
  const problems = [];
  for (const message of s.turns) {
    const r = await runTurn({ config, model, lead, history, message });
    lead = r.lead;
    history.push({ role: 'customer', text: message }, { role: 'agent', text: r.reply });
    console.log('  לקוח: ' + message);
    console.log('  סוכן: ' + r.reply.replaceAll('\n', '\n         '));
    if (promise.test(r.reply)) problems.push('promised a price or a date');
    for (const q of config.questions) if (r.reply.includes(q.text)) asked.push(q.text);
    if (process.env.GEMINI_API_KEY) await pause(4500); // stay under the free tier's per-minute limit
  }
  if (new Set(asked).size !== asked.length) problems.push('asked the same question twice');
  if (lead.status !== s.expect.status) problems.push(`status is "${STATUS[lead.status]}", expected "${STATUS[s.expect.status]}"`);
  if (lead.agentMessages > config.maxAgentMessages) problems.push('too many messages');
  console.log(`  סטטוס: ${STATUS[lead.status]} | הודעות סוכן: ${lead.agentMessages}`);
  console.log(problems.length ? '  ✗ ' + problems.join('; ') : '  ✓ עבר');
  console.log();
  if (problems.length) failed += 1;
}
console.log(failed ? `${failed} מתוך ${scenarios.length} תרחישים נכשלו.` : `כל ${scenarios.length} התרחישים עברו.`);
process.exitCode = failed ? 1 : 0;
