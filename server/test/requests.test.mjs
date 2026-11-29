// คำขอใช้บริการ (SPEC.md §2, §4, §8): who sees and decides what, the event an approval makes, notifications and PDPA.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, describe, test } from 'node:test';
import sharp from 'sharp';
import { one, query, tx } from '../db.mjs';
import { abs } from '../files.mjs';
import { erase } from '../privacy.mjs';
import { restore, snapshot } from './cleanup.mjs';
import { anon, form, login } from './helpers.mjs';

const HOUR = 60 * 60 * 1000;
const later = (hours) => new Date(Date.now() + hours * HOUR).toISOString();
const TEMP_EMAIL = 'requests-test@sru.ac.th';
const UUID = '00000000-0000-4000-8000-000000000000';
const body = (over = {}) => ({ title: 'งานทดสอบคำขอ', type: 'photo', location: 'หอประชุมทดสอบ', startAt: later(24 * 5), endAt: later(24 * 5 + 2), details: 'รายละเอียดทดสอบ', ...over });

let snap, pr, admin, student, secretary, executive, staff, external, ids;
const idOf = async (who) => (await who.call('GET', '/api/me')).body.user.id;
const notes = async (who, ref) => (await who.call('GET', '/api/notifications')).body.items.filter((n) => n.refId === ref);
const submit = async (over) => {
  const r = await secretary.call('POST', '/api/requests', body(over));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.request;
};

before(async () => {
  snap = await snapshot();
  [pr, admin, student, secretary, executive, staff, external] = await Promise.all(['pr', 'admin', 'student', 'secretary', 'executive', 'staff', 'external'].map(login));
  ids = { student: await idOf(student), secretary: await idOf(secretary) };
});
after(async () => {
  await query('delete from users where email = $1', [TEMP_EMAIL]);
  await restore(snap);
});

describe('submitting', () => {
  test('a secretary submits: pending, PR is told in-app and by email, audit_log has it', async () => {
    const r = await submit();
    assert.equal(r.status, 'pending');
    assert.equal(r.eventId, null);
    assert.equal((await notes(pr, r.id))[0].kind, 'request.new');
    assert.ok((await one(`select count(*)::int n from email_outbox where kind = 'request.new' and ref = $1`, [r.id])).n >= 1);
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'request.create' and target = $1`, [r.id])).n, 1);
  });
  test('bad input is refused, field by field', async () => {
    for (const over of [{ title: ' ' }, { type: 'catering' }, { location: '' }, { startAt: 'พรุ่งนี้' }, { startAt: later(-1) }, { endAt: later(24) }]) {
      const field = Object.keys(over)[0];
      const r = await secretary.call('POST', '/api/requests', body(over));
      assert.equal(r.status, 400, field);
      assert.ok(r.body.details?.[field], field);
    }
    assert.equal((await secretary.call('POST', '/api/requests', body({ details: 'ก'.repeat(2001) }))).status, 400);
  });
  test('the requester cancels while pending, and only their own', async () => {
    const r = await submit();
    assert.equal((await pr.call('POST', `/api/requests/${r.id}/cancel`, {})).status, 403);
    const done = await secretary.call('POST', `/api/requests/${r.id}/cancel`, {});
    assert.equal(done.body.request.status, 'cancelled');
    assert.equal((await secretary.call('POST', `/api/requests/${r.id}/cancel`, {})).status, 409);
    assert.equal((await pr.call('POST', `/api/requests/${r.id}/approve`, { assignees: [] })).status, 409);
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'request.cancel' and target = $1`, [r.id])).n, 1);
  });
  test('a new request reaches PR and admin through /api/pr/arrivals (the urgent alert), no one else', async () => {
    for (const who of [secretary, executive, staff, student, external]) assert.equal((await who.call('GET', '/api/pr/arrivals')).status, 403);
    const first = (await pr.call('GET', '/api/pr/arrivals')).body;
    assert.deepEqual(first.requests, [], 'the first answer only sets the time to ask from');
    const r = await submit({ title: 'ขอช่างภาพด่วน' });
    for (const who of [pr, admin]) {
      const next = (await who.call('GET', `/api/pr/arrivals?since=${encodeURIComponent(first.now)}`)).body;
      const hit = next.requests.find((x) => x.id === r.id);
      assert.ok(hit, 'the new request is in the alert');
      assert.equal(hit.title, 'ขอช่างภาพด่วน');
      assert.equal(hit.location, 'หอประชุมทดสอบ');
      assert.ok(hit.requester);
    }
    await secretary.call('POST', `/api/requests/${r.id}/cancel`, {});
    const gone = (await pr.call('GET', `/api/pr/arrivals?since=${encodeURIComponent(first.now)}`)).body;
    assert.ok(!gone.requests.some((x) => x.id === r.id), 'a cancelled request is not shown');
  });
  test('a request sent while no page was open: waiting on the first answer and counted for the menus, PR team only', async () => {
    const before = (await pr.call('GET', '/api/me')).body.requestsPending;
    const r = await submit({ title: 'ขอช่างภาพตอนไม่มีใครเปิดหน้า' });
    for (const who of [pr, admin]) {
      const first = (await who.call('GET', '/api/pr/arrivals')).body;
      assert.deepEqual(first.requests, []);
      const hit = first.waiting.find((x) => x.id === r.id);
      assert.ok(hit, 'the waiting request is on the first answer');
      assert.ok(hit.at, 'with the time it came in (the page remembers what it showed)');
      assert.equal(first.requestsPending, before + 1);
      assert.equal((await who.call('GET', '/api/me')).body.requestsPending, before + 1);
      const next = (await who.call('GET', `/api/pr/arrivals?since=${encodeURIComponent(first.now)}`)).body;
      assert.deepEqual(next.waiting, [], 'only the first answer lists them');
    }
    for (const who of [secretary, executive, staff, student]) assert.equal((await who.call('GET', '/api/me')).body.requestsPending, undefined);
    await secretary.call('POST', `/api/requests/${r.id}/cancel`, {});
    assert.equal((await pr.call('GET', '/api/me')).body.requestsPending, before);
    assert.ok(!(await pr.call('GET', '/api/pr/arrivals')).body.waiting.some((x) => x.id === r.id));
  });
});

