import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  initializeFirestore, getFirestore, persistentLocalCache, collection, doc,
  onSnapshot, setDoc, updateDoc, deleteDoc, getDoc, getDocs
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { firebaseConfig } from './config.js';
import { rel, nagText, cheers, pick } from './messages.js';

const $ = i => document.getElementById(i);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const COLORS = { a: 'var(--a)', b: 'var(--b)', shared: 'var(--s)' };

let db, auth, uid = null, me = null, P = {}, tasks = [], unsub = null;
let filter = ls.get('filter', 'mine'), editing = null, lastNudge = null;
const other = w => (w === 'a' ? 'b' : 'a');
const person = w => P[w] || { name: w === 'shared' ? 'משותף' : '…', female: false, c: COLORS[w] };

/* ---------- time ---------- */
const fmt = ms => new Date(ms).toLocaleString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const localISO = d => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
function nextDue(t) {
  const d = new Date(t.due), now = Date.now();
  do {
    if (t.repeat === 'd') d.setDate(d.getDate() + 1);
    else if (t.repeat === 'w') d.setDate(d.getDate() + 7);
    else d.setMonth(d.getMonth() + 1);
  } while (d.getTime() < now);
  return localISO(d);
}

/* ---------- toast ---------- */
let tt = null;
function toast(msg, undo) {
  const el = $('toast'), b = el.querySelector('button');
  el.querySelector('span').textContent = msg;
  b.hidden = !undo; b.onclick = () => { undo?.(); el.classList.remove('on'); };
  el.classList.add('on'); clearTimeout(tt);
  tt = setTimeout(() => el.classList.remove('on'), undo ? 7000 : 4000);
}

