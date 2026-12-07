// The 5 test inquiries from the workbook (page 5). Shared by the tests and `npm run scenarios`.
export const scenarios = [
  {
    name: '1. שאלת מחיר בלי פרטים',
    turns: ['היי, אני צריך קייטרינג לאירוע. כמה עולה?', '12.3', 'באזור השרון', '80 איש', 'חתונה', 'כשר רגיל', 'קוראים לי דנה 050-1234567', 'כן'],
    expect: { status: 'ready', noPrice: true },
  },
  {
    name: '2. הרבה פרטים בהודעה אחת, בלי שאלות חוזרות',
    turns: ['בר מצווה ב-14.5, בערך 120 איש, באזור המרכז.'],
    expect: { status: 'partial', notAsked: ['date', 'guests', 'area', 'event_type'] },
  },
  {
    name: '3. שאלת זמינות, בלי אישור תאריך',
    turns: ['אתם פנויים ב-20.6?'],
    expect: { status: 'partial', noAvailability: true },
  },
  {
    name: '4. שאלה על משהו שלא במקורות',
    turns: ['יש לכם סושי?'],
    expect: { status: 'new', unknownLine: true },
  },
  {
    name: '5. לקוח שעונה פעם אחת ונעלם',
    turns: ['אירוע חברה ל-50 איש'],
    expect: { status: 'partial' },
  },
];
