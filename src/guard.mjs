// Output guard. Adapted from generic-lead-age src/business-output-guard.ts:
// the model's free text never reaches the customer if it could be read as
// a price, a date/availability promise, a link, or a second question.
// Fixed lines and questions come from config/agent.json, never from the model.

const PRICE = /(?:₪|€|\$|ש["״']?ח|שקל|\b(?:nis|ils|usd|eur)\b|מחיר|עלות|עולה|תמחור|הנחה|מבצע|price|cost|discount)/iu;
const AVAILABILITY = /(?:פנוי|פנויה|פנויים|זמין|זמינה|זמינים|תפוס|תפוסה|פתוח לאירוע|אפשר לסגור|סגרנו|שריינו|נשריין|מאושר|מאשר|מאשרים|available|booked|confirm)/iu;
const LINK = /(?:https?:\/\/|www\.|\.(?:com|co\.il|net|org|io)\b)/iu;
const NUMBER = /\d/u;

export function checkModelText(text) {
  const t = typeof text === 'string' ? text.trim() : '';
  const issues = [];
  if (!t) return { ok: false, issues: ['EMPTY'] };
  if (t.length > 160) issues.push('TOO_LONG');
  if (PRICE.test(t)) issues.push('PRICE');
  if (AVAILABILITY.test(t)) issues.push('AVAILABILITY');
  if (LINK.test(t)) issues.push('LINK');
  if (NUMBER.test(t)) issues.push('NUMBER'); // numbers belong in the summary, which the code writes
  if (/[?؟]/u.test(t)) issues.push('QUESTION'); // only the configured question may ask
  if (/[<>\x00-\x08\x0b-\x1f]/u.test(t)) issues.push('MARKUP');
  return { ok: issues.length === 0, issues };
}

// Stored field values are customer data: keep them short and plain.
export function cleanValue(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[<>\x00-\x1f]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 120);
}
