// Shared texts for the app and for the notifier (runs in the browser and in Node).
// person = {name, female}

export function rel(ms, now = Date.now()) {
  const d = ms - now, a = Math.abs(d);
  const m = Math.round(a / 6e4), h = Math.round(a / 36e5), dy = Math.round(a / 864e5);
  const s = m < 60 ? (m <= 1 ? 'דקה' : m + ' דקות')
    : h < 24 ? (h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : h + ' שעות')
    : (dy === 1 ? 'יום' : dy === 2 ? 'יומיים' : dy + ' ימים');
  return d >= 0 ? 'בעוד ' + s : 'באיחור של ' + s;
}

const g = (female, m, f) => (female ? f : m);
const pick = a => a[Math.floor(Math.random() * a.length)];

const lines = [
  (p, t, o) => `${p.name}, „${t}” ${g(p.female, 'מסתכלת עליך', 'מסתכלת עלייך')} בעיניים עצובות.`,
  (p, t, o) => `רק מזכירים בעדינות: „${t}”. ${g(p.female, 'אתה יודע', 'את יודעת')} שנחזור, נכון?`,
  (p, t, o) => `„${t}”: חמש דקות עכשיו, שקט נפשי לכל השבוע.`,
  (p, t, o) => `${p.name}, ${o.name} ${g(o.female, 'שאל', 'שאלה')} אם „${t}” כבר קרה. מה לענות?`,
  (p, t, o) => `הרשימה לא תתקצר מעצמה. „${t}” מחכה לך, ${p.name}.`,
  (p, t, o) => `${g(p.female, 'גיבור אמיתי מסמן', 'גיבורה אמיתית מסמנת')} וי על „${t}”. סתם, אבל באמת.`,
];
const lateLines = [
  (p, t, o, a) => `„${t}” ${a}. ${o.name} כבר ${g(o.female, 'שם', 'שמה')} לב?`,
  (p, t, o, a) => `אהממ… ${p.name}? „${t}” ${a}. לא נעים לנו להציק, אבל זה התפקיד.`,
];

export function nagText(p, o, task, now = Date.now()) {
  if (task.dueAt && task.dueAt < now) return pick(lateLines)(p, task.title, o, rel(task.dueAt, now));
  return pick(lines)(p, task.title, o);
}

export function pokeText(by, to, task) {
  return `${by.name} ${g(by.female, 'מציק', 'מציקה')} לך על „${task.title}”. ${g(to.female, 'יאללה, אתה בטח תספיק', 'יאללה, את בטח תספיקי')}.`;
}

export const cheers = ['יש! עוד אחת ירדה.', 'כל הכבוד!', 'וי. איזה כיף.', 'נהדר, פחות אחת.'];
export { pick };