describe('files and asking for more', () => {
  const PDF = Buffer.from('%PDF-1.7\nกำหนดการทดสอบ\n');
  const MB = 1024 * 1024;
  const pdf = (name = 'กำหนดการ.pdf', buf = PDF) => [name, buf, 'application/pdf'];
  const send = (files, who = secretary, over = {}) => who.call('POST', '/api/requests', form(body(over), { files }));

  test('a request may carry files; only the allowed types, sizes and count; stored under random names', async () => {
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toBuffer();
    const r = await send([pdf(), ['ผัง.png', png, 'image/png']]);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(r.body.request.files.map((f) => f.name).sort(), ['กำหนดการ.pdf', 'ผัง.png'].sort());
    assert.ok(r.body.request.files.every((f) => f.messageId === null));
    const row = await one('select file_path from service_request_files where request_id = $1 and file_name = $2', [r.body.request.id, 'กำหนดการ.pdf']);
    assert.match(row.file_path, /^requests\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/);
    assert.deepEqual(await readFile(abs(row.file_path)), PDF);

    for (const [name, buf, type] of [['virus.pdf', Buffer.from('MZ\x90\0'), 'application/pdf'], ['a.exe', Buffer.from('MZ'), 'application/octet-stream'], ['a.mp4', Buffer.from('....ftypisom'), 'video/mp4']]) {
      const res = await send([[name, buf, type]]);
      assert.equal(res.status, 400, String(name));
      assert.ok(res.body.details?.files, String(name));
    }
    assert.equal((await send([pdf('ใหญ่.pdf', Buffer.concat([PDF, Buffer.alloc(20 * MB)]))])).status, 413);
    assert.equal((await send(Array.from({ length: 6 }, (_, i) => pdf(`${i}.pdf`)))).status, 400);
    assert.equal((await send([pdf()], secretary, { title: '' })).status, 400, 'bad fields with files still refused');
  });

  test('a file downloads only for those who may see the request', async () => {
    const r = (await send([pdf()])).body.request;
    const path = `/api/requests/${r.id}/files/${r.files[0].id}`;
    for (const who of [secretary, pr, admin, executive]) {
      const d = await who.call('GET', path);
      assert.equal(d.status, 200);
      assert.deepEqual(d.body, PDF);
      assert.match(d.headers.get('content-disposition'), /^attachment/);
    }
    for (const who of [staff, student, external]) assert.equal((await who.call('GET', path)).status, 403);
    assert.equal((await anon.call('GET', path)).status, 401);
    const other = await submit();
    assert.equal((await pr.call('GET', `/api/requests/${other.id}/files/${r.files[0].id}`)).status, 404, 'a file of another request');
    assert.equal((await pr.call('GET', `/api/requests/${r.id}/files/${UUID}`)).status, 404);
  });

  test('PR asks for more → info; the requester answers with text and files → pending, PR is told, audit_log has both', async () => {
    const r = await submit();
    assert.equal((await secretary.call('POST', `/api/requests/${r.id}/ask`, { note: 'x' })).status, 403);
    assert.equal((await executive.call('POST', `/api/requests/${r.id}/ask`, { note: 'x' })).status, 403);
    assert.equal((await pr.call('POST', `/api/requests/${r.id}/ask`, { note: ' ' })).status, 400);
    assert.equal((await secretary.call('POST', `/api/requests/${r.id}/reply`, form({ body: 'ยังไม่ได้ถาม' }))).status, 409, 'nothing was asked yet');

    const asked = await pr.call('POST', `/api/requests/${r.id}/ask`, { note: 'ขอกำหนดการและจำนวนช่างภาพ' });
    assert.equal(asked.body.request.status, 'info');
    assert.equal(asked.body.request.messages[0].kind, 'ask');
    assert.equal(asked.body.request.messages[0].body, 'ขอกำหนดการและจำนวนช่างภาพ');
    assert.equal((await pr.call('POST', `/api/requests/${r.id}/ask`, { note: 'อีกรอบ' })).status, 409);
    assert.equal((await notes(secretary, r.id))[0].kind, 'request.info');
    assert.ok((await one(`select count(*)::int n from email_outbox where kind = 'request.info' and ref = $1`, [r.id])).n >= 1);
    assert.equal((await secretary.call('GET', '/api/requests?status=info')).body.items.some((x) => x.id === r.id), true);

    const since = (await pr.call('GET', '/api/pr/arrivals')).body.now;
    assert.equal((await pr.call('POST', `/api/requests/${r.id}/reply`, form({ body: 'PR ตอบเอง' }))).status, 403, 'only the requester answers');
    assert.equal((await executive.call('POST', `/api/requests/${r.id}/reply`, form({ body: 'x' }))).status, 403);
    assert.equal((await secretary.call('POST', `/api/requests/${r.id}/reply`, form({ body: '' }))).status, 400, 'text or a file');
    const replied = await secretary.call('POST', `/api/requests/${r.id}/reply`, form({ body: 'แนบกำหนดการแล้ว ช่างภาพ 2 คน' }, { files: [pdf()] }));
    assert.equal(replied.status, 200, JSON.stringify(replied.body));
    const got = replied.body.request;
    assert.equal(got.status, 'pending');
    assert.deepEqual(got.messages.map((m) => m.kind), ['ask', 'reply']);
    assert.equal(got.files[0].messageId, got.messages[1].id, 'the file belongs to the answer');
    assert.equal((await notes(pr, r.id))[0].kind, 'request.reply');
    const alert = (await pr.call('GET', `/api/pr/arrivals?since=${encodeURIComponent(since)}`)).body.requests.find((x) => x.id === r.id);
    assert.equal(alert?.again, true, 'the urgent alert says the requester answered');
    assert.equal((await secretary.call('POST', `/api/requests/${r.id}/reply`, form({ body: 'ซ้ำ' }))).status, 409);
    for (const action of ['request.ask', 'request.reply']) {
      assert.equal((await one('select count(*)::int n from audit_log where action = $1 and target = $2', [action, r.id])).n, 1, action);
    }
  });

  test('while waiting for more, PR may still approve or reject and the requester may cancel', async () => {
    for (const [who, action, b, status] of [[pr, 'approve', { assignees: [] }, 'approved'], [pr, 'reject', { note: 'ไม่ทันเวลา' }, 'rejected'], [secretary, 'cancel', {}, 'cancelled']]) {
      const r = await submit();
      await pr.call('POST', `/api/requests/${r.id}/ask`, { note: 'ขอรายละเอียด' });
      const done = await who.call('POST', `/api/requests/${r.id}/${action}`, b);
      assert.equal(done.body.request?.status, status, `${action}: ${JSON.stringify(done.body)}`);
    }
  });
});