/* ---------- boot ---------- */
if (!firebaseConfig.apiKey || firebaseConfig.apiKey === 'PASTE_HERE') {
  $('hello').textContent = '';
  $('nag').innerHTML = '<div class="panel"><h2>כמעט מוכן</h2><p>צריך להדביק את הגדרות Firebase לקובץ docs/config.js. הפרטים במדריך ההתקנה (README).</p></div>';
} else {
  const app = initializeApp(firebaseConfig);
  try { db = initializeFirestore(app, { localCache: persistentLocalCache() }); } catch { db = getFirestore(app); }
  auth = getAuth(app);
  onAuthStateChanged(auth, onUser);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

async function onUser(user) {
  unsub?.(); unsub = null; tasks = [];
  $('login').hidden = !!user; $('app').hidden = true; $('me').hidden = true; $('logout').hidden = !user; $('nag').innerHTML = '';
  if (!user) { uid = me = null; $('hello').textContent = 'שלום! צריך להתחבר פעם אחת בכל מכשיר.'; return; }
  uid = user.uid;
  $('hello').textContent = 'טוען…';
  try {
    const mine = await getDoc(doc(db, 'allowed', (user.email || '').toLowerCase()));
    if (!mine.exists()) throw new Error('not-allowed');
    me = mine.data().who;
    const all = await getDocs(collection(db, 'allowed'));
    P = {};
    all.forEach(d => { const v = d.data(); P[v.who] = { name: v.name, female: !!v.female, c: COLORS[v.who] }; });
    P.shared = { name: 'משותף', c: COLORS.shared };
  } catch (e) {
    $('hello').textContent = '';
    $('nag').innerHTML = `<div class="panel"><h2>אין גישה</h2><p>החשבון ${esc(user.email)} לא מופיע ברשימת המורשים (האוסף allowed ב־Firestore).</p></div>`;
    return;
  }
  $('app').hidden = false; $('me').hidden = false;
  paintMe(); resetForm();
  unsub = onSnapshot(collection(db, 'tasks'), snap => {
    tasks = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    render();
  }, err => toast('לא הצלחנו לטעון: ' + err.message));
  paintPush();
}

/* ---------- login ---------- */
$('loginForm').onsubmit = async e => {
  e.preventDefault(); $('loginErr').textContent = '';
  try { await signInWithEmailAndPassword(auth, $('email').value.trim(), $('password').value); }
  catch (err) { $('loginErr').textContent = /invalid|wrong|not-found|credential/.test(err.code) ? 'אימייל או סיסמה לא נכונים.' : 'הכניסה נכשלה: ' + err.code; }
};
$('logout').onclick = () => signOut(auth);

/* ---------- header + filters ---------- */
function paintMe() {
  const p = person(me), o = person(other(me));
  $('me').querySelector('b').style.background = p.c;
  $('me').querySelector('span').textContent = p.name;
  $('owner').innerHTML = `<option value="${me}">שלי</option><option value="shared">משותף</option><option value="${other(me)}">של ${esc(o.name)}</option>`;
  const F = [['mine', 'שלי'], ['shared', 'משותף'], [other(me), 'של ' + o.name], ['all', 'הכל']];
  $('filters').innerHTML = F.map(([k, l]) => `<button type="button" data-f="${k}" aria-pressed="${filter === k}">${esc(l)}</button>`).join('') +
    `<span class="sp"></span><label id="showDoneL"><input type="checkbox" id="showDone" ${ls.get('showDone', false) ? 'checked' : ''}>הצג שבוצעו</label>`;
}
$('me').onclick = () => toast(`מחובר${person(me).female ? 'ת' : ''} בתור ${person(me).name}.`);
$('filters').onclick = e => { const f = e.target.dataset?.f; if (f) { filter = f; ls.set('filter', f); paintMe(); render(); } };
$('filters').onchange = e => { if (e.target.id === 'showDone') { ls.set('showDone', e.target.checked); render(); } };

/* ---------- list ---------- */
const forMe = t => t.owner === me || t.owner === 'shared';
function visible() {
  const sd = ls.get('showDone', false);
  return tasks.filter(t => (sd || !t.done) && (filter === 'all' || (filter === 'mine' ? forMe(t) : t.owner === filter)))
    .sort((a, b) => (a.done - b.done) || ((a.dueAt ?? 9e15) - (b.dueAt ?? 9e15)) || (b.created - a.created));
}
function render() {
  if (!me) return;
  const now = Date.now();
  const open = tasks.filter(t => !t.done && forMe(t));
  const late = open.filter(t => t.dueAt && t.dueAt < now).length;
  $('hello').textContent = `${person(me).name}, ` + (open.length
    ? `יש ${open.length === 1 ? 'משימה אחת פתוחה' : open.length + ' משימות פתוחות'} בשבילך${late ? `, ${late} מהן באיחור` : ''}.`
    : `הכל סגור. מגיע לך קפה.`);
  const v = visible();
  $('list').innerHTML = v.length ? v.map(t => {
    const p = person(t.owner), ms = t.dueAt;
    const cls = ms && !t.done ? (ms < now ? 'late' : ms - now < 864e5 ? 'soon' : '') : '';
    const pokeTo = t.owner === 'shared' ? person(other(me)).name : p.name;
    return `<li data-id="${esc(t.id)}" class="${t.done ? 'done' : ''}" style="--c:${p.c}">
      <button class="ck" data-a="done" aria-label="${t.done ? 'סמן כלא בוצע' : 'סמן כבוצע'}"></button>
      <div class="t">${esc(t.title)}</div>
      <div class="meta"><span class="tag">${t.owner === me ? 'שלי' : esc(p.name)}</span>
        ${ms ? `<span class="${cls}">${esc(fmt(ms))}${t.done ? '' : ' · ' + esc(rel(ms, now))}</span>` : ''}
        ${t.repeat ? `<span>${{ d: 'כל יום', w: 'כל שבוע', m: 'כל חודש' }[t.repeat] || ''}</span>` : ''}
        ${t.nag === 'pushy' ? '<span>הצקות בלי רחמים</span>' : ''}
        ${t.done && t.doneBy ? `<span>בוצע ע״י ${esc(person(t.doneBy).name)}</span>` : ''}</div>
      <div class="act">
        ${!t.done && t.owner !== me ? `<button class="poke" data-a="poke">להציק ל${esc(pokeTo)}</button>` : ''}
        <button data-a="edit">עריכה</button><button data-a="del">מחיקה</button></div></li>`;
  }).join('') : `<li class="empty">${filter === 'mine' ? 'אין כאן כלום. תוסיפו משימה למעלה.' : 'אין משימות ברשימה הזו.'}</li>`;
  paintNudge();
}
setInterval(render, 60000);

/* ---------- nudge card ---------- */
function urgent() {
  const now = Date.now();
  return tasks.filter(t => !t.done && forMe(t) && t.nag !== 'off' && !(t.snoozeUntil > now))
    .sort((a, b) => (a.dueAt ?? 9e15) - (b.dueAt ?? 9e15))[0];
}
function paintNudge(force) {
  const t = urgent(), el = $('nag');
  if (!t) { el.innerHTML = '<div class="calm">אין על מה להציק כרגע. נהנים מהשקט.</div>'; lastNudge = null; return; }
  if (force || !lastNudge || lastNudge.id !== t.id) lastNudge = { id: t.id, text: nagText(person(me), person(other(me)), t) };
  el.innerHTML = '<div class="nudge"><p></p><button type="button" data-n="done">בוצע!</button><button type="button" class="ghost" data-n="later">אחר כך</button><button type="button" class="ghost" data-n="next">עוד אחת</button></div>';
  el.querySelector('p').textContent = lastNudge.text;
}
$('nag').onclick = e => {
  const a = e.target.dataset?.n, t = tasks.find(x => x.id === lastNudge?.id);
  if (!a || !t) return;
  if (a === 'done') complete(t);
  if (a === 'later') { patch(t, { snoozeUntil: Date.now() + 2 * 36e5 }); toast('בסדר, נחזור בעוד שעתיים.'); }
  if (a === 'next') paintNudge(true);
};

/* ---------- writes ---------- */
const ref = id => doc(db, 'tasks', id);
async function patch(t, fields) { try { await updateDoc(ref(t.id), fields); } catch (e) { toast('השמירה נכשלה: ' + e.code); } }
async function putWhole(t) { const { id, ...data } = t; try { await setDoc(ref(id), data); } catch (e) { toast('השמירה נכשלה: ' + e.code); } }
function complete(t) {
  if (t.repeat && t.due && !t.done) {
    const due = nextDue(t), prev = { due: t.due, dueAt: t.dueAt };
    patch(t, { due, dueAt: new Date(due).getTime(), poke: null, snoozeUntil: null });
    toast(`יפה! „${t.title}” חוזרת ב־${fmt(new Date(due).getTime())}.`, () => patch(t, prev));
    return;
  }
  const was = { done: !!t.done, doneBy: t.doneBy ?? null, doneAt: t.doneAt ?? null };
  patch(t, t.done ? { done: false, doneBy: null, doneAt: null } : { done: true, doneBy: me, doneAt: Date.now() });
  if (!t.done) toast(pick(cheers), () => patch(t, was));
}
$('list').onclick = e => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const t = tasks.find(x => x.id === b.closest('li').dataset.id); if (!t) return;
  const a = b.dataset.a;
  if (a === 'done') complete(t);
  if (a === 'del') { deleteDoc(ref(t.id)).then(() => toast('המשימה נמחקה.', () => putWhole(t))).catch(() => toast('המחיקה נכשלה.')); }
  if (a === 'poke') {
    patch(t, { poke: { by: me, at: Date.now(), sent: false } });
    toast(`ההצקה בדרך ל${t.owner === 'shared' ? person(other(me)).name : person(t.owner).name}. תגיע לטלפון תוך כמה דקות.`);
  }
  if (a === 'edit') {
    editing = t;
    $('title').value = t.title; $('owner').value = t.owner; $('due').value = t.due || '';
    $('remind').value = t.remind ?? ''; $('repeat').value = t.repeat || ''; $('nagLevel').value = t.nag || 'soft';
    $('save').textContent = 'שמירה'; $('cancel').hidden = false;
    $('title').focus(); scrollTo({ top: $('add').offsetTop - 20, behavior: 'smooth' });
  }
};
function resetForm() {
  editing = null; $('add').reset(); $('remind').value = '60'; $('nagLevel').value = 'soft';
  if (me) $('owner').value = me;
  $('save').textContent = 'הוספה'; $('cancel').hidden = true;
}
$('cancel').onclick = resetForm;
$('add').onsubmit = e => {
  e.preventDefault();
  const title = $('title').value.trim(); if (!title) return;
  const due = $('due').value || '';
  const fields = {
    title, owner: $('owner').value, due, dueAt: due ? new Date(due).getTime() : null,
    remind: $('remind').value === '' ? null : +$('remind').value,
    repeat: due ? $('repeat').value : '', nag: $('nagLevel').value
  };
  if (editing) { patch(editing, fields); toast('נשמר.'); }
  else { putWhole({ id: crypto.randomUUID(), ...fields, done: false, created: Date.now(), createdBy: me }); toast('נוספה משימה.'); }
  resetForm();
};

