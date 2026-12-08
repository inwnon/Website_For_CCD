// กล่องข้อความของทีม PR (messages.html, GET /api/pr/messages): every sender's work with messages, newest message first,
// and the menu count /api/me prMessagesUnread = work whose last message is from the sender and PR has not read.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { query } from '../db.mjs';
import { restore, snapshot } from './cleanup.mjs';
import { ID_STAFF, form, img, login } from './helpers.mjs';

const NEWS = {
  type: 'news', credit: 'งานประชาสัมพันธ์ทดสอบ', title: 'งานทดสอบกล่องข้อความ', lead: 'สรุป', eventDate: '2026-10-10', unit: 'กองกลาง', categories: ['ข่าวการศึกษา'],
  contentMode: 'own', body: 'ก'.repeat(160), audience: ['public'], consent: true,
  reporterName: 'ผู้รายงาน', reporterPos: 'คณบดี', assigneePrefix: 'ผศ.ดร.', assigneeName: 'ผู้แทน ทดสอบ', assigneePos: 'รองอธิการบดีฝ่ายวิชาการ',
};
let snap, staff, pr, refA, refB;
const inbox = async (qs = '') => (await pr.call('GET', `/api/pr/messages${qs}`)).body;
const count = async () => (await pr.call('GET', '/api/me')).body.prMessagesUnread;
const notes = async (ref) => (await pr.call('GET', '/api/notifications')).body.items.filter((n) => n.refId === ref);
const send = async (title) => {
  const r = await staff.call('POST', '/api/submissions', form({ ...NEWS, title }, { photo: [['a.jpg', await img('#468', 800, 600), 'image/jpeg']] }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.submission.ref;
};

before(async () => {
  snap = await snapshot();
  [staff, pr] = await Promise.all([login('staff'), login('pr')]);
  await staff.call('PUT', '/api/me/profile', { ...ID_STAFF, unit: 'สำนักงานอธิการบดี', subUnit: 'กองกลาง', position: 'นักประชาสัมพันธ์', consent: true });
  refA = await send('งานกล่องข้อความ ก');
  refB = await send('งานกล่องข้อความ ข');
});
after(async () => { await restore(snap); });

describe('PR inbox', () => {
  test('only the PR team opens it; others get no count', async () => {
    for (const as of ['staff', 'student', 'external', 'secretary', 'executive', 'coordinator']) {
      const who = as === 'staff' ? staff : await login(as);
      assert.equal((await who.call('GET', '/api/pr/messages')).status, 403, as);
      assert.equal((await who.call('GET', '/api/me')).body.prMessagesUnread, undefined, as);
    }
    assert.equal((await (await login('admin')).call('GET', '/api/pr/messages')).status, 200);
  });

  test('work without messages is not listed', async () => {
    const refs = (await inbox()).items.map((i) => i.ref);
    assert.ok(!refs.includes(refA) && !refs.includes(refB));
  });

  test('sender messages: listed newest first, counted until PR reads', async () => {
    const before = await count();
    assert.equal((await staff.call('POST', `/api/submissions/${refA}/messages`, { text: 'ข้อความทดสอบคำว่า มะพร้าวน้ำหอม' })).status, 201);
    assert.equal((await staff.call('POST', `/api/submissions/${refB}/messages`, { text: 'ขอแก้ชื่อผู้ลงนามครับ' })).status, 201);
    assert.equal(await count(), before + 2);
    const r = await inbox();
    const refs = r.items.map((i) => i.ref);
    assert.ok(refs.indexOf(refB) < refs.indexOf(refA), 'newest message first');
    assert.equal(r.unread, before + 2);
    const b = r.items.find((i) => i.ref === refB);
    assert.deepEqual({ ...b, last: { ...b.last, at: null } }, {
      ref: refB, title: 'งานกล่องข้อความ ข', type: 'news', status: 'review', unit: 'กองกลาง', unread: true, count: 1,
      sender: { name: b.sender.name, role: 'staff' }, last: { from: 'sender', text: 'ขอแก้ชื่อผู้ลงนามครับ', at: null },
    });
    assert.ok(b.sender.name);
    assert.ok((await notes(refB)).some((n) => n.kind === 'pr.message' && !n.readAt), 'message notice in the bell');
    // PR opens B in กล่องข้อความ: read, out of the count and of ยังไม่ได้อ่าน; the bell's message notice clears,
    // the งานใหม่ notice (not seen here) stays
    assert.equal((await pr.call('POST', `/api/pr/submissions/${refB}/read`, { messages: true })).status, 200);
    assert.equal(await count(), before + 1);
    const unread = (await inbox('?unread=1')).items.map((i) => i.ref);
    assert.ok(unread.includes(refA) && !unread.includes(refB));
    const bell = await notes(refB);
    assert.ok(bell.filter((n) => n.kind === 'pr.message').every((n) => n.readAt));
    assert.ok(bell.some((n) => n.kind === 'pr.new' && !n.readAt));
  });

  test('a message from the sender links to กล่องข้อความ in the email; the back-office pages get the count', async () => {
    const mails = (await query("select body from email_outbox where ref = $1 and kind = 'pr.message'", [refA])).rows;
    assert.ok(mails.length > 0);
    assert.ok(mails.every((m) => m.body.includes(`messages.html?ref=${refA}`)), mails[0].body);
    const arrivals = (await pr.call('GET', '/api/pr/arrivals')).body;
    assert.equal(arrivals.messagesUnread, await count());
  });

  test('a teammate read it first: opening it still clears this person\'s message notices', async () => {
    const admin = await login('admin');
    assert.equal((await staff.call('POST', `/api/submissions/${refB}/messages`, { text: 'เพิ่มอีกนิดครับ' })).status, 201);
    assert.equal((await admin.call('POST', `/api/pr/submissions/${refB}/read`, { messages: true })).status, 200);
    assert.ok((await notes(refB)).some((n) => n.kind === 'pr.message' && !n.readAt), 'pr still has it');
    assert.equal((await pr.call('POST', `/api/pr/submissions/${refB}/read`, { messages: true })).status, 200);
    assert.ok((await notes(refB)).filter((n) => n.kind === 'pr.message').every((n) => n.readAt));
  });

  test('PR replies: the last word is PR, no longer counted; the sender sees งานประชาสัมพันธ์', async () => {
    const before = await count();
    const r = await pr.call('POST', `/api/pr/submissions/${refA}/messages`, { text: 'รับทราบครับ' });
    assert.equal(r.status, 201);
    assert.equal(r.body.submission.thread.at(-1).name, 'งานประชาสัมพันธ์');
    assert.equal(await count(), before - 1);
    const a = (await inbox()).items.find((i) => i.ref === refA);
    assert.deepEqual([a.unread, a.count, a.last.from], [false, 2, 'pr']);
    assert.equal((await staff.call('GET', `/api/submissions/${refA}`)).body.submission.thread.at(-1).name, 'งานประชาสัมพันธ์');
  });

  test('unread work whose last message is PR is not counted (work sent again)', async () => {
    const before = await count();
    // Changes from the sender mark the work unread for PR without a new message
    assert.equal((await pr.call('POST', `/api/pr/submissions/${refA}/status`, { status: 'revise', message: 'ขอภาพเพิ่ม' })).status, 200);
    const again = await staff.call('PUT', `/api/submissions/${refA}`, form({ ...NEWS, title: 'งานกล่องข้อความ ก' }, {}));
    assert.equal(again.status, 200, JSON.stringify(again.body));
    const a = (await inbox()).items.find((i) => i.ref === refA);
    assert.equal(a.unread, true);
    assert.equal(a.last.from, 'pr');
    assert.equal(await count(), before);
    assert.ok(!(await inbox('?unread=1')).items.some((i) => i.ref === refA));
    // Opening it in กล่องข้อความ leaves it unread in งานที่ส่งเข้ามา (the work sent again is not seen there)
    assert.equal((await pr.call('POST', `/api/pr/submissions/${refA}/read`, { messages: true })).status, 200);
    assert.equal((await inbox()).items.find((i) => i.ref === refA).unread, true);
  });

  test('search finds title, ref, sender and message text', async () => {
    for (const q of ['มะพร้าวน้ำหอม', refA, 'กล่องข้อความ ก']) {
      const refs = (await inbox(`?q=${encodeURIComponent(q)}`)).items.map((i) => i.ref);
      assert.ok(refs.includes(refA), q);
      assert.ok(!refs.includes(refB), q);
    }
    assert.equal((await pr.call('GET', `/api/pr/messages?q=${'ก'.repeat(101)}`)).status, 400);
  });

  test('work PR deleted leaves the inbox and the count', async () => {
    assert.equal((await staff.call('POST', `/api/submissions/${refB}/messages`, { text: 'ยังรออยู่ครับ' })).status, 201);
    const before = await count();
    assert.equal((await pr.call('POST', `/api/pr/submissions/${refB}/status`, { status: 'rejected' })).status, 200);
    assert.equal(await count(), before - 1);
    assert.ok(!(await inbox()).items.some((i) => i.ref === refB));
  });
});