describe('deciding', () => {
  test('approval makes one internal event with the assignees; the requester is told; a second approval is refused', async () => {
    const r = await submit();
    const assignees = [{ userId: ids.student, duty: 'ช่างภาพ' }];
    const done = await pr.call('POST', `/api/requests/${r.id}/approve`, { assignees, note: 'จัดช่างภาพให้แล้ว' });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.request.status, 'approved');
    assert.equal(done.body.request.reviewNote, 'จัดช่างภาพให้แล้ว');
    const e = (await pr.call('GET', `/api/calendar/events/${done.body.request.eventId}`)).body.event;
    assert.equal(e.title, r.title);
    assert.equal(e.type, 'media');
    assert.equal(e.visibility, 'internal');
    assert.equal(e.description, r.details);
    assert.equal(e.startAt, r.startAt);
    assert.deepEqual(e.assignees.map((a) => a.duty), ['ช่างภาพ']);
    assert.equal(e.canEdit, true);
    assert.equal((await secretary.call('GET', `/api/calendar/events/${e.id}`)).body.event.canEdit, false, 'the event belongs to the PR team');
    assert.equal((await notes(student, e.id))[0].kind, 'event.assigned');
    assert.equal((await notes(secretary, r.id))[0].kind, 'request.approved');
    assert.equal((await one(`select count(*)::int n from email_outbox where kind = 'request.approved' and ref = $1`, [r.id])).n, 1);
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'request.approve' and target = $1`, [r.id])).n, 1);
    assert.equal((await pr.call('POST', `/api/requests/${r.id}/approve`, { assignees: [] })).status, 409);
  });
  test('assignees can wait for the calendar, and a bad list leaves the request pending with no event', async () => {
    const r = await submit();
    const bad = await pr.call('POST', `/api/requests/${r.id}/approve`, { assignees: [{ userId: ids.secretary, duty: 'ช่างภาพ' }] });
    assert.equal(bad.status, 400);
    const still = (await secretary.call('GET', `/api/requests/${r.id}`)).body.request;
    assert.equal(still.status, 'pending');
    assert.equal(still.eventId, null);
    const done = await admin.call('POST', `/api/requests/${r.id}/approve`, {});
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.ok(done.body.request.eventId);
  });
  test('two approvals at once make one event', async () => {
    const r = await submit();
    const both = await Promise.all([1, 2].map(() => pr.call('POST', `/api/requests/${r.id}/approve`, {})));
    assert.deepEqual(both.map((x) => x.status).sort(), [200, 409]);
    assert.equal((await one('select count(*)::int n from audit_log where action = $1 and target = $2', ['request.approve', r.id])).n, 1);
  });
  test('rejection needs a reason, which the requester sees; no event is made', async () => {
    const r = await submit();
    assert.equal((await pr.call('POST', `/api/requests/${r.id}/reject`, {})).status, 400);
    const done = await pr.call('POST', `/api/requests/${r.id}/reject`, { note: 'วันนั้นทีมไม่ว่าง' });
    assert.equal(done.body.request.status, 'rejected');
    assert.equal(done.body.request.eventId, null);
    const seen = (await secretary.call('GET', `/api/requests/${r.id}`)).body.request;
    assert.equal(seen.reviewNote, 'วันนั้นทีมไม่ว่าง');
    assert.equal((await notes(secretary, r.id))[0].kind, 'request.rejected');
    assert.equal((await pr.call('POST', `/api/requests/${r.id}/reject`, { note: 'ซ้ำ' })).status, 409);
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'request.reject' and target = $1`, [r.id])).n, 1);
  });
});

