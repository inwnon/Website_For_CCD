// ปฏิทินงาน (SPEC.md §2, §4, §7): who sees and changes what, the public feed, notifications and PDPA.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import sharp from 'sharp';
import { one, query, tx } from '../db.mjs';
import { eventReminders, remindersIfDue } from '../notify.mjs';
import { erase } from '../privacy.mjs';
import { restore, snapshot } from './cleanup.mjs';
import { anon, gpsPhoto, img, login } from './helpers.mjs';

const HOUR = 60 * 60 * 1000;
const later = (hours) => new Date(Date.now() + hours * HOUR).toISOString();
const bkk = (hours) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(Date.now() + hours * HOUR));
const RANGE = `from=${bkk(-24)}&to=${bkk(24 * 30)}`;
const TEMP_EMAIL = 'calendar-test@student.sru.ac.th';
const NOTE = 'โน้ตภายในทดสอบ';
const event = (over = {}) => ({ title: 'งานทดสอบปฏิทิน', type: 'media', location: 'หอประชุมทดสอบ', startAt: later(24 * 5), endAt: later(24 * 5 + 2), description: 'รายละเอียดทดสอบ', internalNote: NOTE, assignees: [], ...over });

let snap, pr, admin, student, secretary, executive, staff, external, ids;
const idOf = async (who) => (await who.call('GET', '/api/me')).body.user.id;
const notes = async (who, ref) => (await who.call('GET', '/api/notifications')).body.items.filter((n) => n.refId === ref);
const create = async (over) => {
  const r = await pr.call('POST', '/api/calendar/events', event(over));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.event;
};

before(async () => {
  snap = await snapshot();
  [pr, admin, student, secretary, executive, staff, external] = await Promise.all(['pr', 'admin', 'student', 'secretary', 'executive', 'staff', 'external'].map(login));
  ids = { pr: await idOf(pr), student: await idOf(student), staff: await idOf(staff), external: await idOf(external) };
});
after(async () => {
  await query('delete from users where email = $1', [TEMP_EMAIL]);
  await restore(snap);
});

