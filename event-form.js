// The form to create, edit and cancel a calendar event, shared by calendar.html and index.html.
// Needs auth.js (window.api). Dates need thai-date.js. The dialogs are added to the page on first use.
// EventForm.open({ event, day, showNote, notify, onSaved }): event is null for a new one; day (YYYY-MM-DD) is where a new one starts
//   (today: at the next full hour);
//   showNote offers the internal note (PR and admin); notify(text) reports success; onSaved(event) runs after saving.
//   Banners picked in the form are uploaded (and removed ones deleted) right after the event is saved.
// EventForm.cancel({ event, notify, onDone }): asks first, then cancels.
// EventForm.picker({ list, search, found, onError, when }): the people picker alone, for requests.html (selectors of the chosen <ul>,
//   the combobox <input> and its listbox <ul class="ef-cbx" hidden>, the two inside a relative wrapper); when() gives { startAt, endAt, except } so people already on another event then are flagged (a warning only).
// Rights are the server's: this only offers what it was told to.
(function () {
  const TZ = 'Asia/Bangkok';
  const TYPES = { meeting: 'ประชุม', activity: 'กิจกรรม', media: 'ถ่ายภาพ/วิดีโอ', other: 'อื่น ๆ' };
  const ROLES = { pr: 'ทีม PR', admin: 'ผู้ดูแลระบบ' };
  const MAX_BANNERS = 2;
  const MAX_BANNER_BYTES = 10 * 1024 * 1024;
  const BANNER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const CSS = `
    .ef-dlg::backdrop { background: rgb(10 11 32 / .55); }
    .ef-field { border: 1px solid rgb(var(--line-strong)); background: rgb(var(--surface-2)); color: rgb(var(--ink)); }
    .ef-field::placeholder { color: rgb(var(--ink-2) / .8); }
    .ef-field:hover { border-color: rgb(var(--purple) / .45); }
    .ef-field:focus { border-color: rgb(var(--purple)); outline: none; }
    .ef-field:focus-visible { outline: 3px solid rgb(var(--focus) / .35); outline-offset: 0; }
    .ef-field[aria-invalid="true"] { border-color: rgb(var(--red)); }
    .ef-sel { appearance: none; -webkit-appearance: none; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20' viewBox='0 0 24 24' fill='none' stroke='%235C6694' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 16px center; }
    #evDlg [hidden] { display: none !important; }
    .ef-full { width: min(680px, calc(100vw - 24px)); max-width: none; max-height: calc(100dvh - 48px); overflow: hidden; }
    .ef-full[open] { display: flex; animation: ef-in .4s var(--spring); }
    .ef-full > form { max-height: calc(100dvh - 48px); }
    @media (max-width: 639px) {
      .ef-full { width: 100vw; height: 100dvh; max-height: 100dvh; border: 0; border-radius: 0; }
      .ef-full > form { height: 100%; max-height: 100dvh; }
    }
    @keyframes ef-in { from { opacity: 0; transform: translateY(14px) scale(.98); } }
    .ef-chip { position: relative; }
    .ef-chip input { position: absolute; width: 1px; height: 1px; opacity: 0; }
    .ef-chip span { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 14px; border: 1px solid rgb(var(--line-strong)); border-radius: 999px; font-size: 14px; font-weight: 500; cursor: pointer; transition: transform .2s var(--ease-out); }
    .ef-chip span::before { content: ""; width: 10px; height: 10px; border-radius: 999px; background: rgb(var(--c)); }
    .ef-chip:hover span { border-color: rgb(var(--c) / .7); }
    .ef-chip:active span { transform: scale(.95); }
    .ef-chip input:focus-visible + span { outline: 3px solid rgb(var(--focus)); outline-offset: 2px; }
    .ef-chip input:checked + span { border-color: transparent; background: rgb(var(--cs)); color: rgb(var(--c)); box-shadow: inset 0 0 0 2px rgb(var(--c)); font-weight: 600; }
    .ef-t-media { --c: var(--royal); --cs: var(--royal-soft); }
    .ef-t-meeting { --c: var(--purple); --cs: var(--purple-soft); }
    .ef-t-activity { --c: var(--gold); --cs: var(--gold-soft); }
    .ef-t-other { --c: var(--sky); --cs: var(--sky-soft); }
    .ef-when { display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-areas: "date date" "start end"; }
    .ef-when.is-multi { grid-template-areas: "date start" "edate end"; }
    @media (min-width: 560px) {
      .ef-when { grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1fr); grid-template-areas: "date start end"; }
      .ef-when.is-multi { grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); grid-template-areas: "date start" "edate end"; }
    }
    .ef-a-date { grid-area: date; } .ef-a-edate { grid-area: edate; } .ef-a-start { grid-area: start; } .ef-a-end { grid-area: end; }
    .ef-pill { display: inline-flex; align-items: center; min-height: 36px; padding: 0 12px; border: 1px solid rgb(var(--line-strong)); border-radius: 999px; font-size: 13.5px; font-weight: 500; cursor: pointer; transition: transform .2s var(--ease-out); }
    .ef-pill:hover { border-color: rgb(var(--purple) / .7); }
    .ef-pill:active { transform: scale(.95); }
    .ef-pill[aria-pressed="true"] { border-color: rgb(var(--purple) / .6); background: rgb(var(--purple-soft)); color: rgb(var(--purple)); font-weight: 600; }
    .ef-pill.is-sm { min-height: 32px; padding: 0 10px; font-size: 13px; }
    .ef-busy { background: rgb(var(--gold-soft)); color: rgb(var(--gold)); }
    .ef-switch { display: inline-flex; align-items: center; gap: 10px; min-height: 44px; font-size: 15px; cursor: pointer; }
    .ef-switch input { position: absolute; width: 1px; height: 1px; opacity: 0; }
    .ef-track { position: relative; flex-shrink: 0; width: 44px; height: 26px; border-radius: 999px; background: rgb(var(--line-strong)); }
    .ef-track::after { content: ""; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 999px; background: #fff; box-shadow: 0 1px 3px rgb(0 0 0 / .25); transition: transform .35s var(--spring); }
    .ef-switch input:checked + .ef-track { background: rgb(var(--purple)); }
    .ef-switch input:checked + .ef-track::after { transform: translateX(18px); }
    .ef-switch input:focus-visible + .ef-track { outline: 3px solid rgb(var(--focus)); outline-offset: 2px; }
    .ef-switch:hover .ef-track { box-shadow: 0 0 0 4px rgb(var(--purple) / .15); }
    .ef-switch:active .ef-track::after { transform: scale(.9); }
    .ef-switch:active input:checked + .ef-track::after { transform: translateX(18px) scale(.9); }
    .ef-more { border: 1px solid rgb(var(--line)); border-radius: 16px; }
    .ef-more summary { display: flex; align-items: center; gap: 12px; min-height: 60px; padding: 8px 16px; border-radius: 16px; list-style: none; cursor: pointer; }
    .ef-more summary::-webkit-details-marker { display: none; }
    .ef-more summary:hover { background: rgb(var(--surface-2)); }
    .ef-more summary:focus-visible { outline: 3px solid rgb(var(--focus)); outline-offset: 2px; }
    .ef-more summary:active .ef-chev { transform: scale(.85); }
    .ef-chev { flex-shrink: 0; color: rgb(var(--ink-2)); transition: transform .35s var(--spring); }
    .ef-more[open] .ef-chev { transform: rotate(180deg); }
    .ef-vis label { display: grid; grid-template-columns: auto 1fr; align-items: start; gap: 2px 10px; padding: 12px; border: 1px solid rgb(var(--line-strong)); border-radius: 14px; font-size: 15px; cursor: pointer; }
    .ef-vis label:hover { border-color: rgb(var(--purple) / .7); }
    .ef-vis label:has(:checked) { border-color: rgb(var(--purple)); background: rgb(var(--purple-soft) / .6); }
    .ef-vis input { width: 20px; height: 20px; margin-top: 3px; accent-color: rgb(var(--purple)); }
    .ef-vis b { font-weight: 600; }
    .ef-vis small { grid-column: 2; font-size: 13px; line-height: 1.6; color: rgb(var(--ink-2)); }
    .ef-cbx { position: absolute; top: calc(100% + 6px); left: 0; right: 0; z-index: 20; max-height: 240px; overflow-y: auto; padding: 6px; border: 1px solid rgb(var(--line)); border-radius: 16px; background: rgb(var(--shell)); box-shadow: var(--shadow-float); }
    .ef-cbx li { display: flex; align-items: center; min-height: 40px; padding: 2px 12px; border-radius: 10px; font-size: 14px; line-height: 1.6; cursor: pointer; }
    .ef-cbx li:hover, .ef-cbx li.is-active { background: rgb(var(--surface-2)); }
    .ef-cbx li.is-active { box-shadow: inset 0 0 0 2px rgb(var(--focus)); }
    .ef-cbx li:active { opacity: .7; }
    .ef-cbx li[aria-selected="true"] { color: rgb(var(--purple)); font-weight: 600; }
    .ef-cbx li[aria-disabled="true"] { cursor: default; background: none; box-shadow: none; opacity: 1; font-size: 13px; color: rgb(var(--ink-2)); }
    .ef-kbd { border: 1px solid rgb(var(--line-strong)); border-bottom-width: 2px; border-radius: 6px; padding: 0 6px; font-family: inherit; font-size: 12px; }
    @media (prefers-reduced-motion: reduce) {
      .ef-full[open] { animation: none; }
      .ef-chip span, .ef-pill, .ef-track::after, .ef-chev { transition: none; }
    }
  `;
  const LABEL = 'font-display text-[15px] font-semibold';
  const ERROR = 'text-[14px] font-medium text-brand';
  const STAR = '<span class="text-brand">*</span>';
  const MINI = 'text-[13px] font-semibold text-ink2';
  const WHO_BOX = 'type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="whoList" autocomplete="off" spellcheck="false" placeholder="เลือก หรือพิมพ์ค้นหาทีม PR / นักศึกษา" class="ef-field ef-sel h-12 w-full rounded-2xl pl-4 pr-11 text-[15px]"';
  const TIME_BOX = (list) => `type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${list}" autocomplete="off" spellcheck="false" inputmode="decimal" maxlength="8" class="ef-field ef-sel h-12 w-full rounded-2xl pl-4 pr-10 text-[15px]"`;
  const CHEV = '<svg class="ef-chev" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  // Save sits in the header, so it is always in view; the parts used less often are folded and say what is inside
  const HTML = `
  <dialog id="evDlg" class="ef-dlg ef-full rounded-card border border-line bg-shell p-0 text-ink shadow-float" aria-labelledby="evTitle">
    <form id="evForm" class="flex w-full flex-col" novalidate>
      <header class="flex items-center gap-2 border-b border-line py-2.5 pl-2 pr-3">
        <button id="evClose" type="button" aria-label="ปิดฟอร์ม" class="hover-fill press t-quick grid h-11 w-11 shrink-0 place-items-center rounded-2xl"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
        <h2 id="evTitle" class="min-w-0 flex-1 font-display text-[19px] font-semibold">สร้างกิจกรรม</h2>
        <button id="evSave" type="submit" class="bg-grad press t-spring h-11 shrink-0 rounded-2xl px-6 font-display text-[15px] font-semibold text-white shadow-glow hover:-translate-y-0.5 disabled:opacity-60">บันทึก</button>
      </header>
      <div id="evBody" class="scroll-thin grid min-h-0 flex-1 content-start gap-5 overflow-y-auto p-5 sm:p-6">
        <p data-err="form" class="${ERROR}" role="alert" hidden></p>
        <div class="grid gap-1.5">
          <label for="fTitle" class="${LABEL}">ชื่อกิจกรรม ${STAR}</label>
          <input id="fTitle" maxlength="200" autocomplete="off" class="ef-field h-14 rounded-2xl px-4 font-display text-[19px]" aria-describedby="titleErr">
          <p id="titleErr" data-err="title" class="${ERROR}" hidden></p>
        </div>
        <fieldset>
          <legend class="${LABEL} mb-2">ประเภท ${STAR}</legend>
          <div class="flex flex-wrap gap-2">${Object.entries(TYPES).map(([k, l]) => `<label class="ef-chip"><input type="radio" name="evType" value="${k}"><span class="ef-t-${k}">${l}</span></label>`).join('')}</div>
          <p data-err="type" class="${ERROR} mt-1.5" hidden></p>
        </fieldset>
        <section class="grid gap-2.5" aria-labelledby="whenTitle">
          <h3 id="whenTitle" class="${LABEL}">วันและเวลา ${STAR}</h3>
          <div id="fWhen" class="ef-when">
            <div class="ef-a-date grid min-w-0 gap-1"><label for="fDate" class="${MINI}">วันที่</label><input id="fDate" type="date" class="ef-field h-12 w-full rounded-2xl px-4 text-[15px]" aria-describedby="startErr"></div>
            <div class="ef-a-edate grid min-w-0 gap-1" hidden><label for="fEndDate" class="${MINI}">ถึงวันที่</label><input id="fEndDate" type="date" class="ef-field h-12 w-full rounded-2xl px-4 text-[15px]" aria-describedby="endErr"></div>
            <div class="ef-a-start grid min-w-0 gap-1"><label id="fStartLabel" for="fStart" class="${MINI}">เริ่ม</label><div class="relative"><input id="fStart" ${TIME_BOX('fStartList')} aria-describedby="startErr timeHint"><ul id="fStartList" role="listbox" aria-labelledby="fStartLabel" class="ef-cbx scroll-thin" hidden></ul></div></div>
            <div class="ef-a-end grid min-w-0 gap-1"><label id="fEndLabel" for="fEnd" class="${MINI}">สิ้นสุด</label><div class="relative"><input id="fEnd" ${TIME_BOX('fEndList')} aria-describedby="endErr timeHint"><ul id="fEndList" role="listbox" aria-labelledby="fEndLabel" class="ef-cbx scroll-thin" hidden></ul></div></div>
          </div>
          <p id="timeHint" class="-mt-1 text-[13px] text-ink2">เวลาพิมพ์เองได้ เช่น 9.15 หรือ 1330 หรือกดเลือกจากรายการ</p>
          <p id="startErr" data-err="startAt" class="${ERROR}" hidden></p>
          <p id="endErr" data-err="endAt" class="${ERROR}" hidden></p>
          <div id="fPills" class="flex flex-wrap gap-1.5" role="group" aria-label="ตั้งเวลาด่วน"></div>
          <label class="ef-switch justify-self-start"><input id="fMulti" type="checkbox" role="switch"><span class="ef-track" aria-hidden="true"></span>หลายวัน</label>
          <p id="fWhenSum" class="flex items-start gap-2 text-[14px] leading-[1.7] text-ink2"></p>
        </section>
        <div class="grid gap-1.5">
          <label for="fLocation" class="${LABEL}">สถานที่</label>
          <input id="fLocation" maxlength="200" class="ef-field h-12 rounded-2xl px-4 text-[15px]">
        </div>
        <section aria-labelledby="whoTitle" class="grid gap-2">
          <label id="whoTitle" for="fWho" class="${LABEL} justify-self-start">มอบหมายคนรับผิดชอบ</label>
          <ul id="chosen" class="grid gap-2"></ul>
          <div class="relative"><input id="fWho" ${WHO_BOX}><ul id="whoList" role="listbox" aria-label="คนที่มอบหมายได้" class="ef-cbx scroll-thin" hidden></ul></div>
          <span data-err="assignees" class="${ERROR}" hidden></span>
        </section>
        <details id="fMoreA" class="ef-more">
          <summary><span class="grid min-w-0 flex-1"><span id="fMoreATitle" class="${LABEL}">รายละเอียดและโน้ตภายใน</span><span id="fMoreAState" class="text-[13px] text-ink2"></span></span>${CHEV}</summary>
          <div class="grid gap-4 px-4 pb-4 pt-1">
            <label class="grid gap-1.5">
              <span class="${MINI}">รายละเอียด</span>
              <textarea id="fDescription" rows="3" maxlength="2000" class="ef-field rounded-2xl px-4 py-3 text-[15px] leading-[1.7]"></textarea>
            </label>
            <label id="fNoteBox" class="grid gap-1.5">
              <span class="${MINI}">โน้ตภายใน (เห็นเฉพาะทีม PR)</span>
              <textarea id="fNote" rows="2" maxlength="2000" class="ef-field rounded-2xl px-4 py-3 text-[15px] leading-[1.7]"></textarea>
            </label>
          </div>
        </details>
        <details id="fMoreB" class="ef-more">
          <summary><span class="grid min-w-0 flex-1"><span class="${LABEL}">ใครเห็นและแบนเนอร์</span><span id="fMoreBState" class="text-[13px] text-ink2"></span></span>${CHEV}</summary>
          <div class="grid gap-5 px-4 pb-4 pt-1">
            <fieldset>
              <legend class="${MINI} mb-1.5">ใครเห็นกิจกรรมนี้</legend>
              <div class="ef-vis grid gap-2 sm:grid-cols-2">
                <label><input type="radio" name="visibility" value="internal" checked><b>ภายในทีมเท่านั้น</b><small>เห็นเฉพาะในปฏิทินหลังบ้าน</small></label>
                <label><input type="radio" name="visibility" value="public"><b>สาธารณะ บนหน้าแรก</b><small>แสดงชื่อ เวลา สถานที่ และแบนเนอร์ ไม่แสดงคนรับผิดชอบและโน้ต</small></label>
              </div>
              <p data-err="visibility" class="${ERROR} mt-1.5" hidden></p>
            </fieldset>
            <section aria-labelledby="bnTitle" aria-describedby="bnHint" class="grid gap-2">
              <h3 id="bnTitle" class="${MINI}">แบนเนอร์กำหนดการ</h3>
              <p id="bnHint" class="-mt-1 text-[13px] text-ink2">ภาพ JPG, PNG หรือ WebP ไม่เกิน ${MAX_BANNERS} ภาพ ภาพละไม่เกิน 10 MB แสดงคู่กับกิจกรรมให้ทุกคนที่เห็นกิจกรรมนี้</p>
              <ul id="bnList" class="grid grid-cols-2 gap-2 empty:hidden"></ul>
              <input id="fBanner" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden>
              <button id="bnPick" type="button" class="hover-fill press t-quick h-11 justify-self-start rounded-2xl border border-line-strong px-4 font-display text-[15px] font-medium hover:-translate-y-0.5 disabled:opacity-60">เลือกภาพแบนเนอร์</button>
              <span data-err="banner" class="${ERROR}" role="alert" hidden></span>
            </section>
          </div>
        </details>
        <p class="text-[13px] text-ink2 max-sm:hidden">กด <kbd class="ef-kbd">Ctrl</kbd> + <kbd class="ef-kbd">Enter</kbd> เพื่อบันทึก</p>
      </div>
    </form>
  </dialog>
  <dialog id="evDropDlg" class="ef-dlg w-[min(440px,calc(100vw-24px))] rounded-card border border-line bg-shell p-0 text-ink shadow-float" aria-labelledby="evDropTitle" aria-describedby="evDropText">
    <div class="grid gap-4 p-6">
      <div>
        <h2 id="evDropTitle" class="font-display text-[21px] font-semibold">ทิ้งข้อมูลที่กรอกไว้?</h2>
        <p id="evDropText" class="mt-2 text-[14px] text-ink2">ปิดตอนนี้ สิ่งที่กรอกหรือแก้ไว้ในฟอร์มจะหายไป</p>
      </div>
      <div class="flex justify-end gap-2">
        <button id="evDropKeep" type="button" class="hover-fill press t-quick h-11 rounded-2xl border border-line-strong px-5 font-display text-[15px] font-medium">กรอกต่อ</button>
        <button id="evDropGo" type="button" class="press t-spring h-11 rounded-2xl bg-brand px-5 font-display text-[15px] font-semibold text-white hover:-translate-y-0.5 dark:text-bg">ทิ้งข้อมูล</button>
      </div>
    </div>
  </dialog>
  <dialog id="offDlg" class="ef-dlg w-[min(480px,calc(100vw-24px))] rounded-card border border-line bg-shell p-0 text-ink shadow-float" aria-labelledby="offTitle">
    <div class="grid gap-4 p-6">
      <div>
        <h2 id="offTitle" class="font-display text-[21px] font-semibold">ยกเลิกกิจกรรมนี้?</h2>
        <p id="offName" class="mt-1 text-[14px] font-medium"></p>
        <p class="mt-2 text-[14px] text-ink2">คนที่ได้รับมอบหมายจะได้รับแจ้งเตือน กิจกรรมยังอยู่ในประวัติ แต่นำกลับมาใช้ไม่ได้</p>
      </div>
      <p id="offErr" class="${ERROR}" role="alert" hidden></p>
      <div class="flex justify-end gap-2">
        <button id="offClose" type="button" class="press t-quick h-11 rounded-2xl px-5 font-display text-[15px] font-medium hover:-translate-y-0.5">ไม่ยกเลิก</button>
        <button id="offGo" type="button" class="press t-spring h-11 rounded-2xl bg-brand px-5 font-display text-[15px] font-semibold text-white hover:-translate-y-0.5 disabled:opacity-60 dark:text-bg">ยกเลิกกิจกรรม</button>
      </div>
    </div>
  </dialog>`;

  const $ = (s) => document.querySelector(s);
  const FIELDS = { title: '#fTitle', type: '[name="evType"]', startAt: '#fStart', endAt: '#fEnd', visibility: '[name="visibility"]', assignees: '#fWho', description: '#fDescription', internalNote: '#fNote' };
  let ready = false, opts = {}, off = {}, who = null, saved = '';
  // Banners change only when the event is saved: keep (on the server), drop (ids to delete), add ({ file, url } to upload)
  let bn = { keep: [], drop: [], add: [] };

  // People's names go in as text nodes, never as HTML
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    n.append(...kids);
    return n;
  }
  const local = (d) => {
    const at = new Date(d);
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(at);
    return `${day}T${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ }).format(at)}`;
  };

  // Times are minutes from midnight, picked every 30 minutes; 23:59 closes a day
  const STEP = 30;
  const LAST = 23 * 60 + 59;
  const pad = (n) => String(n).padStart(2, '0');
  const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const span = (m) => [Math.floor(m / 60) ? `${Math.floor(m / 60)} ชม.` : '', m % 60 ? `${m % 60} นาที` : ''].filter(Boolean).join(' ');
  const plusDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const daysApart = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
  const dayOf = (iso) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  // ทั้งวัน = office hours, 08:30–16:30 (also on each day of a multi-day event)
  const DAY_FROM = 510, DAY_TO = 990, WHOLE_DAY = 'ทั้งวัน (08:30–16:30 น.)';
  const PRESETS = [
    { label: '30 นาที', add: 30 }, { label: '1 ชม.', add: 60 }, { label: '2 ชม.', add: 120 },
    { label: 'ช่วงเช้า 08:30–12:00', from: 510, to: 720 }, { label: 'ช่วงบ่าย 13:00–16:30', from: 780, to: 990 }, { label: 'ทั้งวัน 08:30–16:30', from: DAY_FROM, to: DAY_TO, multi: true },
  ];
  let length = 60, lastDate = '';
  // The 30-minute list, plus the time a box holds when it is off the list (09:15 typed, or saved earlier)
  const times = (from, to, keep) => {
    const all = new Set([keep, LAST]);
    for (let m = 0; m < 1440; m += STEP) all.add(m);
    return [...all].filter((m) => m >= from && m <= to).sort((a, b) => a - b);
  };
  // A new event starts on the day shown; today, at the next full hour. Late at night: tomorrow, unless today was picked.
  function slotFor(day) {
    const now = local(new Date());
    const today = now.slice(0, 10);
    const next = (Number(now.slice(11, 13)) + 1) * 60;
    const late = next > 22 * 60;
    if (day && (day !== today || late)) return { date: day, start: 9 * 60, end: 10 * 60 };
    if (late) return { date: plusDays(today, 1), start: 9 * 60, end: 10 * 60 };
    if (next < 8 * 60) return { date: today, start: 9 * 60, end: 10 * 60 };
    return { date: today, start: next, end: next + 60 };
  }
  // 9 · 9.15 · 9:15 · 915 · 0915 · 13.30 น. → minutes; anything else → null
  function parseTime(text) {
    const t = text.trim().replace(/[.,:\sน]+/g, ':').replace(/^:|:$/g, '');
    const m = /^(\d{1,2})(?::(\d{1,2}))?$/.exec(t) || /^(\d{1,2})(\d{2})$/.exec(t);
    if (!m) return null;
    const h = Number(m[1]), mm = Number(m[2] || 0);
    return h < 24 && mm < 60 ? h * 60 + mm : null;
  }
  // Time combobox: type a time or pick one from the list (WAI-ARIA combobox with a listbox popup)
  function timeBox(input, list, errKey, check, onPick) {
    // bad: the last typed time was refused, so the box shows the old time and saving must wait
    let values = [], label = hhmm, value = 0, active = -1, typed = false, bad = false;
    const isOpen = () => !list.hidden;
    function paint() {
      list.replaceChildren(...values.map((m, i) => el('li', {
        id: `${list.id}-${m}`, role: 'option', 'aria-selected': String(m === value), class: i === active ? 'is-active' : '',
        onmousedown: (e) => e.preventDefault(), onclick: () => pick(m),
      }, label(m))));
      if (active < 0) return input.removeAttribute('aria-activedescendant');
      input.setAttribute('aria-activedescendant', `${list.id}-${values[active]}`);
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    }
    function open() {
      if (isOpen()) return;
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      active = Math.max(0, values.findIndex((m) => m >= value));
      paint();
    }
    function close() {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
      typed = false;
    }
    const show = () => { input.value = hhmm(value); };
    function pick(m) {
      close();
      const problem = m == null ? 'พิมพ์เวลาแบบ 9.15 หรือ 13:30' : check(m);
      bad = Boolean(problem);
      if (problem) { show(); showError(errKey, problem); input.setAttribute('aria-invalid', 'true'); return; }
      $(`#evForm [data-err="${errKey}"]`).hidden = true;
      input.removeAttribute('aria-invalid');
      value = m;
      show();
      onPick(m);
    }
    input.addEventListener('click', () => (isOpen() ? close() : open()));
    input.addEventListener('input', () => {
      open();
      typed = true;
      const m = parseTime(input.value);
      if (m != null) { active = values.findIndex((v) => v >= m); paint(); }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen()) return open();
        typed = false;
        active = Math.min(values.length - 1, Math.max(0, active + (e.key === 'ArrowDown' ? 1 : -1)));
        paint();
      } else if (e.key === 'Enter') {
        // Ctrl+Enter goes on to save, with what was typed
        if (!e.ctrlKey && !e.metaKey) e.preventDefault();
        if (typed || !isOpen()) pick(input.value.trim() === hhmm(value) ? value : parseTime(input.value));
        else pick(values[active]);
      } else if (e.key === 'Escape' && isOpen()) {
        e.preventDefault();
        e.stopPropagation();
        close();
        show();
      }
    });
    input.addEventListener('blur', () => { if (input.value.trim() !== hhmm(value)) pick(parseTime(input.value)); else close(); });
    return {
      set(list2, label2, current) { values = list2; label = label2; value = current; show(); if (isOpen()) paint(); },
      get: () => value,
      bad: () => bad,
      reset() { bad = false; },
      focus: () => input.focus(),
    };
  }
  let startBox, endBox;
  function paintTimes(start, end) {
    const multi = $('#fMulti').checked;
    startBox.set(times(0, LAST - 1, start), hhmm, start);
    const ends = times(multi ? 0 : start + 1, LAST, end);
    endBox.set(ends, multi ? hhmm : (m) => `${hhmm(m)} (${span(m - start)})`, ends.includes(end) ? end : (ends.find((m) => m >= end) ?? ends[ends.length - 1]));
  }
  const svgIcon = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); for (const [k, v] of Object.entries({ width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'aria-hidden': 'true', class: 'mt-[5px] shrink-0' })) s.setAttribute(k, String(v)); s.innerHTML = d; return s; };
  function paintWhen() {
    const multi = $('#fMulti').checked;
    const date = $('#fDate').value;
    const endDate = multi ? $('#fEndDate').value : date;
    const start = startBox.get(), end = endBox.get();
    $('#fWhen').classList.toggle('is-multi', multi);
    $('#fWhen .ef-a-edate').hidden = !multi;
    $('#fPills').replaceChildren(...PRESETS.filter((p) => !multi || p.multi).map((p) => el('button', {
      type: 'button', class: 'ef-pill', 'aria-pressed': String(p.add ? end - start === p.add : start === p.from && end === p.to),
      onclick: () => {
        const from = p.add ? start : p.from;
        const to = p.add ? Math.min(from + p.add, LAST) : p.to;
        length = to - from;
        paintTimes(from, to);
        paintWhen();
      },
    }, p.label)));
    const T = window.ThaiDate;
    const whole = start === DAY_FROM && end === DAY_TO;
    const text = !date ? '' : multi && whole ? `${T ? T.thai(dayOf(date)) : date} ถึง ${T ? T.thai(dayOf(endDate)) : endDate} · ${WHOLE_DAY}`
      : multi ? `${T ? T.thai(dayOf(date)) : date} ${hhmm(start)} น. ถึง ${T ? T.thai(dayOf(endDate)) : endDate} ${hhmm(end)} น.`
        : `${T ? T.longThai(dayOf(date)) : date} · ${whole ? WHOLE_DAY : `${hhmm(start)}–${hhmm(end)} น. (${span(end - start)})`}`;
    $('#fWhenSum').replaceChildren(svgIcon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>'), el('span', {}, text));
    who?.recheck();
  }
  // The folded parts say what they hold, so nothing is hidden by surprise
  function paintFolds() {
    const desc = $('#fDescription').value.trim();
    const note = opts.showNote && $('#fNote').value.trim();
    $('#fMoreAState').textContent = desc && note ? 'มีรายละเอียดและโน้ต' : desc ? 'มีรายละเอียด' : note ? 'มีโน้ตภายใน' : 'ยังไม่ได้กรอก';
    const n = bn.keep.length + bn.add.length;
    const pub = $('[name="visibility"]:checked')?.value === 'public';
    $('#fMoreBState').textContent = `${pub ? 'สาธารณะ บนหน้าแรก' : 'ภายในทีมเท่านั้น'} · ${n ? `แบนเนอร์ ${n} ภาพ` : 'ไม่มีแบนเนอร์'}`;
  }
  function collect() {
    const date = $('#fDate').value;
    const at = (day, m) => (day ? `${day}T${hhmm(m)}:00+07:00` : null);
    return {
      title: $('#fTitle').value, type: $('[name="evType"]:checked')?.value ?? '', location: $('#fLocation').value,
      startAt: at(date, startBox.get()), endAt: at($('#fMulti').checked ? $('#fEndDate').value : date, endBox.get()),
      visibility: $('[name="visibility"]:checked').value, description: $('#fDescription').value, internalNote: $('#fNote').value,
      assignees: who.get(),
    };
  }
  const changed = () => JSON.stringify(collect()) !== saved || bn.add.length > 0 || bn.drop.length > 0;
  function tryClose() {
    if (!changed()) return $('#evDlg').close();
    $('#evDropTitle').textContent = opts.event ? 'ทิ้งการแก้ไข?' : 'ทิ้งข้อมูลที่กรอกไว้?';
    $('#evDropDlg').showModal();
    $('#evDropKeep').focus();
  }

  function clearErrors() {
    document.querySelectorAll('#evForm [data-err]').forEach((x) => x.setAttribute('hidden', ''));
    document.querySelectorAll('#evForm [aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
  }
  function showError(key, text) {
    const box = $(`#evForm [data-err="${key}"]`);
    box.textContent = text;
    box.hidden = false;
    box.closest('details')?.setAttribute('open', '');
  }

  const addCss = () => { if (!$('#eventFormCss')) document.head.insertAdjacentHTML('beforeend', `<style id="eventFormCss">${CSS}</style>`); };

  // The usual duties of the office: one tap fills the box, which still takes anything typed
  const DUTIES = ['ช่างภาพ', 'ถ่ายวิดีโอ', 'เขียนข่าว', 'พิธีกร', 'ประสานงาน', 'ดูแลโซเชียล'];
  const thaiFmt = (o) => new Intl.DateTimeFormat('th-TH', { ...o, timeZone: TZ });
  const dayMonth = thaiFmt({ day: 'numeric', month: 'short' }), hourMin = thaiFmt({ hour: '2-digit', minute: '2-digit' });
  const busyText = (c) => {
    const a = new Date(c.startAt), b = new Date(c.endAt);
    if (hourMin.format(a) !== '08:30' || hourMin.format(b) !== '16:30') return `“${c.title}” ${dayMonth.format(a)} ${hourMin.format(a)}–${hourMin.format(b)} น.`;
    const first = dayMonth.format(a), last = dayMonth.format(b);
    return `“${c.title}” ${first === last ? first : `${first}–${last}`} ทั้งวัน`;
  };

  function picker({ list, search, found, onError, when }) {
    // shown: the options in the open list (at most SHOW, so with 30 chosen the clash check stays inside its limit)
    let chosen = [], shown = [], busy = new Map(), timer = null, again = null, turn = 0, ask = 0, active = -1;
    const SHOW = 10, box = $(search), pop = $(found);
    addCss();
    // Warnings go in fixed slots, so a check never rebuilds the duty boxes someone is typing in
    function paintBusy() {
      for (const slot of $(list).querySelectorAll('[data-busy]')) {
        const on = busy.get(slot.dataset.busy) || [];
        slot.hidden = !on.length;
        slot.textContent = on.length ? `ติดงานอื่นช่วงนี้: ${on.slice(0, 2).map(busyText).join(', ')}${on.length > 2 ? ` และอีก ${on.length - 2} งาน` : ''}` : '';
      }
      for (const slot of $(found).querySelectorAll('[data-busy]')) slot.hidden = !busy.has(slot.dataset.busy);
    }
    async function check() {
      const w = when?.();
      const ids = [...new Set([...chosen, ...shown].map((p) => p.id))];
      const mine = ++turn;
      let next = new Map();
      if (w?.startAt && w?.endAt && ids.length) {
        try {
          const q = new URLSearchParams({ startAt: w.startAt, endAt: w.endAt, people: ids.join(','), ...(w.except ? { except: w.except } : {}) });
          for (const c of (await window.api(`/calendar/clashes?${q}`)).items) next.set(c.userId, [...(next.get(c.userId) || []), c]);
        } catch { next = new Map(); }
      }
      if (mine !== turn) return;
      busy = next;
      paintBusy();
    }
    function paint() {
      $(list).replaceChildren(...chosen.map((a) => {
        const name = a.name || a.email || 'ไม่ระบุชื่อ';
        const chips = DUTIES.map((d) => el('button', { type: 'button', class: 'ef-pill is-sm', 'aria-pressed': String(a.duty === d), onclick: () => { a.duty = d; dutyBox.value = d; mark(); } }, d));
        const mark = () => chips.forEach((c) => c.setAttribute('aria-pressed', String(c.textContent === a.duty)));
        const dutyBox = el('input', { maxlength: '120', value: a.duty, placeholder: 'หน้าที่ เช่น ช่างภาพ', 'aria-label': `หน้าที่ของ ${name}`, 'data-duty': a.id, class: 'ef-field h-11 min-w-0 rounded-xl px-3 text-[14px]', oninput: (e) => { a.duty = e.target.value; mark(); } });
        return el('li', { class: 'grid gap-2 rounded-2xl bg-surface2 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] sm:items-center' },
          el('span', { class: 'text-[14px] font-medium' }, name),
          dutyBox,
          el('button', { type: 'button', class: 'press t-quick h-11 rounded-xl px-3 text-[14px] font-medium text-brand', 'aria-label': `เอาออก ${name}`, onclick: () => { chosen = chosen.filter((x) => x !== a); paint(); box.focus(); } }, 'เอาออก'),
          el('div', { class: 'flex flex-wrap gap-1.5 sm:col-span-3', role: 'group', 'aria-label': `หน้าที่ที่ใช้บ่อย สำหรับ ${name}` }, ...chips),
          el('p', { class: 'ef-busy rounded-xl px-3 py-1.5 text-[13px] font-medium leading-[1.6] sm:col-span-3', 'data-busy': a.id, 'aria-live': 'polite' }));
      }));
      paintBusy();
    }
    // Combobox: the list opens on click, typing or ↓ (WAI-ARIA combobox with a listbox popup, like the time boxes)
    const isOpen = () => !pop.hidden;
    function setActive(i) {
      active = i;
      [...pop.children].forEach((li, n) => li.classList.toggle('is-active', n === i));
      if (i < 0) return box.removeAttribute('aria-activedescendant');
      box.setAttribute('aria-activedescendant', pop.children[i].id);
      pop.children[i].scrollIntoView({ block: 'nearest' });
    }
    function open() {
      if (isOpen()) return;
      pop.hidden = false;
      box.setAttribute('aria-expanded', 'true');
      find();
    }
    function close() {
      clearTimeout(timer);
      ask++;
      pop.hidden = true;
      box.setAttribute('aria-expanded', 'false');
      setActive(-1);
      shown = [];
    }
    function choose(p) {
      chosen.push({ id: p.id, name: p.name, email: p.email, duty: '' });
      box.value = '';
      close();
      paint();
      $(`[data-duty="${p.id}"]`)?.focus();
    }
    async function find() {
      const mine = ++ask, q = box.value.trim();
      try {
        const { items } = await window.api(`/calendar/people?q=${encodeURIComponent(q)}`);
        if (mine !== ask || !isOpen()) return;
        const left = items.filter((p) => !chosen.some((a) => a.id === p.id));
        shown = left.slice(0, SHOW);
        const note = (text) => el('li', { role: 'option', 'aria-disabled': 'true' }, text);
        pop.replaceChildren(...shown.map((p) => el('li', { id: `${pop.id}-${p.id}`, role: 'option', class: 'min-h-11 justify-between gap-3', onclick: () => choose(p) },
          el('span', { class: 'min-w-0 truncate font-medium' }, p.name || p.email || 'ไม่ระบุชื่อ'),
          el('span', { class: 'flex shrink-0 items-center gap-2' },
            el('span', { class: 'ef-busy rounded-full px-2 text-[12px] font-semibold leading-[1.7]', 'data-busy': p.id, hidden: '' }, 'ติดงาน'),
            el('span', { class: 'text-[13px] text-ink2' }, ROLES[p.role] || 'นักศึกษา')))),
        ...(shown.length ? [] : [note(q ? 'ไม่พบชื่อที่ค้นหา' : 'ไม่มีคนให้เลือกเพิ่ม')]),
        ...(left.length > SHOW ? [note(`มีอีก ${left.length - SHOW} คน พิมพ์ชื่อเพื่อค้นหา`)] : []));
        pop.scrollIntoView({ block: 'nearest' });
        setActive(q && shown.length ? 0 : -1);
        paintBusy();
        check();
      } catch (err) { if (mine === ask) onError(err.message); }
    }
    box.addEventListener('click', () => (isOpen() ? close() : open()));
    box.addEventListener('input', () => {
      if (!isOpen()) return open();
      clearTimeout(timer);
      timer = setTimeout(find, 250);
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen()) return open();
        if (shown.length) setActive(Math.min(shown.length - 1, Math.max(0, active + (e.key === 'ArrowDown' ? 1 : -1))));
      } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
        // Enter would submit the form: save the event, or approve a request (Ctrl+Enter still does)
        e.preventDefault();
        if (isOpen() && shown[active]) choose(shown[active]);
      } else if (e.key === 'Escape' && isOpen()) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    });
    box.addEventListener('blur', close);
    // A click on the label clicks the box too: keep the focus, so an open list closes instead of closing and opening again
    document.querySelector(`label[for="${box.id}"]`)?.addEventListener('mousedown', (e) => { if (document.activeElement === box) e.preventDefault(); });
    pop.addEventListener('mousedown', (e) => e.preventDefault());
    // Enter in a duty box would submit the form too
    $(list).addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && e.target.matches('input')) e.preventDefault(); });
    return {
      set(people) { chosen = people.map((a) => ({ ...a })); box.value = ''; close(); busy = new Map(); paint(); check(); },
      get: () => chosen.map((a) => ({ userId: a.id, duty: a.duty })),
      // After the time changes
      recheck() { clearTimeout(again); again = setTimeout(check, 300); },
    };
  }

  function paintBanners() {
    const tile = (src, alt, onRemove) => el('li', { class: 'grid gap-1.5 rounded-2xl bg-surface2 p-2' },
      el('img', { src, alt, class: 'aspect-[4/3] w-full rounded-xl object-contain' }),
      el('button', { type: 'button', class: 'press t-quick h-11 rounded-xl text-[14px] font-medium text-brand', 'aria-label': `เอาออก ${alt}`, onclick: onRemove }, 'เอาออก'));
    let n = 0;
    $('#bnList').replaceChildren(
      ...bn.keep.map((b) => tile(b.url, `แบนเนอร์ภาพที่ ${++n}`, () => { bn.keep = bn.keep.filter((x) => x !== b); bn.drop.push(b.id); paintBanners(); $('#bnPick').focus(); })),
      ...bn.add.map((a) => tile(a.url, `แบนเนอร์ภาพที่ ${++n}`, () => { URL.revokeObjectURL(a.url); bn.add = bn.add.filter((x) => x !== a); paintBanners(); $('#bnPick').focus(); })));
    $('#bnPick').disabled = bn.keep.length + bn.add.length >= MAX_BANNERS;
    paintFolds();
  }
  function pickBanners() {
    const input = $('#fBanner');
    const files = [...input.files];
    input.value = '';
    $('#evForm [data-err="banner"]').hidden = true;
    for (const file of files) {
      if (bn.keep.length + bn.add.length >= MAX_BANNERS) return showError('banner', `แนบแบนเนอร์ได้ไม่เกิน ${MAX_BANNERS} ภาพ`);
      if (!BANNER_TYPES.includes(file.type)) return showError('banner', 'รับเฉพาะภาพ JPG, PNG และ WebP');
      if (file.size > MAX_BANNER_BYTES) return showError('banner', `${file.name} ใหญ่เกิน 10 MB`);
      bn.add.push({ file, url: URL.createObjectURL(file) });
      paintBanners();
    }
  }
  function setBanners(list) {
    bn.add.forEach((a) => URL.revokeObjectURL(a.url));
    bn = { keep: [...list], drop: [], add: [] };
    paintBanners();
  }
  async function sendBanner(id, file) {
    const body = new FormData();
    body.append('file', file);
    let res;
    try { res = await fetch(`/api/calendar/events/${encodeURIComponent(id)}/banners`, { method: 'POST', body, credentials: 'same-origin' }); } catch (e) { throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง', { cause: e }); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.details?.banner || data.error || 'แนบแบนเนอร์ไม่สำเร็จ');
    return data.event;
  }
  // After the event itself is saved; returns the event as it is now. On failure the form stays open on the saved event.
  async function saveBanners(event) {
    let now = event;
    try {
      while (bn.drop.length) {
        now = (await window.api(`/calendar/events/${encodeURIComponent(now.id)}/banners/${encodeURIComponent(bn.drop[0])}`, { method: 'DELETE' })).event;
        bn.drop.shift();
      }
      while (bn.add.length) {
        now = await sendBanner(now.id, bn.add[0].file);
        URL.revokeObjectURL(bn.add.shift().url);
      }
      return now;
    } catch (err) {
      opts.event = now;
      $('#evTitle').textContent = 'แก้ไขกิจกรรม';
      bn.keep = now.banners || [];
      paintBanners();
      saved = JSON.stringify(collect());
      showError('banner', `บันทึกกิจกรรมแล้ว แต่${err.message}`);
      await opts.onSaved?.(now);
      return null;
    }
  }

  async function save(ev) {
    ev.preventDefault();
    const btn = $('#evSave');
    // Ctrl+Enter submits even while the button is disabled
    if (btn.disabled) return;
    // A refused time keeps its message; saving now would save the old time
    const badBox = [startBox, endBox].find((b) => b.bad());
    if (badBox) return badBox.focus();
    clearErrors();
    const body = collect();
    btn.disabled = true;
    try {
      const was = opts.event;
      const saved = (await window.api(was ? `/calendar/events/${was.id}` : '/calendar/events', { method: was ? 'PUT' : 'POST', body })).event;
      const event = await saveBanners(saved);
      if (!event) return;
      $('#evDlg').close();
      opts.notify?.(was ? 'บันทึกการแก้ไขแล้ว' : 'สร้างกิจกรรมแล้ว');
      await opts.onSaved?.(event);
    } catch (err) {
      const d = err.details || {};
      let first = null;
      const other = [];
      for (const [k, msg] of Object.entries(d)) {
        if ($(`#evForm [data-err="${k}"]`)) showError(k, msg); else other.push(msg);
        const field = FIELDS[k] && $(FIELDS[k]);
        if (!field) continue;
        field.closest('details')?.setAttribute('open', '');
        if (field.type !== 'radio') field.setAttribute('aria-invalid', 'true');
        first ||= field;
      }
      if (other.length || !Object.keys(d).length) showError('form', other.length ? other.join(' ') : err.message);
      if (first) first.focus(); else $('#evBody').scrollTop = 0;
    } finally { btn.disabled = false; }
  }
  async function confirmCancel() {
    const btn = $('#offGo');
    btn.disabled = true;
    try {
      const { event } = await window.api(`/calendar/events/${off.event.id}/cancel`, { method: 'POST', body: {} });
      $('#offDlg').close();
      off.notify?.('ยกเลิกกิจกรรมแล้ว');
      await off.onDone?.(event);
    } catch (err) {
      $('#offErr').textContent = err.message;
      $('#offErr').hidden = false;
    } finally { btn.disabled = false; }
  }

  function prepare() {
    if (ready) return;
    ready = true;
    document.body.insertAdjacentHTML('beforeend', HTML);
    const when = () => { const d = collect(); return { startAt: d.startAt, endAt: d.endAt, except: opts.event?.id }; };
    who = picker({ list: '#chosen', search: '#fWho', found: '#whoList', onError: (text) => showError('assignees', text), when });
    $('#evForm').addEventListener('submit', save);
    $('#evForm').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#evForm').requestSubmit(); } });
    $('#evForm').addEventListener('input', paintFolds);
    $('#evForm').addEventListener('change', paintFolds);
    $('#evClose').addEventListener('click', tryClose);
    $('#evDlg').addEventListener('cancel', (e) => { e.preventDefault(); tryClose(); });
    $('#evDropKeep').addEventListener('click', () => $('#evDropDlg').close());
    $('#evDropGo').addEventListener('click', () => { $('#evDropDlg').close(); $('#evDlg').close(); });
    // The end keeps the same length when the start moves; a new day moves the end day with it
    startBox = timeBox($('#fStart'), $('#fStartList'), 'startAt', (m) => (m >= LAST ? 'เวลาเริ่มต้องก่อน 23:59' : ''), (start) => {
      paintTimes(start, $('#fMulti').checked ? endBox.get() : Math.min(start + length, LAST));
      paintWhen();
    });
    endBox = timeBox($('#fEnd'), $('#fEndList'), 'endAt', (m) => (!$('#fMulti').checked && m <= startBox.get() ? 'เวลาสิ้นสุดต้องหลังเวลาเริ่ม' : ''), (end) => {
      if (!$('#fMulti').checked) length = end - startBox.get();
      paintTimes(startBox.get(), end);
      paintWhen();
    });
    $('#fDate').addEventListener('change', () => {
      const date = $('#fDate').value;
      if (!date) { $('#fDate').value = lastDate; return; }
      if ($('#fMulti').checked) $('#fEndDate').value = plusDays($('#fEndDate').value, daysApart(lastDate, date));
      $('#fEndDate').min = plusDays(date, 1);
      lastDate = date;
      paintWhen();
    });
    $('#fEndDate').addEventListener('change', () => {
      if (!$('#fEndDate').value || $('#fEndDate').value < $('#fEndDate').min) $('#fEndDate').value = $('#fEndDate').min;
      paintWhen();
    });
    $('#fMulti').addEventListener('change', () => {
      const start = startBox.get(), end = endBox.get();
      $('#fEndDate').min = plusDays($('#fDate').value, 1);
      $('#fEndDate').value = $('#fEndDate').min;
      paintTimes(start, $('#fMulti').checked ? end : Math.min(start + length, LAST));
      paintWhen();
    });
    $('#bnPick').addEventListener('click', () => $('#fBanner').click());
    $('#fBanner').addEventListener('change', pickBanners);
    $('#offClose').addEventListener('click', () => $('#offDlg').close());
    $('#offGo').addEventListener('click', confirmCancel);
  }

  // o.copy fills a new event from an existing one: no banners, and only people the user may assign (listed with an id)
  function open(o) {
    prepare();
    opts = o;
    const e = o.event || o.copy;
    clearErrors();
    startBox.reset();
    endBox.reset();
    $('#evTitle').textContent = o.event ? 'แก้ไขกิจกรรม' : o.copy ? 'ทำสำเนากิจกรรม' : 'สร้างกิจกรรม';
    $('#fTitle').value = e?.title || '';
    $(`[name="evType"][value="${e?.type || 'media'}"]`).checked = true;
    $('#fLocation').value = e?.location || '';
    let slot;
    if (e) {
      const a = local(e.startAt), b = local(e.endAt);
      slot = { date: a.slice(0, 10), endDate: b.slice(0, 10), start: mins(a.slice(11)), end: mins(b.slice(11)) };
    } else slot = slotFor(o.day);
    slot.endDate ||= slot.date;
    const multi = slot.endDate > slot.date;
    $('#fMulti').checked = multi;
    $('#fDate').value = slot.date;
    lastDate = slot.date;
    $('#fEndDate').min = plusDays(slot.date, 1);
    $('#fEndDate').value = multi ? slot.endDate : $('#fEndDate').min;
    length = multi ? 60 : slot.end - slot.start;
    paintTimes(slot.start, slot.end);
    $(`[name="visibility"][value="${e?.visibility || 'internal'}"]`).checked = true;
    $('#fDescription').value = e?.description || '';
    $('#fNote').value = e?.internalNote || '';
    $('#fNoteBox').hidden = !o.showNote;
    $('#fMoreATitle').textContent = o.showNote ? 'รายละเอียดและโน้ตภายใน' : 'รายละเอียด';
    who.set((e?.assignees || []).filter((a) => a.id));
    setBanners(o.event?.banners || []);
    // Editing opens the folded parts that already hold something
    $('#fMoreA').open = Boolean(e?.description || (o.showNote && e?.internalNote));
    $('#fMoreB').open = e?.visibility === 'public' || Boolean(o.event?.banners?.length);
    paintWhen();
    paintFolds();
    saved = JSON.stringify(collect());
    $('#evDlg').showModal();
    $('#evBody').scrollTop = 0;
    // A copy mostly needs a new day. On the first open thai-date.js swaps in its date button in a microtask, so focus after it
    if (o.copy) queueMicrotask(() => $('#fDate').focus()); else $('#fTitle').focus();
  }
  function cancel(o) {
    prepare();
    off = o;
    $('#offName').textContent = o.event.title;
    $('#offErr').hidden = true;
    $('#offDlg').showModal();
  }

  window.EventForm = { open, cancel, picker, TYPES };
})();
