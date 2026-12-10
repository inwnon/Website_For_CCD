// ยกเลิกการเผยแพร่: the story leaves the site, the work goes back to รอตรวจ; เผยแพร่อีกครั้ง updates the same story (same
// link, reads kept). ข่าวที่เกี่ยวข้อง: PR's picks on the story, in order, only live ones the reader may open.
// Banners keep คำโปรย.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { query } from '../db.mjs';
import { restore, snapshot } from './cleanup.mjs';
import { ID_STAFF, anon, form, img, login } from './helpers.mjs';

let snap, staff, pr, ref, newsId;
const NEWS = { type: 'news', credit: 'งานประชาสัมพันธ์ทดสอบ', title: 'ข่าวทดสอบยกเลิกการเผยแพร่', lead: 'คำโปรยเดิม', eventDate: '2026-10-10', unit: 'กองกลาง', categories: ['ข่าวการศึกษา'],
  contentMode: 'own', body: 'ก'.repeat(160), audience: ['public'], consent: true };
const publish = (r, extra = {}) => pr.call('POST', `/api/pr/submissions/${r}/publish`, { title: NEWS.title, body: 'ข'.repeat(80), categories: NEWS.categories, audience: ['public'], ...extra });

before(async () => {
  snap = await snapshot();
  [staff, pr] = await Promise.all([login('staff'), login('pr')]);
  await staff.call('PUT', '/api/me/profile', { ...ID_STAFF, unit: 'สำนักงานอธิการบดี', subUnit: 'กองกลาง', position: 'นักประชาสัมพันธ์', consent: true });
  const photos = [['a.jpg', await img('#468', 800, 600), 'image/jpeg'], ['b.jpg', await img('#864', 800, 600), 'image/jpeg']];
  const s = await staff.call('POST', '/api/submissions', form(NEWS, { photo: photos }));
  assert.equal(s.status, 201, JSON.stringify(s.body));
  ref = s.body.submission.ref;
  const p = await publish(ref);
  assert.equal(p.status, 201, JSON.stringify(p.body));
  newsId = p.body.news.id;
});
after(async () => { await restore(snap); });