describe('creating and changing events', () => {
  test('PR creates an event and assigns a student: in-app, email and audit_log', async () => {
    const e = await create({ assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    assert.equal(e.visibility, 'internal', 'internal unless asked');
    assert.equal(e.status, 'scheduled');
    assert.deepEqual(e.assignees.map((a) => a.duty), ['ช่างภาพ']);
    assert.equal((await notes(student, e.id))[0].kind, 'event.assigned');
    assert.equal((await one(`select count(*)::int n from email_outbox where kind = 'event.assigned' and ref = $1`, [e.id])).n, 1);
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'event.create' and target = $1`, [e.id])).n, 1);
  });
  test('admin may too; everyone else may not', async () => {
    assert.equal((await admin.call('POST', '/api/calendar/events', event())).status, 201);
    for (const who of [student, executive]) assert.equal((await who.call('POST', '/api/calendar/events', event())).status, 403);
  });
  test('bad input is refused', async () => {
    const bad = [
      { title: '' }, { type: 'party' }, { visibility: 'everyone' }, { startAt: 'พรุ่งนี้' },
      { endAt: later(1), startAt: later(2) },
      { startAt: '2569-11-05T09:00:00+07:00', endAt: '2569-11-05T10:00:00+07:00' },
      { startAt: '2027-02-31T09:00:00+07:00', endAt: '2027-03-05T10:00:00+07:00' },
      { assignees: 'all' },
      { assignees: [{ userId: 'not-an-id', duty: 'ช่างภาพ' }] },
      { assignees: [{ userId: ids.student, duty: '' }] },
      { assignees: [{ userId: ids.student, duty: 'ก' }, { userId: ids.student, duty: 'ข' }] },
      { assignees: [{ userId: '00000000-0000-4000-8000-000000000000', duty: 'ช่างภาพ' }] },
    ];
    for (const over of bad) assert.equal((await pr.call('POST', '/api/calendar/events', event(over))).status, 400, JSON.stringify(over));
  });
  test('only the PR team and students can be assigned', async () => {
    for (const userId of [ids.staff, ids.external]) {
      assert.equal((await pr.call('POST', '/api/calendar/events', event({ assignees: [{ userId, duty: 'ช่างภาพ' }] }))).status, 400);
    }
    const people = (await pr.call('GET', '/api/calendar/people')).body.items.map((p) => p.id);
    assert.ok(people.includes(ids.student) && people.includes(ids.pr));
    assert.ok(!people.includes(ids.staff) && !people.includes(ids.external));
  });
  test('editing the title tells only the people just added; those taken off are told', async () => {
    const e = await create({ assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    const same = { startAt: e.startAt, endAt: e.endAt };
    const r = await pr.call('PUT', `/api/calendar/events/${e.id}`, event({ ...same, title: 'แก้ไขแล้ว', assignees: [{ userId: ids.student, duty: 'พิธีกร' }, { userId: ids.pr, duty: 'หัวหน้างาน' }] }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.event.title, 'แก้ไขแล้ว');
    assert.equal((await notes(student, e.id)).length, 1, 'already assigned: not told again');
    assert.equal((await notes(pr, e.id)).length, 1);
    const gone = await pr.call('PUT', `/api/calendar/events/${e.id}`, event({ ...same, assignees: [{ userId: ids.pr, duty: 'หัวหน้างาน' }] }));
    assert.deepEqual(gone.body.event.assignees.map((a) => a.id), [ids.pr]);
    assert.equal((await student.call('GET', `/api/calendar/events/${e.id}`)).status, 403);
    assert.deepEqual((await notes(student, e.id)).map((n) => n.kind), ['event.removed', 'event.assigned']);
    assert.equal((await notes(pr, e.id)).length, 1, 'still on it, nothing moved: not told');
    const mail = await one(`select to_email, body from email_outbox where kind = 'event.removed' and ref = $1`, [e.id]);
    assert.equal(mail.to_email, (await one('select email from users where id = $1', [ids.student])).email);
    assert.match(mail.body, /พิธีกร/, 'names the duty they no longer have');
    assert.ok(!mail.body.includes(`?id=${e.id}`), 'no link to an event they may no longer open');
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'event.update' and target = $1`, [e.id])).n, 2);
  });
  test('moving an event or changing its place tells the people still on it, with the old details', async () => {
    const e = await create({ assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    const kinds = async (who) => (await notes(who, e.id)).map((n) => n.kind);
    const changed = async () => (await kinds(student)).filter((k) => k === 'event.changed').length;
    const put = async (body) => assert.equal((await pr.call('PUT', `/api/calendar/events/${e.id}`, body)).status, 200);
    const moved = event({ startAt: later(24 * 6), endAt: later(24 * 6 + 2), assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }, { userId: ids.pr, duty: 'หัวหน้างาน' }] });
    await put(moved);
    assert.deepEqual(await kinds(student), ['event.changed', 'event.assigned']);
    assert.deepEqual(await kinds(pr), ['event.assigned'], 'just added: one notice, not two');
    const mail = await one(`select body from email_outbox where kind = 'event.changed' and ref = $1`, [e.id]);
    assert.match(mail.body, /เดิม/);
    assert.match(mail.body, /ช่างภาพ/);
    await put({ ...moved, location: 'ห้องประชุมใหม่' });
    assert.equal(await changed(), 2, 'place');
    await put({ ...moved, location: 'ห้องประชุมใหม่', endAt: later(24 * 6 + 3) });
    assert.equal(await changed(), 3, 'end time');
    assert.equal((await kinds(pr)).filter((k) => k === 'event.changed').length, 2);
    await put({ ...moved, location: 'ห้องประชุมใหม่', endAt: (await pr.call('GET', `/api/calendar/events/${e.id}`)).body.event.endAt, description: 'แก้รายละเอียด' });
    assert.equal(await changed(), 3, 'other fields: no notice');
  });
  test('an event already over tells nobody; one still running or moved ahead does', async () => {
    const past = { startAt: later(-26), endAt: later(-24) };
    const e = await create({ ...past, assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    const mails = async () => (await one('select count(*)::int n from email_outbox where ref = $1', [e.id])).n;
    const put = async (body) => assert.equal((await pr.call('PUT', `/api/calendar/events/${e.id}`, event(body))).status, 200);
    await put({ startAt: later(-50), endAt: later(-48), location: 'ที่อื่น', assignees: [{ userId: ids.pr, duty: 'หัวหน้างาน' }] });
    assert.deepEqual(await notes(student, e.id), [], 'not assigned, removed or moved');
    assert.deepEqual(await notes(pr, e.id), []);
    assert.equal(await mails(), 0);
    await put({ startAt: later(24 * 3), endAt: later(24 * 3 + 2), assignees: [{ userId: ids.pr, duty: 'หัวหน้างาน' }] });
    assert.deepEqual((await notes(pr, e.id)).map((n) => n.kind), ['event.changed'], 'moved ahead: told');
    const now = await create({ startAt: later(-1), endAt: later(1), assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    assert.deepEqual((await notes(student, now.id)).map((n) => n.kind), ['event.assigned'], 'still running: told');
    const over = await create({ ...past, assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    assert.equal((await pr.call('POST', `/api/calendar/events/${over.id}/cancel`, {})).status, 200);
    assert.deepEqual(await notes(student, over.id), []);
  });
  test('cancelling keeps the row, tells the people assigned, and it cannot be edited', async () => {
    const e = await create({ assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    assert.equal((await secretary.call('POST', `/api/calendar/events/${e.id}/cancel`, {})).status, 403);
    const r = await pr.call('POST', `/api/calendar/events/${e.id}/cancel`, {});
    assert.equal(r.status, 200);
    assert.equal(r.body.event.status, 'cancelled');
    assert.ok((await notes(student, e.id)).some((n) => n.kind === 'event.cancelled'));
    assert.equal((await pr.call('POST', `/api/calendar/events/${e.id}/cancel`, {})).status, 409);
    assert.equal((await pr.call('PUT', `/api/calendar/events/${e.id}`, event())).status, 409);
    const inList = async (who) => (await who.call('GET', `/api/calendar/events?${RANGE}`)).body.items.some((x) => x.id === e.id);
    assert.equal(await inList(pr), true, 'the team still sees it');
    assert.equal(await inList(secretary), false);
    assert.equal(await inList(student), false);
    for (const who of [secretary, executive]) assert.equal((await who.call('GET', `/api/calendar/events/${e.id}`)).status, 403, 'nor by its id');
    assert.equal((await pr.call('GET', `/api/calendar/events/${e.id}`)).status, 200);
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'event.cancel' and target = $1`, [e.id])).n, 1);
  });
});

describe('who sees what (SPEC §2)', () => {
  test('secretaries and executives see every event, without the internal note', async () => {
    const e = await create({ assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    for (const who of [secretary, executive]) {
      const list = await who.call('GET', `/api/calendar/events?${RANGE}`);
      assert.equal(list.status, 200);
      const row = list.body.items.find((x) => x.id === e.id);
      assert.deepEqual(row.assignees.map((a) => a.duty), ['ช่างภาพ']);
      assert.ok(!JSON.stringify(list.body).includes(NOTE), 'no note in the list');
      assert.ok(!JSON.stringify((await who.call('GET', `/api/calendar/events/${e.id}`)).body).includes(NOTE), 'no note in the event');
    }
    assert.equal((await pr.call('GET', `/api/calendar/events/${e.id}`)).body.event.internalNote, NOTE);
  });
  test('a student sees only events they are on, with who else works on them', async () => {
    const mine = await create({ assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }, { userId: ids.pr, duty: 'หัวหน้างาน' }] });
    const other = await create();
    const ids2 = (await student.call('GET', `/api/calendar/events?${RANGE}`)).body.items.map((x) => x.id);
    assert.ok(ids2.includes(mine.id) && !ids2.includes(other.id));
    const r = await student.call('GET', `/api/calendar/events/${mine.id}`);
    assert.equal(r.body.event.assignees.length, 2);
    assert.equal(r.body.event.myDuty, 'ช่างภาพ');
    assert.ok(!JSON.stringify(r.body).includes(NOTE));
    assert.ok(!JSON.stringify(r.body).includes('@'), 'no email addresses');
    assert.equal((await student.call('GET', `/api/calendar/events/${other.id}`)).status, 403, 'an edited URL');
  });
  test('staff and external accounts get 403, signed out 401, on every back-office route', async () => {
    const e = await create();
    const routes = [['GET', `/api/calendar/events?${RANGE}`], ['GET', `/api/calendar/events/${e.id}`], ['GET', '/api/calendar/people'], ['POST', '/api/calendar/events'], ['PUT', `/api/calendar/events/${e.id}`], ['POST', `/api/calendar/events/${e.id}/cancel`]];
    for (const [m, path] of routes) {
      const body = m === 'GET' ? undefined : event();
      assert.equal((await staff.call(m, path, body)).status, 403, `staff ${m} ${path}`);
      assert.equal((await external.call(m, path, body)).status, 403, `external ${m} ${path}`);
      assert.equal((await anon.call(m, path, body)).status, 401, `signed out ${m} ${path}`);
    }
    assert.equal((await student.call('GET', '/api/calendar/people')).status, 403, 'the people list is for those who assign');
    assert.equal((await executive.call('GET', '/api/calendar/people')).status, 403);
  });
  test('dates are checked on the list', async () => {
    assert.equal((await pr.call('GET', '/api/calendar/events')).status, 400);
    assert.equal((await pr.call('GET', '/api/calendar/events?from=2027-02-31&to=2027-03-05')).status, 400);
    assert.equal((await pr.call('GET', '/api/calendar/events?from=2027-03-05&to=2027-03-01')).status, 400);
    assert.equal((await pr.call('GET', '/api/calendar/events?from=2020-01-01&to=2027-01-01')).status, 400, 'too long a range');
    assert.equal((await pr.call('GET', '/api/calendar/events/not-an-id')).status, 404);
  });
});

describe('secretaries', () => {
  const NOTE2 = 'โน้ตของทีม PR';
  test('they create events, assign people, and the note they send is dropped', async () => {
    const r = await secretary.call('POST', '/api/calendar/events', event({ internalNote: 'เลขาแอบใส่', assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] }));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.event.canEdit, true);
    assert.ok(!('internalNote' in r.body.event));
    assert.equal((await pr.call('GET', `/api/calendar/events/${r.body.event.id}`)).body.event.internalNote, null);
    assert.equal((await notes(student, r.body.event.id)).length, 1);
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'event.create' and target = $1`, [r.body.event.id])).n, 1);
  });
  test('they edit and cancel their own events; a note PR added survives and stays hidden', async () => {
    const { event: e } = (await secretary.call('POST', '/api/calendar/events', event())).body;
    assert.deepEqual(e.assignees, []);
    await pr.call('PUT', `/api/calendar/events/${e.id}`, event({ internalNote: NOTE2 }));
    const r = await secretary.call('PUT', `/api/calendar/events/${e.id}`, event({ title: 'เลขาแก้ไข', internalNote: '', assignees: [{ userId: ids.student, duty: 'พิธีกร' }] }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.event.title, 'เลขาแก้ไข');
    assert.equal(r.body.event.assignees[0].id, ids.student, 'the ids the form needs');
    assert.ok(!JSON.stringify(r.body).includes(NOTE2));
    assert.equal((await pr.call('GET', `/api/calendar/events/${e.id}`)).body.event.internalNote, NOTE2);
    assert.equal((await secretary.call('POST', `/api/calendar/events/${e.id}/cancel`, {})).status, 200);
  });
  test('events made by others stay out of reach, and stay marked so', async () => {
    const theirs = await create({ assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    assert.equal((await secretary.call('PUT', `/api/calendar/events/${theirs.id}`, event({ title: 'แอบแก้' }))).status, 403);
    assert.equal((await secretary.call('POST', `/api/calendar/events/${theirs.id}/cancel`, {})).status, 403);
    const seen = (await secretary.call('GET', `/api/calendar/events/${theirs.id}`)).body.event;
    assert.equal(seen.canEdit, false);
    assert.ok(!('id' in seen.assignees[0]), 'no user ids on events they cannot change');
    assert.notEqual((await pr.call('GET', `/api/calendar/events/${theirs.id}`)).body.event.title, 'แอบแก้');
    const mine = (await secretary.call('POST', '/api/calendar/events', event())).body.event;
    assert.equal((await pr.call('GET', `/api/calendar/events/${mine.id}`)).body.event.canEdit, true, 'PR may change them too');
    assert.equal((await executive.call('GET', `/api/calendar/events/${mine.id}`)).body.event.canEdit, false);
  });
  test('the people list has names, no email addresses, and is searched by name only', async () => {
    const r = await secretary.call('GET', '/api/calendar/people');
    assert.equal(r.status, 200);
    assert.ok(r.body.items.some((p) => p.id === ids.student));
    assert.ok(!JSON.stringify(r.body).includes('@'));
    assert.equal((await secretary.call('GET', '/api/calendar/people?q=student.sru.ac.th')).body.items.length, 0);
    assert.ok((await pr.call('GET', '/api/calendar/people?q=student.sru.ac.th')).body.items.length > 0);
  });
});

describe('calendar.html', () => {
  test('the page is served, not for search engines, and holds no data of its own', async () => {
    const r = await anon.call('GET', '/calendar.html');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('x-robots-tag') || '', /noindex/);
  });
  test('the menu opens the pages that are built and no others', async () => {
    const js = String((await anon.call('GET', '/auth.js')).body);
    const entries = [...js.matchAll(/\{ id: '(\w+)', href: '\w+\.html', label: '[^']+',( soon: true,)? icon:/g)];
    assert.deepEqual(entries.filter((m) => !m[2]).map((m) => m[1]), ['calendar', 'requests', 'documents', 'phonebook']);
    assert.equal(entries.length, 6);
  });
});

describe('public calendar', () => {
  test('public events only, four fields, for anyone', async () => {
    const open = await create({ visibility: 'public', title: 'กิจกรรมสาธารณะทดสอบ', assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    const closed = await create({ title: 'กิจกรรมภายในทดสอบ' });
    const dropped = await create({ visibility: 'public', title: 'กิจกรรมยกเลิกทดสอบ' });
    await pr.call('POST', `/api/calendar/events/${dropped.id}/cancel`, {});
    const r = await anon.call('GET', `/api/calendar/public?${RANGE}`);
    assert.equal(r.status, 200);
    const row = r.body.items.find((x) => x.title === open.title);
    assert.deepEqual(Object.keys(row).sort(), ['banners', 'endAt', 'location', 'startAt', 'title']);
    const all = JSON.stringify(r.body);
    for (const hidden of [closed.title, dropped.title, NOTE, 'ช่างภาพ', 'รายละเอียดทดสอบ']) assert.ok(!all.includes(hidden), hidden);
  });
  test('span: the first and last day of what the viewer sees, and nothing else', async () => {
    const day = '2099-06-01', open = '2099-07-01';
    const span = async (who) => (await who.call('GET', '/api/calendar/span')).body;
    const fields = { title: 'งานภายในปลายทางทดสอบ', startAt: `${day}T09:00:00+07:00`, endAt: '2099-06-02T00:00:00+07:00' };
    const work = await create(fields);
    assert.deepEqual(Object.keys(await span(anon)).sort(), ['first', 'last']);
    assert.equal((await span(pr)).last, day, 'an event ending at midnight ends on its own day');
    for (const who of [anon, external, student]) assert.ok(!((await span(who)).last >= day), 'internal dates stay with those who see the event');
    assert.equal((await pr.call('PUT', `/api/calendar/events/${work.id}`, event({ ...fields, assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] }))).status, 200);
    assert.equal((await span(student)).last, day, 'a student: the events they are on');
    const pub = await create({ title: 'กิจกรรมสาธารณะปลายทางทดสอบ', visibility: 'public', startAt: `${open}T09:00:00+07:00`, endAt: `${open}T12:00:00+07:00` });
    assert.equal((await span(anon)).last, open);
    for (const e of [work, pub]) await pr.call('POST', `/api/calendar/events/${e.id}/cancel`, {});
    assert.ok(!((await span(pr)).last >= day), 'cancelled events do not count');
  });
});

describe('แบนเนอร์กำหนดการ', () => {
  const picture = (name, buf, type = 'image/jpeg') => { const fd = new FormData(); fd.append('file', new Blob([buf], { type }), name); return fd; };
  const attach = (who, id, name, buf, type) => who.call('POST', `/api/calendar/events/${id}/banners`, picture(name, buf, type));

  test('PR attaches up to 2 pictures; they come back as WebP without GPS, and the change is in audit_log', async () => {
    const e = await create({ visibility: 'public', title: 'กิจกรรมแบนเนอร์ทดสอบ' });
    const one1 = await attach(pr, e.id, 'a.jpg', await gpsPhoto());
    assert.equal(one1.status, 201, JSON.stringify(one1.body));
    assert.equal(one1.body.event.banners.length, 1);
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#3c3' } }).png().toBuffer();
    assert.equal((await attach(pr, e.id, 'b.png', png, 'image/png')).status, 201);
    const third = await attach(pr, e.id, 'c.jpg', await img('#33c', 64, 64));
    assert.equal(third.status, 409);
    assert.ok(third.body.details.banner);

    const [first] = (await pr.call('GET', `/api/calendar/events/${e.id}`)).body.event.banners;
    const pic = await anon.call('GET', first.url);
    assert.equal(pic.status, 200);
    assert.equal(pic.headers.get('content-type'), 'image/webp');
    assert.equal((await sharp(pic.body).metadata()).exif, undefined);
    const row = (await anon.call('GET', `/api/calendar/public?${RANGE}`)).body.items.find((x) => x.title === e.title);
    assert.deepEqual(row.banners.map((b) => b.id).sort(), (await pr.call('GET', `/api/calendar/events/${e.id}`)).body.event.banners.map((b) => b.id).sort());
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'event.banner.add' and target = $1`, [e.id])).n, 2);

    const gone = await pr.call('DELETE', `/api/calendar/events/${e.id}/banners/${first.id}`);
    assert.equal(gone.status, 200);
    assert.equal(gone.body.event.banners.length, 1);
    assert.equal((await anon.call('GET', first.url)).status, 404);
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'event.banner.remove' and target = $1`, [e.id])).n, 1);
  });

  test('wrong, fake and oversized files are refused', async () => {
    const e = await create();
    assert.equal((await attach(pr, e.id, 'a.gif', await img('#c33', 8, 8), 'image/gif')).status, 400);
    assert.equal((await attach(pr, e.id, 'a.pdf', Buffer.from('%PDF-1.4'), 'application/pdf')).status, 400);
    assert.equal((await attach(pr, e.id, 'fake.jpg', Buffer.from('not a picture'))).status, 400);
    assert.equal((await attach(pr, e.id, 'big.jpg', Buffer.alloc(10 * 1024 * 1024 + 1))).status, 413);
    assert.equal((await pr.call('POST', `/api/calendar/events/${e.id}/banners`, new FormData())).status, 400);
    assert.equal((await pr.call('GET', `/api/calendar/events/${e.id}`)).body.event.banners.length, 0);
  });

  test('only people who may change the event change its banners; internal banners stay inside', async () => {
    const e = await create({ title: 'งานภายในแบนเนอร์ทดสอบ', assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    for (const who of [student, executive, staff, external, secretary]) assert.equal((await attach(who, e.id, 'a.jpg', await img('#c33', 64, 64))).status, 403);
    assert.equal((await attach(anon, e.id, 'a.jpg', await img('#c33', 64, 64))).status, 401);
    const { url, id } = (await attach(pr, e.id, 'a.jpg', await img('#c33', 64, 64))).body.event.banners[0];
    for (const who of [pr, admin, secretary, executive, student]) assert.equal((await who.call('GET', url)).status, 200);
    for (const who of [staff, external]) assert.equal((await who.call('GET', url)).status, 403);
    assert.equal((await anon.call('GET', url)).status, 401);
    assert.equal((await student.call('DELETE', `/api/calendar/events/${e.id}/banners/${id}`)).status, 403);
    // A banner id under another event is not found
    const other = await create();
    assert.equal((await pr.call('DELETE', `/api/calendar/events/${other.id}/banners/${id}`)).status, 404);
  });

  test('a cancelled public event takes its banner off the public site and cannot get new ones', async () => {
    const e = await create({ visibility: 'public', title: 'กิจกรรมแบนเนอร์ยกเลิกทดสอบ' });
    const { url } = (await attach(pr, e.id, 'a.jpg', await img('#c33', 64, 64))).body.event.banners[0];
    await pr.call('POST', `/api/calendar/events/${e.id}/cancel`, {});
    assert.equal((await anon.call('GET', url)).status, 401);
    assert.equal((await pr.call('GET', url)).status, 200);
    assert.equal((await attach(pr, e.id, 'b.jpg', await img('#c33', 64, 64))).status, 409);
  });
});

describe('notifications', () => {
  test('reminders also run later in the day (an event moved to tomorrow after 08:00), never before 08:00', async () => {
    const at = (h) => new Date(`${bkk(0)}T${String(h).padStart(2, '0')}:30:00+07:00`);
    const e = await create({ startAt: later(24), endAt: later(26), assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    assert.equal(await remindersIfDue(at(7)), false);
    assert.equal((await notes(student, e.id)).filter((n) => n.kind === 'event.reminder').length, 0);
    assert.equal(await remindersIfDue(at(15)), true);
    assert.equal((await notes(student, e.id)).filter((n) => n.kind === 'event.reminder').length, 1);
  });
  test('the day-before reminder goes once, and again if the event moves', async () => {
    const e = await create({ startAt: later(24), endAt: later(26), assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    await eventReminders();
    await eventReminders();
    const reminders = async () => (await notes(student, e.id)).filter((n) => n.kind === 'event.reminder').length;
    assert.equal(await reminders(), 1);
    assert.equal((await one(`select count(*)::int n from email_outbox where kind = 'event.reminder' and ref = $1`, [e.id])).n, 1);
    const body = (startAt, endAt) => event({ startAt, endAt, assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    await pr.call('PUT', `/api/calendar/events/${e.id}`, body(later(24 * 3), later(24 * 3 + 2)));
    await pr.call('PUT', `/api/calendar/events/${e.id}`, body(later(24), later(26)));
    await eventReminders();
    assert.equal(await reminders(), 2);
  });
  test('no reminder for a cancelled event or one further away', async () => {
    const off = await create({ startAt: later(24), endAt: later(26), assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    await pr.call('POST', `/api/calendar/events/${off.id}/cancel`, {});
    const far = await create({ startAt: later(24 * 4), endAt: later(24 * 4 + 2), assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    await eventReminders();
    for (const e of [off, far]) assert.ok(!(await notes(student, e.id)).some((n) => n.kind === 'event.reminder'));
  });
  test('email can be turned off; the in-app notice stays', async () => {
    assert.ok((await student.call('GET', '/api/me/notify')).body.prefs.some((p) => p.key === 'assign'));
    assert.ok(!(await staff.call('GET', '/api/me/notify')).body.prefs.some((p) => p.key === 'assign'), 'staff are never assigned');
    assert.equal((await student.call('PUT', '/api/me/notify', { assign: false })).status, 200);
    const e = await create({ assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    assert.equal((await notes(student, e.id)).length, 1);
    assert.equal((await one(`select count(*)::int n from email_outbox where kind = 'event.assigned' and ref = $1`, [e.id])).n, 0);
    await student.call('PUT', '/api/me/notify', { assign: true });
  });
  test('read marks are per person; someone else\'s notice answers 404', async () => {
    const e = await create({ assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    const [n] = await notes(student, e.id);
    assert.equal(n.readAt, null);
    assert.equal((await pr.call('POST', `/api/notifications/${n.id}/read`, {})).status, 404);
    assert.equal((await student.call('POST', '/api/notifications/abc/read', {})).status, 404);
    assert.equal((await student.call('POST', `/api/notifications/${n.id}/read`, {})).status, 200);
    assert.ok((await notes(student, e.id))[0].readAt);
    await create({ assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    assert.ok((await student.call('GET', '/api/notifications')).body.unread > 0);
    assert.equal((await student.call('POST', '/api/notifications/read-all', {})).status, 200);
    assert.equal((await student.call('GET', '/api/notifications')).body.unread, 0);
  });
  test('external accounts read their own notices (news only, notify.test.mjs); signed out 401', async () => {
    assert.equal((await external.call('GET', '/api/notifications')).status, 200);
    assert.equal((await staff.call('GET', '/api/notifications')).status, 200);
    assert.equal((await anon.call('GET', '/api/notifications')).status, 401);
  });
});

describe('PDPA', () => {
  test('my data includes assignments and notifications; erasing removes them', async () => {
    const e = await create({ assignees: [{ userId: ids.student, duty: 'หน้าที่ทดสอบ PDPA' }] });
    const data = (await student.call('GET', '/api/me/data')).body;
    assert.ok(data.calendarAssignments.some((a) => a.duty === 'หน้าที่ทดสอบ PDPA'));
    assert.ok(data.notifications.some((n) => n.ref_id === e.id));

    const { id } = await one(`insert into users (email, name, role) values ($1, 'ทดสอบลบ', 'student') returning id`, [TEMP_EMAIL]);
    const gone = await create({ assignees: [{ userId: id, duty: 'ช่างภาพ' }] });
    await tx((c) => erase(c, id));
    assert.equal((await one('select count(*)::int n from event_assignments where user_id = $1', [id])).n, 0);
    assert.equal((await one('select count(*)::int n from notifications where user_id = $1', [id])).n, 0);
    assert.equal((await pr.call('GET', `/api/calendar/events/${gone.id}`)).status, 200, 'the event stays');
  });
});

describe('เวลาชน', () => {
  // Far from the other tests' events, so only this block's events can overlap
  const base = Date.now() + 24 * 300 * HOUR;
  const at = (hours) => new Date(base + hours * HOUR).toISOString();
  const clashes = (who, q) => who.call('GET', `/api/calendar/clashes?${new URLSearchParams(q)}`);
  const slot = (from, to, over = {}) => ({ startAt: at(from), endAt: at(to), people: ids.student, ...over });

  test('lists the events each person is already on at that time, not cancelled ones or the one being edited', async () => {
    const busy = await create({ title: 'งานชนทดสอบ', startAt: at(1), endAt: at(3), assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    const off = await create({ startAt: at(1), endAt: at(3), assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });
    assert.equal((await pr.call('POST', `/api/calendar/events/${off.id}/cancel`, {})).status, 200);
    await create({ startAt: at(3), endAt: at(4), assignees: [{ userId: ids.student, duty: 'ช่างภาพ' }] });

    const r = await clashes(pr, slot(2, 3, { people: `${ids.student},${ids.pr}` }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.items.map((x) => [x.userId, x.title]), [[ids.student, 'งานชนทดสอบ']], 'touching ends do not clash');
    assert.deepEqual(Object.keys(r.body.items[0]).sort(), ['endAt', 'startAt', 'title', 'userId']);
    assert.equal((await clashes(pr, slot(2, 3, { except: busy.id }))).body.items.length, 0);
    assert.equal((await clashes(secretary, slot(2, 3))).body.items.length, 1);
  });
  test('only people who create events may ask', async () => {
    for (const who of [student, executive, staff, external]) assert.equal((await clashes(who, slot(2, 3))).status, 403);
    assert.equal((await clashes(anon, slot(2, 3))).status, 401);
  });
  test('bad input is refused', async () => {
    const many = Array.from({ length: 41 }, () => ids.student).join(',');
    for (const q of [{ startAt: 'พรุ่งนี้' }, { endAt: at(1) }, { people: '' }, { people: 'not-an-id' }, { people: many }, { except: 'x' }]) {
      assert.equal((await clashes(pr, slot(2, 3, q))).status, 400, JSON.stringify(q));
    }
  });
});

describe('date ranges', () => {
  test('an event that ends at midnight belongs to its own day, not the next', async () => {
    const day = bkk(24 * 6), next = bkk(24 * 7), after = bkk(24 * 8);
    const e = await create({ title: 'งานจบเที่ยงคืนทดสอบ', visibility: 'public', startAt: `${day}T22:00:00+07:00`, endAt: `${next}T00:00:00+07:00` });
    const has = async (who, path) => (await who.call('GET', path)).body.items.some((x) => x.id === e.id || x.title === e.title);
    assert.equal(await has(pr, `/api/calendar/events?from=${day}&to=${day}`), true);
    assert.equal(await has(pr, `/api/calendar/events?from=${next}&to=${after}`), false);
    assert.equal(await has(anon, `/api/calendar/public?from=${next}&to=${after}`), false);
  });
});
