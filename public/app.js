(() => {
  'use strict';

  // ---------- Konstanten ----------
  const MIN_W = 200;
  const MIN_H = 100;
  const DEF_W = 270;
  const DEF_H = 120;
  // Beim Bearbeiten wächst eine Karte mindestens auf diese Größe.
  const EDIT_MIN_W = 300;
  const EDIT_MIN_H = 250;
  // Einheitliche Grundschrift: nie größer als BASE_MAX, nie kleiner als BASE_MIN.
  const BASE_MIN = 11;
  const BASE_MAX = 22;
  // Ab so vielen Tagen bis zur Deadline liegt eine Karte ganz unten (später).
  const DEADLINE_HORIZON = 28;
  const COLORS = ['orange', 'hell', 'grau', 'dunkel'];
  const COLOR_LABELS = { orange: 'Orange', hell: 'Hellgrau', grau: 'Grau', dunkel: 'Dunkelgrau' };
  const SIZE_CLASSES = ['fs-s', 'fs-m', 'fs-l', 'fs-xl'];
  const ALLOWED = new Set(['P', 'DIV', 'SPAN', 'B', 'STRONG', 'I', 'EM', 'U', 'BR']);
  const KEEP_CLASS = /^(fs-s|fs-m|fs-l|fs-xl)$/;
  const ZWSP = '​';

  // ---------- DOM ----------
  const boardEl = document.getElementById('board');
  const emptyHint = document.getElementById('empty-hint');
  const statusEl = document.getElementById('status');
  const doneBtn = document.getElementById('archive-done');
  const archiveCountEl = document.getElementById('archive-count');
  const archiveList = document.getElementById('archive-list');
  const archiveEmpty = document.getElementById('archive-empty');
  const addBtn = document.getElementById('add-card');

  // ---------- Zustand ----------
  let board = { cards: [], archive: [] };
  let loaded = false;
  const cardEls = new Map();
  let editingId = null;
  let topZ = 1;
  let saveTimer = null;
  let saveChain = Promise.resolve();
  let fitTimer = null;
  let lastWidth = 0;
  let lastHeight = 0;

  // ---------- Helfer ----------
  function uid() {
    return crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }

  function num(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  function findCard(id) {
    return board.cards.find((c) => c.id === id);
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function formatDate(ts) {
    return new Date(ts).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
  }

  // Nur die Formatierungen, die der Editor erzeugt, bleiben erhalten.
  function sanitize(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html || '';
    cleanChildren(tpl.content);
    return tpl.innerHTML;
  }

  function cleanChildren(parent) {
    for (const child of [...parent.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) continue;
      if (child.nodeType !== Node.ELEMENT_NODE) {
        child.remove();
        continue;
      }
      if (!ALLOWED.has(child.tagName)) {
        cleanChildren(child);
        child.replaceWith(...child.childNodes);
        continue;
      }
      for (const attr of [...child.attributes]) {
        if (attr.name === 'class') {
          const keep = attr.value.split(/\s+/).filter((c) => KEEP_CLASS.test(c));
          if (keep.length) child.setAttribute('class', keep.join(' '));
          else child.removeAttribute('class');
        } else {
          child.removeAttribute(attr.name);
        }
      }
      cleanChildren(child);
    }
  }

  function plainText(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = sanitize(html);
    return tpl.content.textContent.replace(/​/g, '').replace(/\s+/g, ' ').trim();
  }

  // ---------- Board-Maße ----------
  function boardWidth() {
    if (boardEl.clientWidth) lastWidth = boardEl.clientWidth;
    return lastWidth || 1000;
  }

  function boardHeight() {
    if (boardEl.clientHeight) lastHeight = boardEl.clientHeight;
    return lastHeight || 700;
  }

  // ---------- Schwierigkeit = horizontale Position ----------
  // d = 0 ganz links (einfach), d = 1 ganz rechts (schwer).
  function travel(card) {
    return Math.max(0, boardWidth() - card.w);
  }

  function leftOf(card) {
    return clamp01(card.d) * travel(card);
  }

  function setLeft(card, left) {
    const t = travel(card);
    card.d = t > 0 ? clamp01(left / t) : 0;
  }

  // ---------- Dringlichkeit = vertikale Position ----------
  // u = 1 oben (dringend), u = 0 unten (später).
  // Hat eine Karte eine Deadline, bestimmt sie u automatisch.
  function daysUntil(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const target = new Date(y, m - 1, d);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((target - today) / 86400000);
  }

  function urgencyFromDays(days) {
    return clamp01(1 - days / DEADLINE_HORIZON);
  }

  function urgencyOf(card) {
    return card.deadline ? urgencyFromDays(daysUntil(card.deadline)) : clamp01(card.u);
  }

  function vTravel(card) {
    return Math.max(0, boardHeight() - card.h);
  }

  function topOf(card) {
    return (1 - urgencyOf(card)) * vTravel(card);
  }

  function setTop(card, top) {
    const t = vTravel(card);
    card.u = t > 0 ? clamp01(1 - top / t) : 0.5;
  }

  // ---------- Speichern ----------
  function markDirty() {
    if (!loaded) return;
    scheduleFit();
    updateDoneButton();
    setStatus('Speichert …');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 300);
  }

  function flushSave(onUnload = false) {
    if (!loaded) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    const payload = JSON.stringify(board);

    const send = async () => {
      try {
        const res = await fetch('/api/board', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          // keepalive nur beim Schließen: Browser begrenzen solche Requests auf 64 KB.
          keepalive: onUnload,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setStatus('Gespeichert');
      } catch (err) {
        // Server nicht erreichbar: Änderungen bleiben im Speicher, es wird automatisch erneut versucht.
        setStatus('Server nicht erreichbar – Änderungen werden gespeichert, sobald er läuft');
        if (!onUnload) {
          clearTimeout(saveTimer);
          saveTimer = setTimeout(() => flushSave(), 3000);
        }
      }
    };
    saveChain = saveChain.then(send);
  }

  // ---------- Einheitliche Schriftgröße ----------
  // Misst, wie groß der Text in genau dieser Karte höchstens sein darf (Binärsuche).
  function fitBase(html, body) {
    const cs = getComputedStyle(body);
    const w = body.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const h = body.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (w <= 0 || h <= 0) return BASE_MAX;

    const probe = document.createElement('div');
    probe.className = 'probe';
    probe.style.width = `${w}px`;
    probe.innerHTML = `<div class="card-body">${sanitize(html)}</div>`;
    document.body.appendChild(probe);
    const inner = probe.firstElementChild;

    let lo = BASE_MIN;
    let hi = BASE_MAX;
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2;
      probe.style.setProperty('--base', `${mid}px`);
      if (inner.offsetHeight <= h) lo = mid;
      else hi = mid;
    }
    probe.remove();
    return lo;
  }

  // Ein Wert für alle Karten: der kleinste passende, damit jede Karte den Text fasst.
  function updateUniformSize() {
    let base = BASE_MAX;
    let anyText = false;
    for (const card of board.cards) {
      if (!plainText(card.html)) continue;
      const el = cardEls.get(card.id);
      if (!el) continue;
      anyText = true;
      base = Math.min(base, fitBase(card.html, el.querySelector('.card-body')));
    }
    if (!anyText) base = BASE_MAX;
    base = Math.max(BASE_MIN, Math.floor(base * 2) / 2);
    boardEl.style.setProperty('--base', `${base}px`);
  }

  function scheduleFit() {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(updateUniformSize, 60);
  }

  // ---------- Geometrie ----------
  function applyGeometry(el, card) {
    const left = leftOf(card);
    const top = topOf(card);
    card.x = Math.round(left);
    card.y = Math.round(top);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.width = `${card.w}px`;
    el.style.height = `${card.h}px`;
    renderDue(el, card);
  }

  function bringToFront(el) {
    el.style.zIndex = String(++topZ);
  }

  // Ziehen: ab 4 px Bewegung wird verschoben, ohne Bewegung gilt es als Klick.
  // Karten mit Deadline bleiben vertikal an ihre Dringlichkeit gebunden.
  function onCardPointerDown(e, id, el) {
    if (e.button !== 0) return;
    const target = e.target;
    if (target.closest('.check, .card-del, .card-toolbar, .resize')) return;
    const editing = editingId === id;
    if (editing && target.closest('.card-body')) return;

    const card = findCard(id);
    if (!card) return;
    e.preventDefault();
    bringToFront(el);

    const sx = e.clientX;
    const sy = e.clientY;
    const ol = leftOf(card);
    const ot = topOf(card);
    let moved = false;

    const move = (ev) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      setLeft(card, Math.min(travel(card), Math.max(0, ol + dx)));
      if (!card.deadline) {
        setTop(card, Math.min(vTravel(card), Math.max(0, ot + dy)));
      }
      applyGeometry(el, card);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) markDirty();
      else if (!editing) setEditing(id, true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function startResize(e, id) {
    const card = findCard(id);
    const el = cardEls.get(id);
    if (!card || !el) return;
    e.preventDefault();
    bringToFront(el);
    const sx = e.clientX;
    const sy = e.clientY;
    const ow = card.w;
    const oh = card.h;
    // Beim Vergrößern bleiben linke und obere Kante stehen.
    const left0 = leftOf(card);
    const top0 = topOf(card);
    const move = (ev) => {
      card.w = Math.min(boardWidth(), Math.max(MIN_W, ow + ev.clientX - sx));
      card.h = Math.min(boardHeight(), Math.max(MIN_H, oh + ev.clientY - sy));
      setLeft(card, left0);
      setTop(card, Math.min(top0, vTravel(card)));
      applyGeometry(el, card);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      markDirty();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // ---------- Karten rendern ----------
  function renderBoard() {
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();
    editingId = null;
    for (const card of board.cards) addCardEl(card);
    emptyHint.hidden = board.cards.length > 0;
    updateDoneButton();
    scheduleFit();
  }

  function setDone(el, done) {
    el.classList.toggle('done', done);
    el.querySelector('.check').setAttribute('aria-pressed', String(done));
  }

  // Deadline-Anzeige: Text und Farbe je nach Dringlichkeit.
  function renderDue(el, card) {
    const due = el.querySelector('.due');
    if (!due) return;
    if (!card.deadline) {
      due.hidden = true;
      return;
    }
    const days = daysUntil(card.deadline);
    const [y, m, d] = card.deadline.split('-').map(Number);
    const dateText = new Date(y, m - 1, d).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
    let when;
    if (days < 0) when = 'überfällig';
    else if (days === 0) when = 'heute';
    else if (days === 1) when = 'morgen';
    else when = `in ${days} Tagen`;
    due.textContent = `bis ${dateText} · ${when}`;
    due.hidden = false;
    due.classList.toggle('due-hot', days <= 3);
    due.classList.toggle('due-warm', days > 3 && days <= 14);
  }

  function addCardEl(card) {
    const el = document.createElement('article');
    el.className = 'card';
    el.dataset.id = card.id;
    el.dataset.color = card.color;
    el.innerHTML = `
      <button type="button" class="check" title="Erledigt" aria-label="Als erledigt markieren" aria-pressed="false"></button>
      <div class="card-body" data-placeholder="Task eingeben …"></div>
      <div class="due" hidden></div>
      <button type="button" class="card-del" title="Task löschen" aria-label="Task löschen">×</button>
      <div class="card-toolbar" hidden>
        <select class="tb-size" aria-label="Schriftgröße">
          <option value="fs-s">Klein</option>
          <option value="fs-m" selected>Normal</option>
          <option value="fs-l">Groß</option>
          <option value="fs-xl">Sehr groß</option>
        </select>
        <button type="button" class="tb" data-cmd="bold" title="Fett"><b>B</b></button>
        <button type="button" class="tb" data-cmd="italic" title="Kursiv"><i>I</i></button>
        <label class="tb-date-wrap" title="Deadline">
          <span>Deadline</span>
          <input type="date" class="tb-date" aria-label="Deadline">
        </label>
        <button type="button" class="tb tb-clear" title="Deadline entfernen" aria-label="Deadline entfernen">×</button>
        <span class="swatches">${COLORS.map(
          (c) => `<button type="button" class="sw" data-color="${c}" title="${COLOR_LABELS[c]}" aria-label="${COLOR_LABELS[c]}"></button>`
        ).join('')}</span>
        <button type="button" class="btn-done">Fertig</button>
      </div>
      <div class="resize" aria-hidden="true"></div>
    `;

    const body = el.querySelector('.card-body');
    body.innerHTML = sanitize(card.html);
    el.querySelector('.tb-date').value = card.deadline || '';
    applyGeometry(el, card);
    setDone(el, card.done);

    el.addEventListener('pointerdown', (e) => onCardPointerDown(e, card.id, el));
    el.querySelector('.resize').addEventListener('pointerdown', (e) => {
      if (e.button === 0) startResize(e, card.id);
    });

    el.querySelector('.check').addEventListener('click', () => toggleDone(card.id));
    el.querySelector('.card-del').addEventListener('click', () => deleteCard(card.id));

    const toolbar = el.querySelector('.card-toolbar');
    // Klicks in der Werkzeugleiste sollen die Textauswahl im Text behalten.
    toolbar.addEventListener('mousedown', (e) => {
      if (!e.target.closest('select, input')) e.preventDefault();
    });
    toolbar.addEventListener('click', (e) => {
      const sw = e.target.closest('.sw');
      if (sw) {
        setColor(card.id, sw.dataset.color);
        return;
      }
      if (e.target.closest('.tb-clear')) {
        setDeadline(card.id, null);
        return;
      }
      const cmd = e.target.closest('[data-cmd]');
      if (cmd) runCommand(card.id, cmd.dataset.cmd);
      if (e.target.closest('.btn-done')) setEditing(card.id, false);
    });
    toolbar.querySelector('.tb-size').addEventListener('change', (e) => applySize(card.id, e.target.value));
    toolbar.querySelector('.tb-date').addEventListener('change', (e) => setDeadline(card.id, e.target.value || null));

    body.addEventListener('input', () => syncCard(card.id));
    body.addEventListener('paste', (e) => {
      // Nur Text einfügen, keine fremden Formatierungen.
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData('text/plain');
      document.execCommand('insertText', false, text);
    });

    cardEls.set(card.id, el);
    boardEl.appendChild(el);
    return el;
  }

  // ---------- Deadline ----------
  function setDeadline(id, value) {
    const card = findCard(id);
    const el = cardEls.get(id);
    if (!card || !el) return;
    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    card.deadline = value || null;
    // Beim Setzen merkt sich die Karte die aktuelle Höhe, falls die Deadline wieder entfernt wird.
    if (value) card.u = urgencyFromDays(daysUntil(value));
    el.querySelector('.tb-date').value = card.deadline || '';
    applyGeometry(el, card);
    markDirty();
  }

  // Dringlichkeit ändert sich mit der Zeit: regelmäßig neu berechnen.
  function refreshDeadlines() {
    for (const [id, el] of cardEls) {
      const card = findCard(id);
      if (card && card.deadline) applyGeometry(el, card);
    }
  }

  // ---------- Bearbeiten ----------
  function setEditing(id, on) {
    const el = cardEls.get(id);
    if (!el) return;
    if (on && editingId && editingId !== id) setEditing(editingId, false);

    el.classList.toggle('editing', on);
    el.querySelector('.card-toolbar').hidden = !on;
    const body = el.querySelector('.card-body');
    body.contentEditable = on ? 'true' : 'false';

    if (on) {
      editingId = id;
      bringToFront(el);
      const card = findCard(id);
      if (card && (card.w < EDIT_MIN_W || card.h < EDIT_MIN_H)) {
        const left0 = leftOf(card);
        const top0 = topOf(card);
        card.w = Math.max(card.w, EDIT_MIN_W);
        card.h = Math.max(card.h, EDIT_MIN_H);
        setLeft(card, left0);
        setTop(card, Math.min(top0, vTravel(card)));
        applyGeometry(el, card);
        markDirty();
      }
      body.focus();
      focusEnd(body);
      return;
    }

    if (editingId === id) editingId = null;
    // Leere, neue Karten werden beim Verlassen wieder entfernt.
    const card = findCard(id);
    if (card && !card.done && plainText(body.innerHTML) === '') {
      deleteCardSilently(id);
      return;
    }
    syncCard(id);
  }

  function syncCard(id) {
    const card = findCard(id);
    const el = cardEls.get(id);
    if (!card || !el) return;
    card.html = sanitize(el.querySelector('.card-body').innerHTML);
    markDirty();
  }

  function focusEnd(node) {
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function setColor(id, color) {
    const card = findCard(id);
    const el = cardEls.get(id);
    if (!card || !el || !COLORS.includes(color)) return;
    card.color = color;
    el.dataset.color = color;
    markDirty();
  }

  function runCommand(id, cmd) {
    const el = cardEls.get(id);
    if (!el) return;
    const body = el.querySelector('.card-body');
    if (editingId !== id) setEditing(id, true);
    body.focus();
    if (cmd === 'bold') document.execCommand('bold');
    else if (cmd === 'italic') document.execCommand('italic');
    syncCard(id);
  }

  function applySize(id, cls) {
    const el = cardEls.get(id);
    if (!el || editingId !== id || !SIZE_CLASSES.includes(cls)) return;
    const body = el.querySelector('.card-body');
    body.focus();
    const sel = window.getSelection();
    if (!sel.rangeCount || !body.contains(sel.anchorNode)) return;
    const range = sel.getRangeAt(0);

    if (range.collapsed) {
      // Ohne Markierung gilt die Größe für den nächsten Text.
      const span = document.createElement('span');
      span.className = cls;
      span.textContent = ZWSP;
      range.insertNode(span);
      const caret = document.createRange();
      caret.setStart(span.firstChild, 1);
      caret.collapse(true);
      sel.removeAllRanges();
      sel.addRange(caret);
    } else {
      document.execCommand('styleWithCSS', false, false);
      document.execCommand('fontSize', false, '7');
      body.querySelectorAll('font[size="7"]').forEach((font) => {
        const span = document.createElement('span');
        span.className = cls;
        while (font.firstChild) span.appendChild(font.firstChild);
        font.replaceWith(span);
        span.querySelectorAll('.fs-s, .fs-m, .fs-l, .fs-xl').forEach((inner) =>
          inner.classList.remove(...SIZE_CLASSES)
        );
      });
    }
    syncCard(id);
  }

  // ---------- Karten anlegen, abhaken, löschen ----------
  // Sucht die erste freie Stelle, damit sich Karten nicht überdecken.
  function findFreeSpot(w, h) {
    const gap = 24;
    const startX = 32;
    const startY = 32;
    const width = boardWidth();
    const height = boardHeight();
    const maxX = Math.max(startX, width - w - gap);
    const maxY = Math.max(startY, height - h - gap);
    const overlaps = (x, y) =>
      board.cards.some((c) => {
        const cx = leftOf(c);
        const cy = topOf(c);
        return x < cx + c.w + gap && x + w + gap > cx && y < cy + c.h + gap && y + h + gap > cy;
      });
    for (let y = startY; y <= maxY; y += 40) {
      for (let x = startX; x <= maxX; x += 40) {
        if (!overlaps(x, y)) return { x, y };
      }
    }
    // Kein Platz mehr: irgendwo platzieren, Überdeckung ist dann unvermeidbar.
    return { x: startX, y: startY };
  }

  function addCard() {
    const spot = findFreeSpot(DEF_W, DEF_H);
    const card = {
      id: uid(),
      x: spot.x,
      y: spot.y,
      w: DEF_W,
      h: DEF_H,
      color: 'orange',
      done: false,
      html: '',
      d: 0,
      u: 0.5,
      deadline: null,
    };
    board.cards.push(card);
    setLeft(card, spot.x);
    setTop(card, spot.y);
    emptyHint.hidden = true;
    addCardEl(card);
    markDirty();
    setEditing(card.id, true);
  }

  function toggleDone(id) {
    const card = findCard(id);
    const el = cardEls.get(id);
    if (!card || !el) return;
    card.done = !card.done;
    setDone(el, card.done);
    markDirty();
  }

  function deleteCard(id) {
    if (!window.confirm('Diesen Task wirklich löschen?')) return;
    deleteCardSilently(id);
  }

  function deleteCardSilently(id) {
    if (editingId === id) editingId = null;
    board.cards = board.cards.filter((c) => c.id !== id);
    const el = cardEls.get(id);
    if (el) el.remove();
    cardEls.delete(id);
    emptyHint.hidden = board.cards.length > 0;
    markDirty();
  }

  // ---------- Archiv ----------
  function updateDoneButton() {
    const n = board.cards.filter((c) => c.done).length;
    doneBtn.textContent = n ? `Erledigte archivieren (${n})` : 'Erledigte archivieren';
    doneBtn.disabled = n === 0;
    archiveCountEl.textContent = board.archive.length ? `(${board.archive.length})` : '';
  }

  function archiveDone() {
    if (editingId) setEditing(editingId, false);
    const done = board.cards.filter((c) => c.done);
    if (!done.length) return;
    const now = Date.now();
    for (const card of done) {
      board.archive.unshift({ id: uid(), html: card.html, archivedAt: now });
    }
    board.cards = board.cards.filter((c) => !c.done);
    renderBoard();
    renderArchive();
    markDirty();
  }

  function button(label, onClick, className = 'btn') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function renderArchive() {
    archiveList.innerHTML = '';
    archiveEmpty.hidden = board.archive.length > 0;
    for (const item of board.archive) {
      const li = document.createElement('li');
      li.className = 'arch-item';

      const info = document.createElement('div');
      info.className = 'arch-info';
      const text = document.createElement('div');
      text.className = 'arch-text';
      text.innerHTML = sanitize(item.html);
      const meta = document.createElement('div');
      meta.className = 'arch-meta';
      meta.textContent = `Archiviert am ${formatDate(item.archivedAt)}`;
      info.append(text, meta);

      const actions = document.createElement('div');
      actions.className = 'arch-actions';
      actions.append(
        button('Zurück aufs Board', () => restoreItem(item.id)),
        button('Löschen', () => deleteArchived(item.id), 'btn danger')
      );

      li.append(info, actions);
      archiveList.appendChild(li);
    }
  }

  function restoreItem(id) {
    const idx = board.archive.findIndex((a) => a.id === id);
    if (idx < 0) return;
    const [item] = board.archive.splice(idx, 1);
    const spot = findFreeSpot(DEF_W, DEF_H);
    const card = {
      id: uid(),
      x: spot.x,
      y: spot.y,
      w: DEF_W,
      h: DEF_H,
      color: 'orange',
      done: true,
      html: item.html,
      d: 0,
      u: 0.5,
      deadline: null,
    };
    board.cards.push(card);
    setLeft(card, spot.x);
    setTop(card, spot.y);
    renderBoard();
    renderArchive();
    markDirty();
    location.hash = '#board';
  }

  function deleteArchived(id) {
    if (!window.confirm('Diesen Eintrag endgültig aus dem Archiv löschen?')) return;
    board.archive = board.archive.filter((a) => a.id !== id);
    renderArchive();
    markDirty();
  }

  // ---------- Ansichten ----------
  function showView() {
    const onArchive = location.hash === '#archiv';
    document.getElementById('view-board').hidden = onArchive;
    document.getElementById('view-archiv').hidden = !onArchive;
    addBtn.hidden = onArchive;
    doneBtn.hidden = onArchive;
    document.querySelectorAll('.seg').forEach((a) => {
      a.classList.toggle('active', (a.dataset.view === 'archiv') === onArchive);
    });
    if (onArchive) renderArchive();
  }

  // ---------- Start ----------
  function normalize(raw) {
    const cards = Array.isArray(raw.cards) ? raw.cards : [];
    const archive = Array.isArray(raw.archive) ? raw.archive : [];
    return {
      cards: cards.map((c) => {
        const w = Math.max(MIN_W, num(c.w, DEF_W));
        const h = Math.max(MIN_H, num(c.h, DEF_H));
        const x = Math.max(0, num(c.x, 40));
        const y = Math.max(0, num(c.y, 40));
        const deadline = typeof c.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.deadline) ? c.deadline : null;
        return {
          id: String(c.id),
          x,
          y,
          w,
          h,
          d: typeof c.d === 'number' ? clamp01(c.d) : clamp01((x + w / 2) / boardWidth()),
          u: typeof c.u === 'number' ? clamp01(c.u) : clamp01(1 - y / Math.max(1, boardHeight() - h)),
          deadline,
          color: COLORS.includes(c.color) ? c.color : 'orange',
          done: c.done === true,
          html: typeof c.html === 'string' ? c.html : '',
        };
      }),
      archive: archive
        .filter((a) => a && typeof a.id === 'string')
        .map((a) => ({
          id: a.id,
          html: typeof a.html === 'string' ? a.html : '',
          archivedAt: num(a.archivedAt, Date.now()),
        })),
    };
  }

  async function init() {
    addBtn.addEventListener('click', addCard);
    doneBtn.addEventListener('click', archiveDone);
    window.addEventListener('hashchange', showView);
    // Bei anderer Fenstergröße bleiben Schwierigkeit und Dringlichkeit erhalten, die Karten wandern mit.
    window.addEventListener('resize', () => {
      for (const [id, el] of cardEls) {
        const card = findCard(id);
        if (card) applyGeometry(el, card);
      }
      scheduleFit();
    });
    window.addEventListener('beforeunload', () => {
      if (saveTimer) flushSave(true);
    });
    boardEl.addEventListener('pointerdown', (e) => {
      if (e.target === boardEl && editingId) setEditing(editingId, false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && editingId) setEditing(editingId, false);
    });
    // Die Dringlichkeit ändert sich mit dem Kalender, alle 10 Minuten nachziehen.
    setInterval(refreshDeadlines, 10 * 60 * 1000);

    showView();
    loadBoard();
  }

  // Ohne geladene Daten wird nichts gespeichert, sonst würde das Board überschrieben.
  async function loadBoard() {
    setStatus('Lädt …');
    try {
      const res = await fetch('/api/board', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      board = normalize(await res.json());
      loaded = true;
      renderBoard();
      renderArchive();
      setStatus('Bereit');
    } catch (err) {
      setStatus('Server nicht erreichbar – neuer Versuch in 3 Sekunden');
      setTimeout(loadBoard, 3000);
    }
  }

  init();
})();
