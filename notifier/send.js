// Runs every ~10 minutes from GitHub Actions: sends reminders, nags and pokes as Web Push.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import * as webpush from 'web-push';
import { nagText, pokeText } from '../docs/messages.js';

const NAG_EVERY = { soft: 4 * 36e5, pushy: 36e5 };
const QUIET_FROM = 22, QUIET_TO = 8;            // no nags 22:00–08:00
const TZ = 'Asia/Jerusalem';
const AT_WINDOW = 6 * 36e5;                      // don't send "it's time" more than 6h late

const hourIn = (ms, tz) => +new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }).format(ms);
const fmt = ms => new Date(ms).toLocaleString('he-IL', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** Pure: decides what to send and what to write back. */
export function plan(tasks, people, now = Date.now()) {
  const out = [], updates = {};
  const upd = (id, f) => Object.assign(updates[id] ??= {}, f);
  const targets = t => (t.owner === 'shared' ? Object.keys(people) : people[t.owner] ? [t.owner] : []);
  const otherOf = w => people[Object.keys(people).find(k => k !== w)] || { name: '', female: false };
  const open = tasks.filter(t => !t.done);

  for (const t of open) {
    // Reminders
    if (t.dueAt && t.remind != null) {
      const key = String(t.dueAt);
      if (now >= t.dueAt) {
        if (t.sentAt !== key) {
          if (now < t.dueAt + AT_WINDOW) for (const w of targets(t)) out.push({ who: w, title: 'הגיע הזמן', body: `„${t.title}”`, tag: 'due-' + t.id });
          upd(t.id, { sentAt: key, sentPre: key });
        }
      } else if (t.remind > 0 && now >= t.dueAt - t.remind * 6e4 && t.sentPre !== key) {
        for (const w of targets(t)) out.push({ who: w, title: 'תזכורת', body: `„${t.title}”, ${fmt(t.dueAt)}`, tag: 'pre-' + t.id });
        upd(t.id, { sentPre: key });
      }
    }
    // Pokes
    if (t.poke && !t.poke.sent && people[t.poke.by]) {
      for (const w of targets(t).filter(w => w !== t.poke.by))
        out.push({ who: w, title: 'הצקה!', body: pokeText(people[t.poke.by], people[w], t), tag: 'poke-' + t.id });
      upd(t.id, { 'poke.sent': true });
    }
  }

  // Nags: at most one per person per run, the most urgent one that is due for a nag.
  const h = hourIn(now, TZ);
  if (!(h >= QUIET_FROM || h < QUIET_TO)) {
    for (const w of Object.keys(people)) {
      const cand = open.filter(t => !updates[t.id] && targets(t).includes(w) && t.nag && t.nag !== 'off' && !(t.snoozeUntil > now)
          && now - (t.lastNag?.[w] ?? t.created ?? 0) >= (NAG_EVERY[t.nag] ?? NAG_EVERY.soft))
        .sort((a, b) => (a.dueAt ?? 9e15) - (b.dueAt ?? 9e15));
      const t = cand[0];
      if (!t) continue;
      out.push({ who: w, title: 'רק מזכירים…', body: nagText(people[w], otherOf(w), t, now), tag: 'nag-' + t.id });
      upd(t.id, { ['lastNag.' + w]: now });
    }
  }
  return { out, updates };
}

async function main() {
  const sa = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!sa) { console.log('Secret FIREBASE_SERVICE_ACCOUNT is not set yet: skipping (see README, step 5).'); return; }
  initializeApp({ credential: cert(JSON.parse(sa)) });
  const db = getFirestore();

  // VAPID keys live in Firestore: created on the first run, never in the repo.
  const privRef = db.doc('private/vapid');
  let keys = (await privRef.get()).data();
  if (!keys?.publicKey) {
    keys = webpush.generateVAPIDKeys();
    await privRef.set(keys);
    console.log('Created VAPID keys');
  }
  await db.doc('public/vapid').set({ key: keys.publicKey });
  const owner = process.env.GITHUB_REPOSITORY_OWNER;
  webpush.setVapidDetails(owner ? `https://${owner.toLowerCase()}.github.io` : 'mailto:noreply@example.com', keys.publicKey, keys.privateKey);

  const people = {};
  (await db.collection('allowed').get()).forEach(d => { const v = d.data(); if (v.who) people[v.who] = { name: v.name || v.who, female: !!v.female }; });
  const tasks = (await db.collection('tasks').where('done', '==', false).get()).docs.map(d => ({ ...d.data(), id: d.id }));
  const subsSnap = await db.collection('subs').get();
  const subs = subsSnap.docs.map(d => ({ ref: d.ref, ...d.data() }));

  const { out, updates } = plan(tasks, people);

  // Welcome push for newly enabled devices
  for (const s of subs.filter(s => s.welcome)) {
    out.push({ only: s, title: 'ההתראות פועלות', body: `מעכשיו נזכיר (ונציק) גם כשהאפליקציה סגורה.`, tag: 'welcome' });
    await s.ref.update({ welcome: false });
  }

  let sent = 0, gone = 0;
  for (const m of out) {
    const list = m.only ? [m.only] : subs.filter(s => s.who === m.who);
    for (const s of list) {
      try {
        await webpush.sendNotification(s.sub, JSON.stringify({ title: m.title, body: m.body, tag: m.tag }), { TTL: 6 * 3600 });
        sent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) { await s.ref.delete(); gone++; }
        else console.error('push failed', e.statusCode, e.body || e.message);
      }
    }
  }
  for (const [id, f] of Object.entries(updates)) await db.doc('tasks/' + id).update(f);
  console.log(`tasks=${tasks.length} subs=${subs.length} messages=${out.length} sent=${sent} removed=${gone}`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  main().catch(e => { console.error(e); process.exit(1); });
}