describe('who may do what', () => {
  test('student, staff, external and the signed-out have no access to any route', async () => {
    const r = await submit();
    const calls = [['GET', '/api/requests'], ['GET', `/api/requests/${r.id}`], ['POST', '/api/requests'], ['POST', `/api/requests/${r.id}/cancel`], ['POST', `/api/requests/${r.id}/approve`], ['POST', `/api/requests/${r.id}/reject`]];
    for (const [method, path] of calls) {
      const payload = method === 'POST' ? body({ note: 'x' }) : undefined;
      for (const who of [student, staff, external]) assert.equal((await who.call(method, path, payload)).status, 403, path);
      assert.equal((await anon.call(method, path, payload)).status, 401, path);
    }
  });
  test('only PR and admin decide; PR does not submit; an executive only reads', async () => {
    const r = await submit();
    for (const who of [secretary, executive]) {
      assert.equal((await who.call('POST', `/api/requests/${r.id}/approve`, {})).status, 403);
      assert.equal((await who.call('POST', `/api/requests/${r.id}/reject`, { note: 'x' })).status, 403);
    }
    assert.equal((await pr.call('POST', '/api/requests', body())).status, 403);
    assert.equal((await executive.call('POST', '/api/requests', body())).status, 403);
    assert.equal((await executive.call('GET', `/api/requests/${r.id}`)).status, 200);
    assert.ok((await executive.call('GET', '/api/requests')).body.items.some((x) => x.id === r.id));
  });
  test('a secretary sees only their own requests; other ids answer 403', async () => {
    const mine = await submit();
    const other = await one(`insert into service_requests (requester_id, title, type, start_at, end_at, location) values ($1, 'ของคนอื่น', 'photo', $2, $3, 'ที่อื่น') returning id`,
      [ids.student, later(24), later(25)]);
    try {
      const list = (await secretary.call('GET', '/api/requests')).body.items;
      assert.ok(list.some((x) => x.id === mine.id));
      assert.ok(!list.some((x) => x.id === other.id));
      assert.equal((await secretary.call('GET', `/api/requests/${other.id}`)).status, 403);
      assert.equal((await secretary.call('POST', `/api/requests/${other.id}/cancel`, {})).status, 403);
      assert.ok((await pr.call('GET', '/api/requests')).body.items.some((x) => x.id === other.id));
    } finally {
      await query('delete from service_requests where id = $1', [other.id]);
    }
  });
  test('the list filters by status; unknown ids and filters are refused', async () => {
    const r = await submit();
    const pending = (await pr.call('GET', '/api/requests?status=pending')).body.items;
    assert.ok(pending.some((x) => x.id === r.id));
    assert.ok(pending.every((x) => x.status === 'pending'));
    assert.ok(!(await pr.call('GET', '/api/requests?status=approved')).body.items.some((x) => x.id === r.id));
    assert.equal((await pr.call('GET', '/api/requests?status=nope')).status, 400);
    assert.equal((await pr.call('GET', `/api/requests/${UUID}`)).status, 404);
    assert.equal((await pr.call('GET', '/api/requests/not-an-id')).status, 404);
    assert.equal((await pr.call('POST', `/api/requests/${UUID}/approve`, {})).status, 404);
  });
});