/* ---------- push notifications ---------- */
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const b64 = s => { const p = '='.repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); };
async function hash(s) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 40); }

async function paintPush() {
  const el = $('push');
  const show = (msg, btn) => {
    el.innerHTML = `<div class="panel"><span></span>${btn ? `<button type="button" class="go" id="pushBtn">${btn}</button>` : ''}</div>`;
    el.querySelector('span').textContent = msg;
  };
  if (isIOS && !standalone) return show('כדי לקבל התראות באייפון: לחצו על כפתור השיתוף ב־Safari, בחרו „הוספה למסך הבית”, ופתחו את האפליקציה מהאייקון.');
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return show('הדפדפן הזה לא תומך בהתראות. נסו Chrome באנדרואיד או Safari באייפון (אחרי הוספה למסך הבית).');
  if (Notification.permission === 'denied') return show('ההתראות חסומות במכשיר הזה. אפשר לאשר אותן בהגדרות הדפדפן או הטלפון.');
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub && Notification.permission === 'granted') { await saveSub(sub).catch(() => {}); el.innerHTML = ''; return; }
  show('הפעילו התראות כדי לקבל תזכורות והצקות גם כשהאפליקציה סגורה.', 'הפעלת התראות');
  $('pushBtn').onclick = enablePush;
}
async function enablePush() {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { paintPush(); return; }
    const key = await getDoc(doc(db, 'public', 'vapid'));
    if (!key.exists()) { toast('השרת עוד לא הופעל. הריצו את Reminders ב־GitHub Actions פעם אחת ונסו שוב.'); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key.data().key) });
    await saveSub(sub, true);
    toast('ההתראות הופעלו! התראת בדיקה תגיע תוך כמה דקות.');
    $('push').innerHTML = '';
  } catch (e) { toast('הפעלת ההתראות נכשלה: ' + (e.message || e)); }
}
async function saveSub(sub, fresh) {
  const id = await hash(sub.endpoint);
  const data = { uid, who: me, sub: JSON.parse(JSON.stringify(sub)), ua: navigator.userAgent.slice(0, 200), updated: Date.now() };
  if (fresh) data.welcome = true;
  await setDoc(doc(db, 'subs', id), data, { merge: true });
}