describe('ยกเลิกการเผยแพร่', () => {
  test('off the site, back to รอตรวจ, no email; only published work', async () => {
    await query("update news set views = 7 where id = $1", [newsId]);
    const before = (await query("select count(*)::int n from email_outbox where ref = $1 and kind = 'submission.status'", [ref])).rows[0].n;
    const r = await pr.call('POST', `/api/pr/submissions/${ref}/unpublish`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.submission.status, 'review');
    assert.equal((await anon.call('GET', `/api/news/${newsId}`)).status, 410);
    assert.equal((await query("select count(*)::int n from email_outbox where ref = $1 and kind = 'submission.status'", [ref])).rows[0].n, before);
    assert.equal((await pr.call('POST', `/api/pr/submissions/${ref}/unpublish`)).status, 409, 'not twice');
    const sender = (await staff.call('GET', `/api/submissions/${ref}`)).body.submission;
    assert.equal(sender.status, 'review');
    assert.ok(sender.history.some((h) => h.status === 'unpublished'));
    assert.equal((await staff.call('POST', `/api/pr/submissions/${ref}/unpublish`)).status, 403, 'PR only');
  });
  test('เผยแพร่อีกครั้ง: the same story, new text, reads kept, old pictures it no longer uses removed', async () => {
    const files = (await pr.call('GET', `/api/submissions/${ref}`)).body.submission.files;
    const old = (await query('select cover_path, gallery from news where id = $1', [newsId])).rows[0];
    const p = await publish(ref, { title: 'หัวข้อใหม่หลังแก้ไข', cover: files[1].id, gallery: [] });
    assert.equal(p.status, 201, JSON.stringify(p.body));
    assert.equal(p.body.news.id, newsId, 'same story');
    assert.equal((await query('select count(*)::int n from news where submission_id = (select id from submissions where ref = $1)', [ref])).rows[0].n, 1);
    const story = (await anon.call('GET', `/api/news/${newsId}`)).body.story;
    assert.equal(story.title, 'หัวข้อใหม่หลังแก้ไข');
    assert.equal(story.views, 7);
    assert.equal(story.gallery.length, 0);
    const { existsSync } = await import('node:fs');
    const { abs } = await import('../files.mjs');
    assert.ok(!existsSync(abs(`media/${old.cover_path}`)), 'the old cover file is gone');
    assert.ok(existsSync(abs(`media/${newsId}/${files[1].id}.webp`)));
  });
  test('restoring an unpublished story on pr-news publishes its work again', async () => {
    await pr.call('POST', `/api/pr/submissions/${ref}/unpublish`);
    assert.equal((await pr.call('POST', `/api/pr/news/${newsId}/restore`)).status, 200);
    assert.equal((await pr.call('GET', `/api/submissions/${ref}`)).body.submission.status, 'published');
    const row = (await pr.call('GET', `/api/pr/news?q=${encodeURIComponent('หัวข้อใหม่หลังแก้ไข')}`)).body.items.find((n) => n.id === newsId);
    assert.equal(row.submissionStatus, 'published');
    assert.equal(row.url, (await pr.call('GET', `/api/pr/news/${newsId}`)).body.story.url, 'the short link');
  });
  test('restoring does not bring back work PR deleted or sent back to the sender; it drops PR\'s unsaved edit', async () => {
    await pr.call('POST', `/api/pr/submissions/${ref}/unpublish`);
    for (const [status, message] of [['rejected'], ['review'], ['revise', 'แก้ภาพปก']]) {
      assert.equal((await pr.call('POST', `/api/pr/submissions/${ref}/status`, { status, message })).status, 200, status);
      if (status !== 'review') {
        assert.equal((await pr.call('POST', `/api/pr/news/${newsId}/restore`)).status, 409, status);
        assert.equal((await pr.call('GET', `/api/submissions/${ref}`)).body.submission.status, status);
      }
    }
    await pr.call('POST', `/api/pr/submissions/${ref}/status`, { status: 'review' });
    assert.equal((await pr.call('PUT', `/api/pr/submissions/${ref}/edit`, { title: 'ฉบับที่ PR แก้ค้างไว้' })).status, 200);
    assert.equal((await pr.call('POST', `/api/pr/news/${newsId}/restore`)).status, 200);
    const d = (await pr.call('GET', `/api/pr/submissions/${ref}`)).body;
    assert.equal(d.submission.status, 'published');
    assert.equal(d.prEdit, null);
  });
});

describe('ตั้งเวลาเผยแพร่', () => {
  test('the sender is told when it goes up, not sent to a link that is not live yet; the desk marks it', async () => {
    const photo = [['c.jpg', await img('#486', 800, 600), 'image/jpeg']];
    const s = await staff.call('POST', '/api/submissions', form({ ...NEWS, title: 'ข่าวทดสอบตั้งเวลาเผยแพร่' }, { photo }));
    assert.equal(s.status, 201, JSON.stringify(s.body));
    const r = s.body.submission.ref;
    const at = new Date(Date.now() + 3 * 864e5);
    assert.equal((await publish(r, { title: 'ข่าวทดสอบตั้งเวลาเผยแพร่', publishAt: at.toISOString() })).status, 201);
    const mail = (await query("select subject, body from email_outbox where ref = $1 and kind = 'submission.status' order by id desc limit 1", [r])).rows[0];
    assert.match(mail.subject, /ตั้งเวลาเผยแพร่/);
    assert.match(mail.body, new RegExp(`inbox\\.html\\?ref=${r}`));
    assert.doesNotMatch(mail.body, /\/news-\d+/);
    const item = (await pr.call('GET', `/api/pr/submissions?status=published&q=${r}`)).body.items.find((x) => x.ref === r);
    assert.equal(new Date(item.scheduledAt).getTime(), at.getTime());
    const live = (await pr.call('GET', `/api/pr/submissions?status=published&q=${ref}`)).body.items.find((x) => x.ref === ref);
    assert.equal(live.scheduledAt, null, 'a live story is not marked');
  });
  test('a time already past is refused; the work stays unpublished', async () => {
    const photo = [['d.jpg', await img('#648', 800, 600), 'image/jpeg']];
    const s = await staff.call('POST', '/api/submissions', form({ ...NEWS, title: 'ข่าวทดสอบเวลาที่ผ่านไปแล้ว' }, { photo }));
    const r = s.body.submission.ref;
    const p = await publish(r, { title: 'ข่าวทดสอบเวลาที่ผ่านไปแล้ว', publishAt: new Date(Date.now() - 36e5).toISOString() });
    assert.equal(p.status, 400, JSON.stringify(p.body));
    assert.ok(p.body.details?.publishAt);
    assert.equal((await pr.call('GET', `/api/submissions/${r}`)).body.submission.status, 'review');
  });
});