describe('requests.html', () => {
  test('the page opens but stays out of search results', async () => {
    const r = await anon.call('GET', '/requests.html');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('x-robots-tag') || '', /noindex/);
  });
});

describe('PDPA', () => {
  test('the export lists the requester\'s requests; erasing unlinks them and cancels what is pending', async () => {
    const r = await submit();
    const data = (await secretary.call('GET', '/api/me/data')).body;
    assert.ok(data.serviceRequests.some((x) => x.title === r.title));

    const u = await one(`insert into users (email, name, role) values ($1, 'ผู้ขอทดสอบ', 'staff') returning id`, [TEMP_EMAIL]);
    const row = await one(`insert into service_requests (requester_id, title, type, start_at, end_at, location) values ($1, 'ของผู้ขอ', 'photo', $2, $3, 'ที่ใด') returning id`, [u.id, later(24), later(25)]);
    // Waiting for the requester's answer (รอข้อมูลเพิ่ม): nobody can answer any more either
    const asked = await one(`insert into service_requests (requester_id, title, type, start_at, end_at, location, status) values ($1, 'รอข้อมูลจากผู้ขอ', 'photo', $2, $3, 'ที่ใด', 'info') returning id`, [u.id, later(24), later(25)]);
    try {
      await tx((c) => erase(c, u.id));
      const gone = await one('select requester_id, status from service_requests where id = $1', [row.id]);
      assert.equal(gone.requester_id, null);
      assert.equal(gone.status, 'cancelled');
      assert.equal((await one('select status from service_requests where id = $1', [asked.id])).status, 'cancelled');
    } finally {
      await query('delete from service_requests where id = any($1)', [[row.id, asked.id]]);
    }
  });
});

