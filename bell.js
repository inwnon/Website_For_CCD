// การแจ้งเตือน (the bell): the in-app notices of GET /api/notifications, on calendar.html and requests.html.
// The page has <button type="button" data-bell class="…its size and place…"></button> and calls BELL.start({ open }) once the
// user is in. open(n) shows a notice on this page and returns true; otherwise the notice opens its own page (hrefOf).
// Needs auth.js (window.api) and desk.js (DESK). Load it before push.js: its dialog holds the [data-push] switch.
(function () {
  const btn = /** @type {HTMLButtonElement} */ (document.querySelector('[data-bell]'));
  if (!btn) return;
  btn.innerHTML = `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>
    <span class="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-brand" aria-hidden="true" hidden></span>`;
  btn.setAttribute('aria-label', 'การแจ้งเตือน');
  const dot = btn.querySelector('span');
  const dlg = document.createElement('dialog');
  dlg.className = 'desk-dlg max-h-[calc(100dvh-24px)] w-[min(480px,calc(100vw-24px))] rounded-card border border-line bg-shell p-0 text-ink shadow-float';
  dlg.setAttribute('aria-labelledby', 'noteTitle');
  dlg.innerHTML = `
    <div class="grid gap-3 p-5 sm:p-6">
      <h2 id="noteTitle" class="font-display text-[21px] font-semibold">การแจ้งเตือน</h2>
      <ul class="grid gap-2"></ul>
      <div data-push></div>
      <div class="flex flex-wrap justify-end gap-2">
        <button type="button" data-all class="press t-quick h-11 rounded-2xl px-4 font-display text-[15px] font-medium hover:-translate-y-0.5">อ่านทั้งหมดแล้ว</button>
        <button type="button" data-close class="press t-quick h-11 rounded-2xl px-5 font-display text-[15px] font-medium hover:-translate-y-0.5">ปิด</button>
      </div>
    </div>`;
  document.body.append(dlg);
  const list = dlg.querySelector('ul');
  const all = /** @type {HTMLButtonElement} */ (dlg.querySelector('[data-all]'));
  let shows = (n) => false;

  // Where a notice opens when this page does not show it
  function hrefOf(n) {
    const ref = encodeURIComponent(n.refId || '');
    if (n.kind.startsWith('request.')) return `requests.html?id=${ref}`;
    if (n.kind.startsWith('access.')) return 'requests.html';
    if (n.kind === 'feedback.new') return 'pr.html?feedback=1';
    return n.refId && n.kind !== 'event.removed' ? `calendar.html?id=${ref}` : 'calendar.html';
  }
  function paint(unread) {
    dot.hidden = !unread;
    btn.setAttribute('aria-label', unread ? `การแจ้งเตือน ${unread} รายการใหม่` : 'การแจ้งเตือน');
  }
  // Notice text from the server goes in as text, never as HTML
  function item(n) {
    const text = document.createElement('span');
    text.className = `text-[14px] ${n.readAt ? '' : 'font-semibold'}`;
    text.textContent = n.readAt ? n.text : `ใหม่: ${n.text}`;
    const when = document.createElement('span');
    when.className = 'text-[13px] text-ink2';
    when.textContent = DESK.dayTime(n.createdAt);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'hover-fill press t-quick grid w-full gap-0.5 rounded-xl px-3 py-2 text-left';
    b.append(text, when);
    b.addEventListener('click', () => pick(n));
    const li = document.createElement('li');
    li.append(b);
    return li;
  }
  async function load(show) {
    try {
      const { items, unread } = await api('/notifications');
      paint(unread);
      if (!show) return;
      all.hidden = !unread;
      const none = document.createElement('li');
      none.className = 'text-[15px] text-ink2';
      none.textContent = 'ยังไม่มีการแจ้งเตือน';
      list.replaceChildren(...(items.length ? items.map(item) : [none]));
      if (!dlg.open) dlg.showModal();
    } catch (err) { DESK.toast(err.message, true); }
  }
  async function pick(n) {
    dlg.close();
    if (!n.readAt) { try { await api(`/notifications/${n.id}/read`, { method: 'POST', body: {} }); } catch (e) {} }
    if (shows(n)) load(false);
    else location.href = hrefOf(n);
  }
  btn.addEventListener('click', () => load(true));
  dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
  all.addEventListener('click', async () => {
    try { await api('/notifications/read-all', { method: 'POST', body: {} }); dlg.close(); paint(0); } catch (err) { DESK.toast(err.message, true); }
  });

  function start(opts = {}) {
    if (opts.open) shows = opts.open;
    load(false);
  }
  window.BELL = { start };
})();
