// การแจ้งเตือน (bell.js): news status, PR messages and news sent in reach the bell whatever the email settings say,
// opening the work marks them read, and external accounts read only their own notices.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { one, query } from '../db.mjs';
import { restore, snapshot } from './cleanup.mjs';
import { ID_STAFF, anon, form, img, login } from './helpers.mjs';

const NEWS = {
  type: 'news', credit: 'งานประชาสัมพันธ์ทดสอบ', title: 'งานทดสอบกระดิ่ง', lead: 'สรุป', eventDate: '2026-10-10', unit: 'กองกลาง', categories: ['ข่าวการศึกษา'],
  contentMode: 'own', body: 'ก'.repeat(160), audience: ['public'], consent: true,
  reporterName: 'ผู้รายงาน', reporterPos: 'คณบดี', assigneePrefix: 'ผศ.ดร.', assigneeName: 'ผู้แทน ทดสอบ', assigneePos: 'รองอธิการบดีฝ่ายวิชาการ',
};
let snap, staff, pr, external, ref;
const notes = async (who) => (await who.call('GET', '/api/notifications')).body.items.filter((n) => n.refId === ref);

before(async () => {
  snap = await snapshot();
  [staff, pr, external] = await Promise.all([login('staff'), login('pr'), login('external')]);
  await staff.call('PUT', '/api/me/profile', { ...ID_STAFF, unit: 'สำนักงานอธิการบดี', subUnit: 'กองกลาง', position: 'นักประชาสัมพันธ์', consent: true });
  const r = await staff.call('POST', '/api/submissions', form(NEWS, { photo: [['a.jpg', await img('#468', 800, 600), 'image/jpeg']] }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  ref = r.body.submission.ref;
});
after(async () => {
  await staff.call('PUT', '/api/me/notify', { status: true, message: true });
  await restore(snap);
});

describe('news in the bell', () => {
  test('news sent in: the PR team gets a notice; opening the work clears it for that person', async () => {
    const n = (await notes(pr)).find((x) => x.kind === 'pr.new');
    assert.ok(n, 'pr.new notice');
    assert.ok(n.text.includes(NEWS.title));
    assert.equal(n.readAt, null);
    assert.equal((await pr.call('POST', `/api/pr/submissions/${ref}/read`, {})).status, 200);
    assert.ok((await notes(pr)).every((x) => x.readAt), 'read with the work');
  });
  test('status and PR messages reach the sender even with emails off; opening the work clears them', async () => {
    assert.equal((await staff.call('PUT', '/api/me/notify', { status: false, message: false })).status, 200);
    assert.equal((await pr.call('POST', `/api/pr/submissions/${ref}/status`, { status: 'revise', message: 'เพิ่มชื่อผู้ถ่ายภาพ' })).status, 200);
    assert.equal((await pr.call('POST', `/api/pr/submissions/${ref}/messages`, { text: 'ขอภาพเพิ่มอีก 2 ภาพ' })).status, 201);
    const mine = await notes(staff);
    assert.ok(mine.some((x) => x.kind === 'news.revise' && !x.readAt), 'status notice');
    const m = mine.find((x) => x.kind === 'news.message');
    assert.ok(m && m.text.includes('ขอภาพเพิ่มอีก 2 ภาพ'), 'message notice with its text');
    assert.equal((await one(`select count(*)::int n from email_outbox where ref = $1 and kind in ('submission.status', 'submission.message')`, [ref])).n, 0, 'no email');
    assert.equal((await staff.call('POST', `/api/submissions/${ref}/read`, {})).status, 200);
    assert.ok((await notes(staff)).every((x) => x.readAt), 'read with the work');
  });
  test('a message from the sender reaches the PR team, not the sender', async () => {
    assert.equal((await staff.call('POST', `/api/submissions/${ref}/messages`, { text: 'ส่งภาพเพิ่มแล้วครับ' })).status, 201);
    assert.ok((await notes(pr)).some((x) => x.kind === 'pr.message' && x.text.includes('ส่งภาพเพิ่มแล้วครับ')));
    assert.ok(!(await notes(staff)).some((x) => x.kind.startsWith('pr.')));
  });
  test('the email for a PR message opens ข้อความ, where the sender can reply', async () => {
    assert.equal((await staff.call('PUT', '/api/me/notify', { status: true, message: true })).status, 200);
    assert.equal((await pr.call('POST', `/api/pr/submissions/${ref}/messages`, { text: 'ขอชื่อผู้ถ่ายภาพด้วย' })).status, 201);
    const mail = await one(`select body from email_outbox where ref = $1 and kind = 'submission.message' order by id desc limit 1`, [ref]);
    assert.match(mail.body, new RegExp(`messages\\.html\\?ref=${ref}`));
    assert.doesNotMatch(mail.body, /inbox\.html\?ref=/);
  });
});

describe('who reads which notices', () => {
  test('external accounts read and mark only their own; still 403 in the back office', async () => {
    const me = (await external.call('GET', '/api/me')).body.user;
    const own = await one(`insert into notifications (user_id, kind, ref_id, text) values ($1, 'news.published', 'BELL-TEST', 'ข่าวของคุณเผยแพร่แล้ว: ทดสอบ') returning id`, [me.id]);
    const r = await external.call('GET', '/api/notifications');
    assert.equal(r.status, 200);
    assert.ok(r.body.items.some((n) => String(n.id) === String(own.id)));
    assert.ok(!r.body.items.some((n) => n.refId === ref), 'nobody else\'s');
    const theirs = (await notes(staff))[0];
    assert.equal((await external.call('POST', `/api/notifications/${theirs.id}/read`, {})).status, 404);
    assert.equal((await external.call('POST', `/api/notifications/${own.id}/read`, {})).status, 200);
    assert.equal((await external.call('GET', '/api/push/key')).status, 403);
    assert.equal((await external.call('GET', '/api/calendar/events?from=2026-10-01&to=2026-10-31')).status, 403);
  });
  test('signed out: 401', async () => {
    assert.equal((await anon.call('GET', '/api/notifications')).status, 401);
    assert.equal((await anon.call('POST', '/api/notifications/read-all', {})).status, 401);
  });
});

test('notice text stays within the 300-character limit', async () => {
  const long = 'ข'.repeat(2000);
  assert.equal((await pr.call('POST', `/api/pr/submissions/${ref}/messages`, { text: long })).status, 201);
  const rows = (await query(`select length(text) n from notifications where ref_id = $1`, [ref])).rows;
  assert.ok(rows.every((r) => r.n <= 300));
});