describe('staff asking for access', () => {
  const STAFF = 'user@sru.ac.th';
  const mine = async () => (await staff.call('GET', '/api/request-access')).body;
  before(async () => { await query('delete from request_access where email = $1', [STAFF]); });

  test('only plain university staff may ask; secretary, student and external get 403', async () => {
    assert.equal((await anon.call('POST', '/api/request-access', {})).status, 401);
    for (const who of [student, external, secretary, pr]) assert.equal((await who.call('POST', '/api/request-access', { reason: 'x' })).status, 403);
    assert.equal((await mine()).canAsk, true);
    assert.equal((await external.call('GET', '/api/request-access')).body.canAsk, false);
  });

  test('the menus offer the page to staff who may ask (askable), and to nobody else', async () => {
    assert.deepEqual((await staff.call('GET', '/api/me')).body.askable, ['requests']);
    for (const who of [student, external, secretary, executive, pr, admin]) assert.deepEqual((await who.call('GET', '/api/me')).body.askable, []);
    assert.equal((await anon.call('GET', '/api/me')).body.askable, undefined);
  });

  test('ask → PR is told → reject with a reason → ask again → PR approves → staff submits only their own → admin revokes', async () => {
    assert.equal((await staff.call('POST', '/api/requests', body())).status, 403);
    // audit_log keeps the rows of earlier runs for the same account: count only this run's
    const { started } = await one('select now() started');
    const waiting = async () => (await pr.call('GET', '/api/me')).body.requestsPending;
    const before = await waiting();
    const asked = await staff.call('POST', '/api/request-access', { reason: 'ขอช่างภาพงานคณะ' });
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    const id = asked.body.access.id;
    assert.equal(await waiting(), before + 1, 'the ask counts in the PR team\'s red dot and menu คำขอใช้บริการ');
    assert.equal((await staff.call('POST', '/api/request-access', {})).status, 409);
    assert.equal((await notes(pr, String(id)))[0].kind, 'access.new');
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'access.ask' and target = $1 and at >= $2`, [STAFF, started])).n, 1);
    assert.ok((await pr.call('GET', '/api/request-access/list?status=pending')).body.items.some((a) => a.id === id));
    for (const who of [staff, secretary, executive]) assert.equal((await who.call('GET', '/api/request-access/list')).status, 403);

    assert.equal((await pr.call('POST', `/api/request-access/${id}/reject`, { note: ' ' })).status, 400);
    assert.equal((await pr.call('POST', `/api/request-access/${id}/reject`, { note: 'ใช้ผ่านเลขาคณะ' })).body.access.status, 'rejected');
    assert.equal(await waiting(), before, 'decided: no longer counted');
    assert.equal((await mine()).access.reviewNote, 'ใช้ผ่านเลขาคณะ');
    assert.equal((await staff.call('POST', '/api/requests', body())).status, 403);

    // the page asks without a reason
    const again = await staff.call('POST', '/api/request-access', {});
    assert.equal(again.status, 201);
    assert.equal(again.body.access.reason, null);
    assert.equal((await executive.call('POST', `/api/request-access/${id}/approve`, {})).status, 403);
    assert.equal((await pr.call('POST', `/api/request-access/${id}/approve`, {})).body.access.status, 'approved');
    assert.equal((await pr.call('POST', `/api/request-access/${id}/approve`, {})).status, 409);
    assert.equal((await notes(staff, String(id)))[0].kind, 'access.approved');
    assert.ok((await staff.call('GET', '/api/me')).body.modules.includes('requests'));
    assert.ok(!(await staff.call('GET', '/api/me')).body.modules.includes('calendar'));
    assert.deepEqual((await staff.call('GET', '/api/me')).body.askable, []);

    const made = await staff.call('POST', '/api/requests', body());
    assert.equal(made.status, 201);
    const other = await submit();
    const list = (await staff.call('GET', '/api/requests')).body.items;
    assert.ok(list.some((r) => r.id === made.body.request.id) && !list.some((r) => r.id === other.id));
    assert.equal((await staff.call('GET', `/api/requests/${other.id}`)).status, 403);
    assert.equal((await staff.call('POST', `/api/requests/${made.body.request.id}/approve`, { assignees: [] })).status, 403);

    assert.equal((await pr.call('POST', `/api/request-access/${id}/revoke`, {})).status, 403);
    assert.equal((await admin.call('POST', `/api/request-access/${id}/revoke`, {})).status, 204);
    assert.equal((await staff.call('GET', '/api/requests')).status, 403);
    assert.equal((await mine()).canAsk, true);
    for (const action of ['access.approve', 'access.reject', 'access.revoke']) {
      assert.equal((await one('select count(*)::int n from audit_log where action = $1 and target = $2 and at >= $3', [action, STAFF, started])).n, 1, action);
    }
  });

  test('a bad id is 404', async () => {
    assert.equal((await pr.call('POST', '/api/request-access/abc/approve', {})).status, 404);
    assert.equal((await pr.call('POST', '/api/request-access/999999999/reject', { note: 'x' })).status, 404);
  });
});