describe('ข่าวที่เกี่ยวข้อง', () => {
  test('PR sets them; the story shows them in order and leaves them out of ข่าวใกล้เคียง', async () => {
    const others = (await query("select id from news where withdrawn_at is null and published_at <= now() and 'public' = any(audience) and id <> $1 order by published_at desc limit 2", [newsId])).rows.map((r) => r.id);
    assert.equal(others.length, 2);
    assert.equal((await staff.call('PUT', `/api/pr/news/${newsId}/related`, { ids: others })).status, 403);
    assert.equal((await pr.call('PUT', `/api/pr/news/${newsId}/related`, { ids: [newsId] })).status, 400, 'not itself');
    assert.equal((await pr.call('PUT', `/api/pr/news/${newsId}/related`, { ids: Array(7).fill(0).map((_, i) => `00000000-0000-4000-8000-00000000000${i}`) })).status, 400, 'at most 6');
    const r = await pr.call('PUT', `/api/pr/news/${newsId}/related`, { ids: [others[1], others[0]] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const got = (await anon.call('GET', `/api/news/${newsId}`)).body;
    assert.deepEqual(got.linked.map((n) => n.id), [others[1], others[0]]);
    assert.ok(!got.related.some((n) => others.includes(n.id)), 'not again under ข่าวใกล้เคียง');
    const row = (await pr.call('GET', `/api/pr/news?q=${encodeURIComponent('หัวข้อใหม่หลังแก้ไข')}`)).body.items.find((n) => n.id === newsId);
    assert.deepEqual(row.related.map((x) => x.id), [others[1], others[0]]);
    // The page has them before the browser runs anything
    const html = String((await anon.call('GET', `/news.html?id=${newsId}`)).body);
    assert.match(html, /"linked":\[\{/);
    assert.equal((await pr.call('PUT', `/api/pr/news/${newsId}/related`, { ids: [] })).status, 200);
    assert.deepEqual((await anon.call('GET', `/api/news/${newsId}`)).body.linked, []);
  });
});

describe('banner คำโปรย', () => {
  test('kept on banners and in drafts', async () => {
    const art = [['art.jpg', await img('#fa0', 800, 600), 'image/jpeg']];
    const s = await staff.call('POST', '/api/submissions', form({ type: 'banner', categories: ['ข่าวการศึกษา'], designer: 'ทีมกราฟิกทดสอบ', title: 'แบนเนอร์มีคำโปรย', lead: 'คำโปรยแบนเนอร์', desc: 'ข้อความ', unit: 'กองกลาง', audience: ['public'], consent: true }, { art }));
    assert.equal(s.status, 201, JSON.stringify(s.body));
    assert.equal((await pr.call('GET', `/api/submissions/${s.body.submission.ref}`)).body.submission.fields.lead, 'คำโปรยแบนเนอร์');
    const d = await staff.call('POST', '/api/drafts', form({ type: 'banner', title: 'ร่าง', lead: 'โปรยในร่าง' }));
    assert.equal((await staff.call('GET', `/api/drafts/${d.body.draft.id}`)).body.draft.data.lead, 'โปรยในร่าง');
  });
});

describe('what readers and the sender are told', () => {
  const fresh = async (title) => {
    const photo = [['d.jpg', await img('#648', 800, 600), 'image/jpeg']];
    const s = await staff.call('POST', '/api/submissions', form({ ...NEWS, title }, { photo }));
    assert.equal(s.status, 201, JSON.stringify(s.body));
    return s.body.submission.ref;
  };
  const reason = async (id) => (await query('select withdrawn_reason from news where id = $1', [id])).rows[0].withdrawn_reason;

  test('ยกเลิกการเผยแพร่ keeps the reason of an earlier ถอนข่าว; deleting the work drops "back soon"', async () => {
    const r = await fresh('ข่าวทดสอบเหตุผลการถอน');
    const id = (await publish(r, { title: 'ข่าวทดสอบเหตุผลการถอน' })).body.news.id;
    assert.equal((await pr.call('POST', `/api/pr/news/${id}/withdraw`, { reason: 'ข้อมูลในข่าวคลาดเคลื่อน' })).status, 200);
    assert.equal((await pr.call('POST', `/api/pr/submissions/${r}/unpublish`)).status, 200);
    assert.equal(await reason(id), 'ข้อมูลในข่าวคลาดเคลื่อน');
    assert.equal((await publish(r, { title: 'ข่าวทดสอบเหตุผลการถอน' })).status, 201);
    assert.equal((await pr.call('POST', `/api/pr/submissions/${r}/unpublish`)).status, 200);
    assert.match(await reason(id), /เผยแพร่อีกครั้ง/);
    assert.equal((await pr.call('POST', `/api/pr/submissions/${r}/status`, { status: 'rejected' })).status, 200);
    assert.doesNotMatch(await reason(id), /เผยแพร่อีกครั้ง/);
    assert.equal((await anon.call('GET', `/api/news/${id}`)).status, 410);
  });

  test('ตั้งเวลาเผยแพร่: the sender sees when, not a link that does not open yet', async () => {
    const r = await fresh('ข่าวทดสอบตั้งเวลาในหน้าข่าวของฉัน');
    const at = new Date(Date.now() + 2 * 864e5);
    assert.equal((await publish(r, { title: 'ข่าวทดสอบตั้งเวลาในหน้าข่าวของฉัน', publishAt: at.toISOString() })).status, 201);
    const one = (await staff.call('GET', `/api/submissions/${r}`)).body.submission;
    assert.equal(new Date(one.scheduledAt).getTime(), at.getTime());
    const listed = (await staff.call('GET', '/api/submissions')).body.submissions;
    assert.equal(new Date(listed.find((x) => x.ref === r).scheduledAt).getTime(), at.getTime());
    assert.equal(listed.find((x) => x.ref === ref).scheduledAt, undefined, 'a live story is not marked');
  });

  test('ถอนข่าว: the sender sees it taken off with the reason; คืนข่าว brings it back', async () => {
    const r = await fresh('ข่าวทดสอบถอนในหน้าข่าวของฉัน');
    const id = (await publish(r, { title: 'ข่าวทดสอบถอนในหน้าข่าวของฉัน' })).body.news.id;
    assert.equal((await staff.call('GET', `/api/submissions/${r}`)).body.submission.withdrawn, undefined);
    assert.equal((await pr.call('POST', `/api/pr/news/${id}/withdraw`, { reason: 'ข้อมูลในข่าวคลาดเคลื่อน' })).status, 200);
    const listed = (await staff.call('GET', '/api/submissions')).body.submissions.find((x) => x.ref === r);
    assert.equal(listed.status, 'published');
    assert.equal(listed.withdrawn.reason, 'ข้อมูลในข่าวคลาดเคลื่อน');
    assert.ok(listed.withdrawn.at);
    assert.equal((await pr.call('POST', `/api/pr/news/${id}/restore`)).status, 200);
    assert.equal((await staff.call('GET', `/api/submissions/${r}`)).body.submission.withdrawn, undefined);
  });

  test('ยกเลิกการเผยแพร่ keeps ข่าวเด่น for เผยแพร่อีกครั้ง, off the site meanwhile; ถอนข่าว clears it', async () => {
    const r = await fresh('ข่าวทดสอบข่าวเด่นหลังยกเลิก');
    const id = (await publish(r, { title: 'ข่าวทดสอบข่าวเด่นหลังยกเลิก', featured: true })).body.news.id;
    assert.equal((await pr.call('POST', `/api/pr/submissions/${r}/unpublish`)).status, 200);
    assert.equal((await pr.call('GET', `/api/pr/submissions/${r}`)).body.news.featured, true, 'the publish dialog starts with it on');
    assert.ok(!(await anon.call('GET', '/api/news?featured=1&limit=48')).body.items.some((n) => n.id === id), 'not on the home page');
    assert.equal((await publish(r, { title: 'ข่าวทดสอบข่าวเด่นหลังยกเลิก', featured: true })).status, 201);
    assert.equal((await pr.call('POST', `/api/pr/news/${id}/withdraw`, { reason: 'ทดสอบถอนข่าวเด่น' })).status, 200);
    assert.equal((await query('select featured from news where id = $1', [id])).rows[0].featured, false);
  });
});

describe('เผยแพร่อีกครั้ง after the sender resends', () => {
  test('the story takes the new unit, credit and place', async () => {
    await pr.call('POST', `/api/pr/submissions/${ref}/unpublish`);
    assert.equal((await pr.call('POST', `/api/pr/submissions/${ref}/status`, { status: 'revise', message: 'แก้เครดิตภาพ' })).status, 200);
    const again = await staff.call('PUT', `/api/submissions/${ref}`, form({ ...NEWS, unit: 'กองพัฒนานักศึกษา', credit: 'ช่างภาพคนใหม่', creditKind: 'source', place: 'หอประชุมใหญ่' }));
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal((await publish(ref)).status, 201);
    const row = (await query('select unit, credit, credit_kind, place from news where id = $1', [newsId])).rows[0];
    assert.deepEqual(row, { unit: 'กองพัฒนานักศึกษา', credit: 'ช่างภาพคนใหม่', credit_kind: 'source', place: 'หอประชุมใหญ่' });
  });
});

describe('two PR publishing the same work at once', () => {
  const published = async (r) => (await query(`select count(*)::int n from submission_events where status = 'published' and submission_id = (select id from submissions where ref = $1)`, [r])).rows[0].n;
  test('first time: one story, the other gets 409', async () => {
    const photo = [['e.jpg', await img('#846', 800, 600), 'image/jpeg']];
    const r = (await staff.call('POST', '/api/submissions', form({ ...NEWS, title: 'ข่าวทดสอบเผยแพร่พร้อมกัน' }, { photo }))).body.submission.ref;
    const codes = (await Promise.all([publish(r), publish(r)])).map((x) => x.status).sort();
    assert.deepEqual(codes, [201, 409]);
    assert.equal((await query('select count(*)::int n from news where submission_id = (select id from submissions where ref = $1)', [r])).rows[0].n, 1);
    assert.equal(await published(r), 1);
  });
  test('again after ยกเลิกการเผยแพร่: published once, one message to the sender', async () => {
    await pr.call('POST', `/api/pr/submissions/${ref}/unpublish`);
    const [events, mails] = [await published(ref), (await query('select count(*)::int n from messages where submission_id = (select id from submissions where ref = $1)', [ref])).rows[0].n];
    const codes = (await Promise.all([publish(ref), publish(ref)])).map((x) => x.status).sort();
    assert.deepEqual(codes, [201, 409]);
    assert.equal(await published(ref), events + 1);
    assert.equal((await query('select count(*)::int n from messages where submission_id = (select id from submissions where ref = $1)', [ref])).rows[0].n, mails + 1);
  });
});
