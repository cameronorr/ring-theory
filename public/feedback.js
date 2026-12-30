// The owner's feedback button. One file for every site; each site loads it only in a browser the owner has turned
// it on in, so visitors never see it. Hiding it isn't what protects it: supabase/functions/feedback checks the key.
//
// A site may set window.feedbackVersion (text) to have its version sent along.
(() => {
  if (window.feedbackButton) return;
  const API = 'https://vsvjuwpgdmtcejaelsqc.supabase.co/functions/v1/feedback/';
  const KEY = 'feedback-key', OFF = 'feedback-off', DRAFT = 'feedback-draft', WAITING = 'feedback-waiting', SPOT = 'feedback-spot';

  /* ---------- what's kept in this browser ---------- */
  const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); return true; } catch { return false; } };
  // Notes that haven't reached the inbox yet, oldest first. Also held in memory in case the browser won't store them.
  let waiting = [];
  try { waiting = JSON.parse(read(WAITING)) || []; } catch {}
  const keep = () => {
    if (!waiting.length) return write(WAITING, null);
    return write(WAITING, JSON.stringify(waiting)) || write(WAITING, JSON.stringify(waiting.map(n => ({ ...n, picture: undefined }))));
  };

  /* ---------- talking to the inbox ---------- */
  class Refused extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
  async function ask(action, body) {
    const res = await fetch(API + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (read(KEY) || '') },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined
    });
    const data = await res.json().catch(() => ({}));
    // A key that's been switched off is no use any more. Notes stay until this browser has a new one.
    if (data.code === 'bad_key') write(KEY, null);
    if (!res.ok) throw new Refused(res.status, data.code);
    return data;
  }
  let sending = null;
  /** Sends everything that's waiting. Gives back what went wrong, or null. */
  const flush = () => sending ||= (async () => {
    try {
      while (waiting.length) {
        await ask('note', waiting[0]);
        waiting.shift(); keep(); mark();
      }
      return null;
    } catch (e) { return e; } finally { sending = null; mark(); }
  })();

  const newId = () => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
    return [...b].map((x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join('');
  };
  /** The page's address without anything that could sign someone in or show a payment. */
  function pageAddress() {
    const u = new URL(location.href);
    for (const k of [...u.searchParams.keys()]) if (/token|code|key|session|secret/i.test(k)) u.searchParams.delete(k);
    if (/[=&]/.test(u.hash)) u.hash = '';
    return u.href;
  }
  /** What the page calls itself: the heading in view, or its title. */
  function place() {
    const seen = [...document.querySelectorAll('h1,h2,h3')].find(h => {
      const r = h.getBoundingClientRect();
      return r.width && r.height && r.bottom > 0 && r.top < innerHeight && h.textContent.trim();
    });
    return [document.title, seen && seen.textContent.trim().replace(/\s+/g, ' ')].filter(Boolean).join(' · ').slice(0, 200);
  }

  /** Shrinks a picture so it sends quickly on a phone. */
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      for (let side = 1800; side > 400; side *= .7) {
        const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
        const out = c.toDataURL('image/jpeg', .82);
        if (out.length < 900000) return out;
      }
    } finally { URL.revokeObjectURL(url); }
    throw new Error('too big');
  }

  /* ---------- the button and its panel ---------- */
  const host = document.createElement('div');
  host.id = 'feedback-button';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    :host{all:initial;position:fixed;right:0;top:var(--spot,42%);z-index:2147483000;color-scheme:light dark;
      --ink:light-dark(#1b1d22,#f1f2f4);--soft:light-dark(#5a606b,#a9afba);--bg:light-dark(#fff,#1f2228);--line:light-dark(#d5d8de,#3c414b);--go:#2f5bd7;--bad:light-dark(#b3261e,#ffb4ab);--good:light-dark(#17693f,#7fd6a4)}
    *{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;letter-spacing:normal}
    [hidden]{display:none!important}
    button,a.go{font-size:16px;font-weight:600;line-height:1.2;min-height:44px;padding:0 16px;border-radius:10px;border:1px solid var(--line);background:none;color:var(--ink);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
    :focus-visible{outline:3px solid var(--go);outline-offset:2px}
    button:disabled{opacity:.55;cursor:default}
    .main,a.go{background:var(--go);border-color:var(--go);color:#fff}
    .tab{position:relative;width:44px;height:48px;padding:0 0 0 6px;border:0;background:none;touch-action:none;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
    .tab span{position:absolute;right:0;top:4px;width:32px;height:40px;border-radius:12px 0 0 12px;background:#20242c;border:1px solid #ffffff59;border-right:0;color:#fff;display:grid;place-items:center;opacity:.72;box-shadow:0 1px 5px #0004}
    .tab:hover span,.tab:focus-visible span{opacity:1}
    .tab i{position:absolute;left:4px;top:0;width:14px;height:14px;border-radius:50%;background:#e8a317;border:2px solid #20242c}
    svg{width:18px;height:18px;display:block}
    dialog{border:1px solid var(--line);border-radius:16px;background:var(--bg);color:var(--ink);padding:18px;width:min(440px,calc(100vw - 24px));max-height:calc(100dvh - 24px - env(safe-area-inset-top,0px));margin:calc(12px + env(safe-area-inset-top,0px)) auto auto;overflow:auto;font-size:16px;line-height:1.45;box-shadow:0 12px 40px #0006}
    @media(min-width:700px){dialog{margin:12vh 24px auto auto}}
    dialog::backdrop{background:#0006}
    h2{font-size:18px;margin:0;font-weight:700}
    header,.row{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .row{margin-top:12px;justify-content:flex-start;flex-wrap:wrap}
    .row .main{margin-left:auto}
    .x{border:0;padding:0;width:44px;margin:-10px -10px -10px 0}
    label{display:block;margin-top:10px;font-weight:600}
    textarea{display:block;width:100%;min-height:116px;margin-top:6px;padding:10px;font-size:16px;line-height:1.45;border-radius:10px;border:1px solid var(--soft);background:transparent;color:var(--ink);resize:vertical}
    p{margin:10px 0 0;color:var(--soft);font-size:14px}
    p.say{font-size:15px;color:var(--ink)}p.say.bad{color:var(--bad)}p.say.good{color:var(--good)}
    .shot{position:relative;display:inline-block;margin-top:12px}.shot img{display:block;max-width:100%;max-height:120px;border-radius:8px;border:1px solid var(--line)}
    details{margin-top:14px;border-top:1px solid var(--line);padding-top:4px}
    summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-size:15px;color:var(--soft)}summary::before{content:'';width:7px;height:7px;margin:0 10px 0 2px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(-45deg)}details[open] summary::before{transform:rotate(45deg)}details p{margin-top:0}details p.more:empty{display:none}
    ul{list-style:none;margin:10px 0 0;padding:0}li{display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:space-between;padding:8px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
    li small{display:block;color:var(--soft);font-size:13px}li div{display:flex;gap:8px;flex-wrap:wrap}
  </style>
  <button class="tab" type="button" aria-label="Send feedback"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 5h16v11H11l-5 4v-4H4z"/><path d="M8 9h8M8 12h5"/></svg></span><i hidden></i></button>
  <dialog aria-labelledby="t">
    <header><h2 id="t">Send feedback</h2><button class="x" type="button" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>
    <form>
      <label for="text">What did you notice?</label>
      <textarea id="text" maxlength="5000"></textarea>
      <div class="shot" hidden><img alt="The picture you added"></div>
      <p class="say" role="status"></p>
      <div class="row"><button class="pic" type="button">Add a picture</button><button class="main" type="submit">Send</button></div>
      <input type="file" accept="image/*" hidden>
      <p>Claude also gets this page’s address, your screen size and the time.</p>
    </form>
    <details><summary>Other sites and devices</summary>
      <p>Make a link for a site, then open it in the browser you want the button in. It works once, for 15 minutes.</p>
      <ul></ul><p class="say more" role="status"></p>
      <div class="row"><button class="off" type="button">Turn off in this browser</button></div>
    </details>
  </dialog>`;
  const $ = s => root.querySelector(s);
  const tab = $('.tab'), box = $('dialog'), text = $('textarea'), file = $('input[type=file]'), pic = $('.pic'), send = $('.main'), more = $('details');
  const say = (t, kind, where) => { const p = where || $('form .say'); p.textContent = t; p.className = 'say ' + (where ? 'more ' : '') + (kind || ''); };
  const mark = () => { $('.tab i').hidden = !waiting.length; tab.setAttribute('aria-label', waiting.length ? `Send feedback, ${waiting.length} not sent yet` : 'Send feedback'); };

  // Typing here mustn't set off the page's own shortcuts.
  for (const type of ['keydown', 'keyup', 'keypress', 'paste', 'pointerdown', 'mousedown', 'touchstart', 'click']) host.addEventListener(type, e => e.stopPropagation());

  let picture = null, busy = false;
  function showPicture(data) {
    picture = data;
    $('.shot').hidden = !data;
    if (data) $('.shot img').src = data; else $('.shot img').removeAttribute('src');
    pic.textContent = data ? 'Remove the picture' : 'Add a picture';
  }
  async function takePicture(f) {
    if (!f) return;
    try { showPicture(await shrink(f)); say(''); } catch { say('I couldn’t read that picture. Try a screenshot or a photo.', 'bad'); }
  }
  const because = e => e.code === 'bad_key' ? 'This browser’s button has been turned off. Sign in to Ring Theory, or make a new link there, and it’ll be sent then.'
    : e.status === 429 ? 'That’s a lot of notes in an hour. It’ll be sent a little later.'
    : e.status ? 'The inbox had a problem. It’ll be sent when you come back to this site.'
    : 'I can’t reach the inbox. It’ll be sent when you’re back online on this site.';
  const NOT_SENT = 'Not sent yet. Your note is saved in this browser. ';

  function open() {
    text.value = text.value || read(DRAFT) || '';
    say(waiting.length ? (waiting.length === 1 ? 'One earlier note' : `${waiting.length} earlier notes`) + ' still waiting to be sent.' : '');
    box.showModal();
    text.focus();
    if (waiting.length) flush().then(e => { if (!busy) say(e ? NOT_SENT + because(e) : 'Your earlier notes have been sent.', e ? 'bad' : 'good'); });
  }
  text.oninput = () => write(DRAFT, text.value || null);
  text.onpaste = e => { const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/')); if (f) { e.preventDefault(); takePicture(f); } };
  pic.onclick = () => picture ? showPicture(null) : file.click();
  file.onchange = () => { takePicture(file.files[0]); file.value = ''; };
  $('.x').onclick = () => box.close();
  box.onclick = e => { if (e.target === box) box.close(); };

  $('form').onsubmit = async e => {
    e.preventDefault();
    if (busy) return;
    const words = text.value.trim();
    if (!words) { say('Write a few words first.', 'bad'); text.focus(); return; }
    busy = send.disabled = true;
    say('Sending…');
    await sending; // an earlier note may be on its way
    waiting.push({
      id: newId(), text: words, picture: picture || undefined, page: pageAddress(), place: place(), written: new Date().toISOString(),
      screen: `${innerWidth} x ${innerHeight}, ${devicePixelRatio}x`, version: String(window.feedbackVersion || '')
    });
    const kept = keep();
    const problem = await flush();
    busy = send.disabled = false;
    if (problem && !kept) { waiting.pop(); mark(); say('Not sent, and this browser won’t let me save it. Copy your note before you leave.', 'bad'); return; }
    text.value = ''; write(DRAFT, null); showPicture(null);
    if (problem) say(NOT_SENT + because(problem), 'bad');
    else say('Sent. Claude will pick it up.', 'good');
  };

  /* ---------- turning it on elsewhere, and off here ---------- */
  more.ontoggle = async () => {
    const list = $('ul'), out = $('.more');
    if (!more.open || list.children.length) return;
    say('Loading…', '', out);
    try {
      for (const site of await ask('sites')) {
        const li = document.createElement('li'), name = document.createElement('span'), host = document.createElement('small'), side = document.createElement('div'), make = document.createElement('button');
        name.textContent = site.name; host.textContent = new URL(site.address).host; name.append(host);
        make.type = 'button'; make.textContent = 'Make a link'; make.setAttribute('aria-label', `Make a link for ${host.textContent}`);
        make.onclick = async () => {
          make.disabled = true;
          try {
            const { link } = await ask('link', { address: site.address });
            const go = document.createElement('a'), copy = document.createElement('button');
            go.className = 'go'; go.href = link; go.target = '_blank'; go.rel = 'noopener noreferrer'; go.textContent = 'Open';
            copy.type = 'button'; copy.textContent = 'Copy link';
            copy.onclick = async () => { try { await navigator.clipboard.writeText(link); copy.textContent = 'Copied'; } catch { prompt('Copy this link', link); } };
            go.onclick = () => setTimeout(() => side.replaceChildren(make), 500); // it only works once
            make.disabled = false;
            side.replaceChildren(go, copy);
            say('', '', out);
          } catch (e) { make.disabled = false; say(e.code === 'bad_key' ? 'This browser’s button has been turned off.' : 'I couldn’t make a link just now. Try again in a moment.', 'bad', out); }
        };
        side.append(make); li.append(name, side); list.append(li);
      }
      say('', '', out);
    } catch (e) { say(e.code === 'bad_key' ? 'This browser’s button has been turned off.' : 'I can’t reach the inbox right now.', 'bad', out); }
  };
  $('.off').onclick = async () => {
    if (waiting.length && !confirm('A note hasn’t been sent yet. Turn the button off and lose it?')) return;
    try { await ask('forget'); } catch (e) { if (e.code !== 'bad_key') { say('I can’t reach the inbox, so I can’t turn it off yet.', 'bad', $('.more')); return; } }
    write(OFF, '1');
    for (const k of [DRAFT, WAITING, SPOT]) write(k, null);
    waiting = [];
    hide();
  };
  /** Takes the button away, as when the owner signs out. Notes still waiting are kept for next time. */
  function hide() {
    write(KEY, null);
    if (box.open) box.close();
    host.remove();
  }

  /* ---------- moving it out of the way ---------- */
  const move = y => host.style.setProperty('--spot', Math.min(92, Math.max(4, y)) + '%');
  if (read(SPOT)) move(+read(SPOT) || 42);
  let from = null, moved = false;
  tab.onpointerdown = e => { from = { y: e.clientY, top: host.getBoundingClientRect().top }; moved = false; tab.setPointerCapture(e.pointerId); };
  tab.onpointermove = e => {
    if (!from) return;
    if (Math.abs(e.clientY - from.y) > 8) moved = true;
    if (moved) move((from.top + e.clientY - from.y) / innerHeight * 100);
  };
  tab.onpointerup = tab.onpointercancel = () => { if (from && moved) write(SPOT, parseFloat(host.style.getPropertyValue('--spot'))); from = null; };
  tab.onclick = () => { if (moved) { moved = false; return; } open(); };

  /* ---------- starting up ---------- */
  function show() {
    if (!host.isConnected) document.documentElement.append(host);
    mark();
    if (waiting.length) flush();
  }
  addEventListener('online', () => { if (waiting.length && host.isConnected) flush(); });
  window.feedbackButton = { show, hide };

  const ticket = (location.hash.match(/^#feedback=([0-9a-f]+)$/) || [])[1];
  if (ticket) {
    history.replaceState(history.state, '', location.pathname + location.search);
    ask('redeem', { ticket }).then(({ key }) => {
      if (!write(KEY, key)) { alert('This browser won’t let the site save anything, so the feedback button can’t stay on here.'); return; }
      write(OFF, null);
      show(); open(); say('The button is on in this browser. Drag it up or down if it’s in the way.', 'good');
    }, e => {
      if (read(KEY)) show();
      alert(e.code === 'bad_link' ? 'This feedback link has already been used or has run out. Make a new one from a site where the button is on.' : 'I couldn’t turn the feedback button on. Check your connection and make a new link.');
    });
  } else if (read(KEY)) show();
})();
