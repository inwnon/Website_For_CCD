// การแจ้งเตือน (the bell) on every page once signed in: the in-app notices of GET /api/notifications in a panel under the
// bell (beside it in the back-office side bar, full screen on phones), grouped วันนี้ / เมื่อวาน / ก่อนหน้านี้. Its footer has
// this device's switch (push.js, compact) and ตั้งค่าอีเมล, the email settings (GET/PUT /api/me/notify) that used to be in
// ข่าวของฉัน. auth.js loads this file for a signed-in user. Buttons are any [data-bell] (auth.js header, desk.js and pr.html:
// data-bell="row" in the side bar), painted here and again on BELL.paint() when a page adds one. #notify (the account
// menu, the footer of every email) opens the email settings. A page that shows some notices itself sets
// window.bellOpen = (n) => true when it did (calendar.html, requests.html); otherwise the notice opens its own page.
(function () {
  if (window.BELL) return;
  const PHONE = matchMedia('(max-width: 639px)');
  const svg = (d, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.7 7.1L4 20l.9-4.6A8 8 0 1 1 21 12z"/>',
    news: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z"/>',
    cal: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 10h18"/>',
    req: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>',
    flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    back: '<path d="m15 18-6-6 6-6"/>',
  };
  // What each kind of notice is called, its icon and colour (server/notify.mjs, feedback.mjs)
  function kindOf(k) {
    if (k === 'news.message') return { label: 'ข้อความจาก PR', icon: 'chat', fg: 'text-royal', bg: 'bg-royal-soft' };
    if (k.startsWith('news.')) return { label: 'สถานะข่าว', icon: 'news', fg: 'text-gold', bg: 'bg-gold-soft' };
    if (k === 'pr.message') return { label: 'ข้อความจากผู้ส่ง', icon: 'chat', fg: 'text-royal', bg: 'bg-royal-soft' };
    if (k.startsWith('pr.')) return { label: 'งานข่าวเข้า', icon: 'inbox', fg: 'text-brand', bg: 'bg-red-soft' };
    if (k.startsWith('event.')) return { label: 'ปฏิทินงาน', icon: 'cal', fg: 'text-purple', bg: 'bg-purple-soft' };
    if (k.startsWith('request.') || k.startsWith('access.')) return { label: 'คำขอใช้บริการ', icon: 'req', fg: 'text-sky', bg: 'bg-sky-soft' };
    if (k.startsWith('feedback.')) return { label: 'แจ้งปัญหา', icon: 'flag', fg: 'text-ink2', bg: 'bg-surface2' };
    return { label: 'การแจ้งเตือน', icon: 'bell', fg: 'text-ink2', bg: 'bg-surface2' };
  }
  // Where a notice opens (push.mjs urlOf says the same for the phone)
  function hrefOf(n) {
    const ref = encodeURIComponent(n.refId || '');
    const k = n.kind;
    if (k === 'news.message') return `messages.html?ref=${ref}`;
    if (k.startsWith('news.')) return `inbox.html?ref=${ref}`;
    if (k === 'pr.message') return `messages.html?ref=${ref}`;
    if (k.startsWith('pr.')) return `pr.html?ref=${ref}`;
    if (k.startsWith('request.')) return `requests.html?id=${ref}`;
    if (k.startsWith('access.')) return 'requests.html';
    if (k.startsWith('feedback.')) return 'pr.html?feedback=1';
    return n.refId && k !== 'event.removed' ? `calendar.html?id=${ref}` : 'calendar.html';
  }

  const dlg = document.createElement('dialog');
  dlg.className = 'bell-dlg';
  dlg.setAttribute('aria-labelledby', 'bellTitle');
  const xBtn = `<button type="button" data-bell-close class="hover-fill press t-quick grid h-11 w-11 shrink-0 place-items-center rounded-full" aria-label="ปิด">${svg(IC.x)}</button>`;
  dlg.innerHTML = `
    <div data-bell-view="list" class="flex min-h-0 flex-1 flex-col">
      <div class="flex items-center gap-1 py-2.5 pl-5 pr-2">
        <h2 id="bellTitle" class="flex-1 font-display text-[21px] font-semibold tracking-[-0.02em]">การแจ้งเตือน</h2>
        <button type="button" data-bell-all class="hover-fill press t-quick h-11 rounded-full px-3 font-display text-[14px] font-medium text-royal" hidden>อ่านทั้งหมดแล้ว</button>
        ${xBtn}
      </div>
      <div class="scroll-thin min-h-0 flex-1 overflow-y-auto border-t border-line px-2 pb-2">
        <p data-bell-msg role="status" class="px-3 pt-3 text-[14px] text-ink2 empty:hidden"></p>
        <div data-bell-list></div>
      </div>
      <div class="flex flex-wrap items-center gap-x-3 border-t border-line py-1 pl-4 pr-2">
        <div data-push="compact" class="min-w-0" hidden></div>
        <button type="button" data-bell-settings class="hover-fill press t-quick ml-auto h-11 rounded-full px-3 font-display text-[14px] font-medium text-royal">ตั้งค่าอีเมล</button>
      </div>
    </div>
    <form data-bell-view="settings" class="flex min-h-0 flex-1 flex-col" hidden>
      <div class="flex items-center gap-1 py-2.5 pl-2 pr-2">
        <button type="button" data-bell-back class="hover-fill press t-quick grid h-11 w-11 shrink-0 place-items-center rounded-full" aria-label="กลับไปที่การแจ้งเตือน">${svg(IC.back)}</button>
        <h2 id="bellSetTitle" class="flex-1 font-display text-[21px] font-semibold tracking-[-0.02em]">การแจ้งเตือนทางอีเมล</h2>
        ${xBtn}
      </div>
      <div class="scroll-thin grid min-h-0 flex-1 content-start gap-3 overflow-y-auto border-t border-line p-4">
        <p data-bell-to class="text-[14px] text-ink2"></p>
        <ul data-bell-prefs class="grid gap-2"></ul>
        <p data-bell-off class="rounded-2xl bg-gold-soft px-4 py-3 text-[13px] text-gold" hidden>ระบบยังไม่ได้เปิดการส่งอีเมล ตั้งค่าไว้ก่อนได้ จะมีผลเมื่อเปิดใช้</p>
        <p data-bell-setmsg role="status" class="text-[14px] text-ink2 empty:hidden"></p>
      </div>
      <div class="flex justify-end gap-2 border-t border-line p-3">
        <button type="button" data-bell-back class="hover-fill press t-quick h-11 rounded-2xl px-5 font-display text-[15px] font-medium">ยกเลิก</button>
        <button type="submit" class="bg-grad press t-spring h-11 rounded-2xl px-5 font-display text-[15px] font-semibold text-white shadow-glow hover:-translate-y-0.5">บันทึก</button>
      </div>
    </form>`;
  document.body.append(dlg);
  const $ = (s) => /** @type {HTMLElement} */ (dlg.querySelector(s));
  const listView = $('[data-bell-view="list"]'), setView = /** @type {HTMLFormElement} */ ($('[data-bell-view="settings"]'));
  const list = $('[data-bell-list]'), msg = $('[data-bell-msg]'), all = $('[data-bell-all]'), prefs = $('[data-bell-prefs]'), setMsg = $('[data-bell-setmsg]');

  /** @type {{ items: any[], unread: number, loaded: boolean }} */
  const state = { items: [], unread: 0, loaded: false };
  /** @type {HTMLElement | null} */
  let opener = null;

  // ---- The buttons ----
  function paint() {
    const n = state.unread;
    const count = n > 99 ? '99+' : String(n);
    /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-bell]')).forEach((b) => {
      b.hidden = false;
      b.setAttribute('aria-haspopup', 'dialog');
      b.setAttribute('aria-expanded', String(dlg.open && opener === b));
      if (b.dataset.bell === 'row') {
        b.innerHTML = `${svg(IC.bell, 19)}<span class="flex-1 text-left">การแจ้งเตือน</span>${n ? `<span class="rounded-full bg-brand px-1.5 text-[12px] font-semibold leading-5 text-white dark:text-bg">${count}<span class="sr-only"> รายการใหม่</span></span>` : ''}`;
      } else {
        b.innerHTML = `${svg(IC.bell, 21)}${n ? `<span class="bell-n" aria-hidden="true">${count}</span>` : ''}`;
        b.setAttribute('aria-label', n ? `การแจ้งเตือน ${n} รายการใหม่` : 'การแจ้งเตือน');
      }
    });
  }

  // ---- The list ----
  const BKK = 'Asia/Bangkok';
  const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: BKK }).format(d);
  const TIME = new Intl.DateTimeFormat('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: BKK });
  const DATE = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: BKK });
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  // Notice text comes from the server and goes in as text, never as HTML
  function item(n, older) {
    const k = kindOf(n.kind);
    const fresh = !n.readAt;
    const a = el('a', `hover-fill press t-quick flex items-start gap-3 rounded-2xl px-3 py-2.5 text-ink ${fresh ? 'bg-royal-soft' : ''}`);
    a.href = hrefOf(n);
    const icon = el('span', `grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full ${fresh ? 'bg-shell' : k.bg} ${k.fg}`);
    icon.innerHTML = svg(IC[k.icon], 19);
    const body = el('span', 'min-w-0 flex-1 leading-[1.6]');
    const when = new Date(n.createdAt);
    body.append(
      el('span', `block text-[12px] font-semibold ${k.fg}`, k.label),
      el('span', `block break-words text-[14px] ${fresh ? 'font-semibold' : ''}`, n.text),
      el('span', `block text-[12px] ${fresh ? 'font-semibold text-royal' : 'text-ink2'}`, `${older ? `${DATE.format(when)} · ` : ''}${TIME.format(when)} น.`),
    );
    a.append(icon, body);
    if (fresh) {
      const dot = el('span', 'mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-brand');
      dot.append(el('span', 'sr-only', 'ยังไม่อ่าน'));
      a.append(dot);
    }
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      pick(n);
    });
    const li = el('li', 'mt-1');
    li.append(a);
    return li;
  }
  function render() {
    all.hidden = !state.unread;
    if (!state.loaded) { list.replaceChildren(el('p', 'px-3 py-8 text-center text-[15px] text-ink2', 'กำลังโหลด…')); return; }
    if (!state.items.length) {
      const none = el('div', 'grid justify-items-center gap-2 px-4 py-12 text-center text-[15px] text-ink2');
      none.innerHTML = svg(IC.bell, 28);
      none.append(el('p', '', 'ยังไม่มีการแจ้งเตือน'));
      list.replaceChildren(none);
      return;
    }
    const today = dayKey(new Date()), yesterday = dayKey(new Date(Date.now() - 864e5));
    /** @type {[string, any[]][]} */
    const groups = [['วันนี้', []], ['เมื่อวาน', []], ['ก่อนหน้านี้', []]];
    for (const n of state.items) {
      const d = dayKey(new Date(n.createdAt));
      groups[d === today ? 0 : d === yesterday ? 1 : 2][1].push(n);
    }
    list.replaceChildren(...groups.filter((g) => g[1].length).flatMap(([label, ns], i) => {
      const ul = el('ul');
      ul.append(...ns.map((n) => item(n, label === 'ก่อนหน้านี้')));
      return [el('h3', `px-3 pb-0.5 ${i ? 'pt-4' : 'pt-3'} font-display text-[14px] font-semibold text-ink2`, label), ul];
    }));
  }
  async function refresh() {
    try {
      const r = await api('/notifications');
      Object.assign(state, { items: r.items, unread: r.unread, loaded: true });
      msg.textContent = '';
    } catch (err) {
      if (dlg.open) msg.textContent = err.message;
    }
    paint();
    if (dlg.open) render();
  }
  async function pick(n) {
    close();
    const read = n.readAt ? null : api(`/notifications/${n.id}/read`, { method: 'POST', body: {} }).catch(() => {});
    if (read) { n.readAt = new Date().toISOString(); state.unread = Math.max(0, state.unread - 1); paint(); }
    if (typeof window.bellOpen === 'function' && window.bellOpen(n)) return;
    await read; // before leaving the page, or the call may be cut off
    location.href = hrefOf(n);
  }
  all.addEventListener('click', async () => {
    try {
      await api('/notifications/read-all', { method: 'POST', body: {} });
      const now = new Date().toISOString();
      state.items.forEach((n) => { n.readAt = n.readAt || now; });
      state.unread = 0;
      paint();
      render();
      msg.textContent = 'อ่านทั้งหมดแล้ว';
    } catch (err) { msg.textContent = err.message; }
  });

  // ---- Email settings (moved here from ข่าวของฉัน) ----
  async function loadSettings() {
    setMsg.textContent = '';
    prefs.replaceChildren();
    try {
      const r = await api('/me/notify');
      $('[data-bell-to]').textContent = `อีเมลส่งถึง ${r.email}`;
      $('[data-bell-off]').hidden = r.smtp;
      prefs.replaceChildren(...r.prefs.map((p) => {
        const label = el('label', 'flex cursor-pointer items-center gap-4 rounded-2xl bg-surface2/70 px-4 py-3');
        const sw = el('span', 'switch');
        const input = /** @type {HTMLInputElement} */ (el('input'));
        Object.assign(input, { type: 'checkbox', name: p.key, checked: p.on });
        sw.append(input, el('span', 'track'), el('span', 'knob'));
        label.append(el('span', 'min-w-0 flex-1 text-[15px]', p.label), sw);
        const li = el('li');
        li.append(label);
        return li;
      }));
    } catch (err) { setMsg.textContent = err.message; }
  }
  setView.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries([.../** @type {NodeListOf<HTMLInputElement>} */ (prefs.querySelectorAll('input'))].map((i) => [i.name, i.checked]));
    try {
      await api('/me/notify', { method: 'PUT', body });
      show('list');
      msg.textContent = 'บันทึกการแจ้งเตือนทางอีเมลแล้ว';
    } catch (err) { setMsg.textContent = err.message; }
  });

  // ---- Opening and closing ----
  function show(view) {
    listView.hidden = view !== 'list';
    setView.hidden = view !== 'settings';
    dlg.setAttribute('aria-labelledby', view === 'list' ? 'bellTitle' : 'bellSetTitle');
    if (view === 'settings') loadSettings();
    else render();
    /** @type {HTMLElement} */ ((view === 'list' ? listView : setView).querySelector('button:not([hidden])'))?.focus();
  }
  // Under the bell in the header (right edges lined up), beside it in the side bar; phones: full screen (CSS)
  function place() {
    const s = dlg.style;
    s.left = s.top = s.maxHeight = '';
    if (PHONE.matches) return;
    const anchor = opener?.isConnected && opener.offsetParent ? opener : [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-bell]'))].find((b) => b.offsetParent);
    const w = Math.min(440, innerWidth - 24);
    let left = (innerWidth - w) / 2, top = 72;
    if (anchor) {
      const r = anchor.getBoundingClientRect();
      if (r.left + r.width / 2 > innerWidth / 2) { left = r.right - w; top = r.bottom + 10; } else { left = r.right + 12; top = r.top; }
    }
    left = Math.max(12, Math.min(left, innerWidth - w - 12));
    top = Math.max(12, Math.min(top, innerHeight - 360));
    s.left = `${left}px`;
    s.top = `${top}px`;
    s.maxHeight = `${Math.min(640, innerHeight - top - 16)}px`;
  }
  function open(btn, view) {
    opener = btn;
    msg.textContent = '';
    if (!dlg.open) dlg.showModal();
    place();
    paint();
    show(view);
    if (view === 'list') refresh();
  }
  function close() { if (dlg.open) dlg.close(); }
  dlg.addEventListener('close', () => {
    paint();
    if (location.hash === '#notify') history.replaceState(null, '', location.pathname + location.search);
  });
  // A click on the backdrop (outside the panel) closes it
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  dlg.querySelectorAll('[data-bell-close]').forEach((b) => b.addEventListener('click', close));
  dlg.querySelectorAll('[data-bell-back]').forEach((b) => b.addEventListener('click', () => show('list')));
  $('[data-bell-settings]').addEventListener('click', () => show('settings'));
  addEventListener('resize', () => { if (dlg.open) place(); });
  document.addEventListener('click', (e) => {
    const b = /** @type {HTMLElement} */ (/** @type {Element} */ (e.target).closest?.('[data-bell]'));
    if (b) { e.preventDefault(); open(b, 'list'); }
  });
  const fromHash = () => { if (location.hash === '#notify') open(null, 'settings'); };
  addEventListener('hashchange', fromHash);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });

  window.BELL = { refresh, paint };
  paint();
  refresh();
  fromHash();
  // This device's switch (push.js fills the [data-push] slot); external accounts have no phone notices
  window.ME.then((me) => {
    if (!me.user || window.baseRole?.(me.user) === 'external' || document.querySelector('script[src="push.js"]')) return;
    const s = document.createElement('script');
    s.src = 'push.js';
    document.head.append(s);
  });
})();
