(() => {
  'use strict';

  // ---------- Konstanten ----------
  const MIN_W = 240;
  const MIN_H = 160;
  const COLORS = ['orange', 'hell', 'grau', 'dunkel'];
  const COLOR_LABELS = { orange: 'Orange', hell: 'Hellgrau', grau: 'Grau', dunkel: 'Dunkelgrau' };
  const SIZE_CLASSES = ['fs-s', 'fs-m', 'fs-l', 'fs-xl'];
  const ALLOWED_TAGS = new Set(['P', 'DIV', 'SPAN', 'B', 'STRONG', 'I', 'EM', 'U', 'BR', 'UL', 'OL', 'LI', 'INPUT']);
  const DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META']);
  const KEEP_CLASS = /^(fs-s|fs-m|fs-l|fs-xl|task)$/;
  const ZWSP = '​';

  // ---------- DOM ----------
  const boardEl = document.getElementById('board');
  const emptyHint = document.getElementById('empty-hint');
  const statusEl = document.getElementById('status');
  const archiveDoneBtn = document.getElementById('archive-done');
  const archiveCountEl = document.getElementById('archive-count');
  const archiveList = document.getElementById('archive-list');
  const archiveEmpty = document.getElementById('archive-empty');
  const addBtn = document.getElementById('add-note');

  // ---------- Zustand ----------
  let board = { notes: [], archive: [] };
  let loaded = false;
  const noteEls = new Map();
  let editingId = null;
  let topZ = 1;
  let saveTimer = null;
  let saveChain = Promise.resolve();

  // ---------- Helfer ----------
  function uid() {
    return crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }

  function num(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  function findNote(id) {
    return board.notes.find((n) => n.id === id);
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function button(label, onClick, className = 'btn-ghost') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function formatDate(ts) {
    return new Date(ts).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
  }

  // Erlaubt nur die Formatierungen, die der Editor erzeugt.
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
      const tag = child.tagName;
      if (DROP_TAGS.has(tag)) {
        child.remove();
        continue;
      }
      if (!ALLOWED_TAGS.has(tag) || (tag === 'INPUT' && child.getAttribute('type') !== 'checkbox')) {
        cleanChildren(child);
        if (tag === 'INPUT') child.remove();
        else child.replaceWith(...child.childNodes);
        continue;
      }
      for (const attr of [...child.attributes]) {
        if (attr.name === 'class') {
          const keep = attr.value.split(/\s+/).filter((c) => KEEP_CLASS.test(c));
          if (keep.length) child.setAttribute('class', keep.join(' '));
          else child.removeAttribute('class');
        } else if (tag === 'INPUT' && (attr.name === 'type' || attr.name === 'checked')) {
          // erlaubt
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

  // Titel = erste nicht leere Zeile der Notiz.
  function noteTitle(note) {
    const tpl = document.createElement('template');
    tpl.innerHTML = sanitize(note.html);
    for (const child of tpl.content.childNodes) {
      const line = child.textContent.replace(/​/g, '').replace(/\s+/g, ' ').trim();
      if (line) return line.slice(0, 40);
    }
    return 'Notiz';
  }

  function countChecked() {
    let n = 0;
    for (const note of board.notes) {
      const tpl = document.createElement('template');
      tpl.innerHTML = note.html;
      n += tpl.content.querySelectorAll('.task > input[checked]').length;
    }
    return n;
  }

  // ---------- Speichern ----------
  function markDirty() {
    if (!loaded) return;
    updateArchiveButton();
    setStatus('Speichert …');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 300);
  }

  function flushSave() {
    if (!loaded) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    const payload = JSON.stringify(board);
    saveChain = saveChain.then(() =>
      fetch('/api/board', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          setStatus('Gespeichert');
        })
        .catch(() => setStatus('Fehler beim Speichern'))
    );
  }

  // ---------- Geometrie ----------
  function applyGeometry(el, note) {
    el.style.left = `${note.x}px`;
    el.style.top = `${note.y}px`;
    el.style.width = `${note.w}px`;
    el.style.height = `${note.h}px`;
  }

  function bringToFront(el) {
    el.style.zIndex = String(++topZ);
  }

  function startDrag(e, id) {
    const note = findNote(id);
    const el = noteEls.get(id);
    if (!note || !el) return;
    e.preventDefault();
    bringToFront(el);
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = note.x;
    const oy = note.y;
    const move = (ev) => {
      note.x = Math.max(0, ox + ev.clientX - sx);
      note.y = Math.max(0, oy + ev.clientY - sy);
      applyGeometry(el, note);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      markDirty();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function startResize(e, id) {
    const note = findNote(id);
    const el = noteEls.get(id);
    if (!note || !el) return;
    e.preventDefault();
    e.stopPropagation();
    bringToFront(el);
    const sx = e.clientX;
    const sy = e.clientY;
    const ow = note.w;
    const oh = note.h;
    const move = (ev) => {
      note.w = Math.max(MIN_W, ow + ev.clientX - sx);
      note.h = Math.max(MIN_H, oh + ev.clientY - sy);
      applyGeometry(el, note);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      markDirty();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // ---------- Notizen rendern ----------
  function renderBoard() {
    for (const el of noteEls.values()) el.remove();
    noteEls.clear();
    editingId = null;
    for (const note of board.notes) addNoteEl(note);
    emptyHint.hidden = board.notes.length > 0;
    updateArchiveButton();
  }

  function addNoteEl(note) {
    const el = document.createElement('article');
    el.className = 'note';
    el.dataset.id = note.id;
    el.dataset.color = note.color;
    el.innerHTML = `
      <div class="note-bar">
        <span class="grip" aria-hidden="true">⠿</span>
        <span class="note-title"></span>
        <div class="note-actions">
          <button type="button" class="btn-edit" title="Bearbeiten">Bearbeiten</button>
          <button type="button" class="btn-delete" title="Notiz löschen" aria-label="Notiz löschen">✕</button>
        </div>
      </div>
      <div class="note-toolbar" hidden>
        <select class="tb-size" title="Schriftgröße" aria-label="Schriftgröße">
          <option value="fs-s">Klein</option>
          <option value="fs-m" selected>Normal</option>
          <option value="fs-l">Groß</option>
          <option value="fs-xl">Sehr groß</option>
        </select>
        <button type="button" class="tb" data-cmd="bold" title="Fett"><b>B</b></button>
        <button type="button" class="tb" data-cmd="italic" title="Kursiv"><i>I</i></button>
        <button type="button" class="tb" data-cmd="p" title="Neuer Absatz">¶</button>
        <button type="button" class="tb" data-cmd="ul" title="Aufzählung">•</button>
        <button type="button" class="tb" data-cmd="task" title="Task mit Checkbox">☐</button>
        <span class="swatches">${COLORS.map(
          (c) => `<button type="button" class="sw" data-color="${c}" title="${COLOR_LABELS[c]}" aria-label="${COLOR_LABELS[c]}"></button>`
        ).join('')}</span>
        <button type="button" class="btn-done">Fertig</button>
      </div>
      <div class="note-body" data-placeholder="Text eingeben …"></div>
      <div class="resize" title="Größe ändern" aria-hidden="true"></div>
    `;

    el.querySelector('.note-title').textContent = noteTitle(note);
    el.querySelector('.note-body').innerHTML = sanitize(note.html);
    applyGeometry(el, note);
    el.style.zIndex = String(note.z || 1);

    const bar = el.querySelector('.note-bar');
    const toolbar = el.querySelector('.note-toolbar');
    const body = el.querySelector('.note-body');

    el.addEventListener('pointerdown', () => bringToFront(el));

    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      startDrag(e, note.id);
    });

    el.querySelector('.btn-edit').addEventListener('click', () => setEditing(note.id, true));
    el.querySelector('.btn-done').addEventListener('click', () => setEditing(note.id, false));
    el.querySelector('.btn-delete').addEventListener('click', () => deleteNote(note.id));
    el.querySelector('.resize').addEventListener('pointerdown', (e) => {
      if (e.button === 0) startResize(e, note.id);
    });

    // Toolbar-Klicks sollen die Textauswahl nicht verlieren.
    toolbar.addEventListener('mousedown', (e) => {
      if (!e.target.closest('select')) e.preventDefault();
    });
    toolbar.addEventListener('click', (e) => {
      const sw = e.target.closest('.sw');
      if (sw) {
        setColor(note.id, sw.dataset.color);
        return;
      }
      const cmd = e.target.closest('[data-cmd]');
      if (cmd) runCommand(note.id, cmd.dataset.cmd);
    });
    toolbar.querySelector('.tb-size').addEventListener('change', (e) => applySize(note.id, e.target.value));

    body.addEventListener('click', (e) => {
      const cb = e.target.closest('input[type="checkbox"]');
      if (cb) {
        cb.toggleAttribute('checked', cb.checked);
        syncNote(note.id);
        return;
      }
      if (editingId !== note.id) setEditing(note.id, true);
    });
    body.addEventListener('input', () => syncNote(note.id));
    body.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey) return;
      const sel = window.getSelection();
      const node = sel && sel.anchorNode;
      const elNode = node && (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement);
      const row = elNode && elNode.closest('.task');
      if (row && row.parentNode === body) {
        e.preventDefault();
        const next = makeTaskRow('');
        row.after(next);
        focusEnd(next.querySelector('span'));
        syncNote(note.id);
      }
    });

    noteEls.set(note.id, el);
    boardEl.appendChild(el);
    return el;
  }

  // ---------- Bearbeiten ----------
  function setEditing(id, on) {
    const el = noteEls.get(id);
    if (!el) return;
    if (on && editingId && editingId !== id) setEditing(editingId, false);

    el.classList.toggle('editing', on);
    el.querySelector('.note-toolbar').hidden = !on;
    el.querySelector('.btn-edit').hidden = on;
    const body = el.querySelector('.note-body');
    body.contentEditable = on ? 'true' : 'false';

    if (on) {
      editingId = id;
      bringToFront(el);
      body.focus();
      focusEnd(body);
    } else {
      if (editingId === id) editingId = null;
      syncNote(id);
    }
  }

  function syncNote(id) {
    const note = findNote(id);
    const el = noteEls.get(id);
    if (!note || !el) return;
    note.html = sanitize(el.querySelector('.note-body').innerHTML);
    el.querySelector('.note-title').textContent = noteTitle(note);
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
    const note = findNote(id);
    const el = noteEls.get(id);
    if (!note || !el || !COLORS.includes(color)) return;
    note.color = color;
    el.dataset.color = color;
    markDirty();
  }

  function runCommand(id, cmd) {
    const el = noteEls.get(id);
    if (!el) return;
    const body = el.querySelector('.note-body');
    if (editingId !== id) setEditing(id, true);
    body.focus();
    if (cmd === 'bold') document.execCommand('bold');
    else if (cmd === 'italic') document.execCommand('italic');
    else if (cmd === 'p') document.execCommand('formatBlock', false, 'p');
    else if (cmd === 'ul') document.execCommand('insertUnorderedList');
    else if (cmd === 'task') insertTask(body);
    syncNote(id);
  }

  function applySize(id, cls) {
    const el = noteEls.get(id);
    if (!el || editingId !== id || !SIZE_CLASSES.includes(cls)) return;
    const body = el.querySelector('.note-body');
    body.focus();
    const sel = window.getSelection();
    if (!sel.rangeCount || !body.contains(sel.anchorNode)) return;
    const range = sel.getRangeAt(0);

    if (range.collapsed) {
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
    syncNote(id);
  }

  function makeTaskRow(text) {
    const row = document.createElement('div');
    row.className = 'task';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    const span = document.createElement('span');
    span.textContent = text || ZWSP;
    row.append(cb, span);
    return row;
  }

  function insertTask(body) {
    const sel = window.getSelection();
    const row = makeTaskRow('');
    let anchor = sel && sel.rangeCount && body.contains(sel.anchorNode) ? sel.anchorNode : null;
    while (anchor && anchor.parentNode && anchor.parentNode !== body) anchor = anchor.parentNode;
    if (anchor && anchor.parentNode === body) anchor.after(row);
    else body.appendChild(row);
    focusEnd(row.querySelector('span'));
  }

  // ---------- Notizen anlegen / löschen ----------
  function addNote() {
    const count = board.notes.length;
    const offset = (count % 8) * 28;
    const note = {
      id: uid(),
      x: boardEl.scrollLeft + 40 + offset,
      y: boardEl.scrollTop + 40 + offset,
      w: 280,
      h: 200,
      color: 'hell',
      html: '',
    };
    board.notes.push(note);
    emptyHint.hidden = true;
    addNoteEl(note);
    markDirty();
    setEditing(note.id, true);
  }

  function deleteNote(id) {
    if (!window.confirm('Diese Notiz wirklich löschen?')) return;
    if (editingId === id) editingId = null;
    board.notes = board.notes.filter((n) => n.id !== id);
    const el = noteEls.get(id);
    if (el) el.remove();
    noteEls.delete(id);
    emptyHint.hidden = board.notes.length > 0;
    markDirty();
  }

  // ---------- Archiv ----------
  function updateArchiveButton() {
    const n = countChecked();
    archiveDoneBtn.textContent = `Erledigte archivieren (${n})`;
    archiveDoneBtn.disabled = n === 0;
    archiveCountEl.textContent = board.archive.length ? `(${board.archive.length})` : '';
  }

  function archiveDone() {
    if (editingId) setEditing(editingId, false);
    let moved = 0;
    for (const note of board.notes) {
      const tpl = document.createElement('template');
      tpl.innerHTML = note.html;
      const done = [...tpl.content.querySelectorAll('.task > input[checked]')].map((i) => i.parentElement);
      if (!done.length) continue;
      const from = noteTitle(note);
      for (const row of done) {
        const text = row.textContent.replace(/​/g, '').trim() || 'Ohne Text';
        board.archive.unshift({ id: uid(), text, from, archivedAt: Date.now() });
        row.remove();
        moved++;
      }
      note.html = tpl.innerHTML;
    }
    if (!moved) return;
    renderBoard();
    renderArchive();
    markDirty();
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
      text.textContent = item.text;
      const meta = document.createElement('div');
      meta.className = 'arch-meta';
      meta.textContent = `${item.from ? `aus „${item.from}“ · ` : ''}${formatDate(item.archivedAt)}`;
      info.append(text, meta);

      const actions = document.createElement('div');
      actions.className = 'arch-actions';
      actions.append(
        button('Zurück aufs Board', () => restoreItem(item.id)),
        button('Löschen', () => deleteArchived(item.id), 'btn-ghost danger')
      );

      li.append(info, actions);
      archiveList.appendChild(li);
    }
  }

  function restoreItem(id) {
    const idx = board.archive.findIndex((a) => a.id === id);
    if (idx < 0) return;
    const [item] = board.archive.splice(idx, 1);
    const count = board.notes.length;
    const offset = (count % 8) * 28;
    const row = makeTaskRow(item.text);
    row.querySelector('input').toggleAttribute('checked', true);
    row.querySelector('input').checked = true;
    board.notes.push({
      id: uid(),
      x: 40 + offset,
      y: 40 + offset,
      w: 280,
      h: 160,
      color: 'hell',
      html: row.outerHTML,
    });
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
    document.querySelectorAll('.seg').forEach((a) => {
      a.classList.toggle('active', (a.dataset.view === 'archiv') === onArchive);
    });
    if (onArchive) renderArchive();
  }

  // ---------- Start ----------
  function normalize(raw) {
    const notes = Array.isArray(raw.notes) ? raw.notes : [];
    return {
      notes: notes.map((n) => ({
        id: String(n.id),
        x: Math.max(0, num(n.x, 40)),
        y: Math.max(0, num(n.y, 40)),
        w: Math.max(MIN_W, num(n.w, 280)),
        h: Math.max(MIN_H, num(n.h, 200)),
        color: COLORS.includes(n.color) ? n.color : 'hell',
        html: typeof n.html === 'string' ? n.html : '',
      })),
      archive: Array.isArray(raw.archive) ? raw.archive.filter((a) => a && typeof a.id === 'string') : [],
    };
  }

  async function init() {
    addBtn.addEventListener('click', addNote);
    archiveDoneBtn.addEventListener('click', archiveDone);
    window.addEventListener('hashchange', showView);
    window.addEventListener('beforeunload', () => {
      if (saveTimer) flushSave();
    });
    boardEl.addEventListener('pointerdown', (e) => {
      if (e.target === boardEl && editingId) setEditing(editingId, false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && editingId) setEditing(editingId, false);
    });

    showView();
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
      // Ohne geladene Daten nicht speichern, sonst würde das Board überschrieben.
      setStatus('Server nicht erreichbar – Daten werden nicht gespeichert');
    }
  }

  init();
})();
