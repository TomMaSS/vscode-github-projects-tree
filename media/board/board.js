/* Board webview UI. Renders BoardModel (IDs, never names) and talks to the
   extension host via postMessage. No inline style attributes (CSP). */
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const L = window.BoardLogic;
  const ICONS = window.OCTICONS || {};
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (n, cls = '') => ICONS[n] ? `<svg class="octicon ${cls}" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">${ICONS[n]}</svg>` : '';
  const NONE = '';
  const keyOf = optionId => optionId == null ? NONE : optionId;
  const optOfKey = key => key === NONE || key == null ? null : key;

  // ---------- state ----------
  const saved = vscode.getState() || {};
  let model = null, generation = 0, stale = false, loadError = null, unsynced = null;
  let viewNumber = saved.viewNumber;
  let filter = saved.filter || '';
  const hiddenCols = saved.hiddenCols || {};      // viewNumber -> [colKey]
  const cardFields = saved.cardFields || {};      // viewNumber -> [fieldId]
  const collapsedLanes = new Set(saved.collapsed || []);
  let selectedId = null;
  const pending = new Map();                      // opId -> {itemId, fieldId?}
  const fieldErrors = {};                         // fieldId -> message (side pane)
  let editingFieldId = null;
  let detailReq = '', detail = null;              // {itemId, detail?, error?}
  let opSeq = 0;

  function persist() {
    vscode.setState({ viewNumber, filter, hiddenCols, cardFields, collapsed: [...collapsedLanes] });
  }
  const ctx = () => ({ projectId: model.projectId, generation });
  const newOp = () => `op${++opSeq}-${Date.now()}`;
  const fieldById = id => model.fields.find(f => f.id === id);
  const itemById = id => model.items.find(i => i.id === id);
  const isPending = id => [...pending.values()].some(p => p.itemId === id);
  const boardViews = () => model.views.filter(v => v.layout === 'BOARD' && v.colFieldId);
  function currentView() {
    const bv = boardViews();
    return bv.find(v => v.number === viewNumber) || bv[0];
  }

  // ---------- static chrome ----------
  document.querySelectorAll('[data-ic]').forEach(el => { el.outerHTML = ic(el.dataset.ic); });
  $('#q').value = filter;

  function renderHeader() {
    $('#lockIc').innerHTML = model.public ? '' : ic('lock');
    $('#pTitle').textContent = model.title;
    const wf = $('#wfCount');
    wf.textContent = model.workflows ? String(model.workflows) : '';
    wf.hidden = !model.workflows;
    $('#statusBtn').dataset.gh = model.url;
    $('#insightsBtn').dataset.gh = `${model.url}/insights`;
    $('#workflowsBtn').dataset.gh = `${model.url}/workflows`;
    $('#moreBtn').dataset.gh = `${model.url}/settings`;
  }

  const TAB_ICON = { BOARD: 'project', TABLE: 'table', ROADMAP: 'project-roadmap' };
  function renderTabs() {
    const view = currentView();
    const parts = [];
    model.views.forEach((v, i) => {
      const active = view && v.number === view.number;
      const usable = v.layout === 'BOARD' && !!v.colFieldId;
      const prev = model.views[i - 1];
      if (i > 0 && !active && !(view && prev && prev.number === view.number)) { parts.push('<span class="tab-sep"></span>'); }
      const tip = usable ? '' : ` data-tip="${esc(v.name)}: ${v.layout === 'ROADMAP' ? 'Roadmap' : 'Table'} layout comes later — opens on GitHub"`;
      parts.push(`<button class="tab${active ? ' active' : ''}${usable ? '' : ' disabled'}" data-view="${v.number}"${tip}>${ic(TAB_ICON[v.layout] || 'table')}<span>${esc(v.name)}</span>${active ? `<span class="caret" data-viewmenu>${ic('triangle-down')}</span>` : ''}</button>`);
    });
    parts.push('<span class="tab-sep"></span>');
    parts.push(`<button class="tab newview" data-gh="${esc(model.url)}" data-tip="Opens on GitHub">${ic('plus')}<span>New view</span></button>`);
    $('#tabs').innerHTML = parts.join('');
  }

  function renderBanners() {
    const out = [];
    if (unsynced) { out.push(`<div class="banner warn">${ic('alert')}<span>${esc(unsynced)}</span><button class="btn" data-refresh>${ic('sync')}Refresh</button></div>`); }
    else if (stale) { out.push(`<div class="banner warn">${ic('alert')}<span>Showing last loaded data — refresh failed: ${esc(loadError)}</span><button class="btn" data-refresh>${ic('sync')}Refresh</button></div>`); }
    if (model && model.info) { out.push(`<div class="banner info">${ic('info')}<span>${esc(model.info)}</span></div>`); }
    $('#banners').innerHTML = out.join('');
  }

  // ---------- cards ----------
  function visibleFieldIds(view) { return cardFields[view.number] || view.visibleFieldIds; }
  function visibleFields(view) {
    return visibleFieldIds(view).map(fieldById).filter(Boolean);
  }

  function stateIcon(it) {
    if (it.type === 'DraftIssue') { return ic('issue-draft', 'st-draft'); }
    if (it.type === 'PullRequest') {
      if (it.state === 'merged') { return ic('git-merge', 'st-merged'); }
      if (it.state === 'closed') { return ic('git-pull-request-closed', 'st-prclosed'); }
      return it.isDraft ? ic('git-pull-request-draft', 'st-draft') : ic('git-pull-request', 'st-open');
    }
    if (it.state === 'closed') { return it.stateReason === 'NOT_PLANNED' ? ic('skip', 'st-closed') : ic('issue-closed', 'st-done'); }
    return ic('issue-opened', 'st-open');
  }

  function cardHtml(it, view) {
    const fields = visibleFields(view);
    const has = dt => fields.some(f => f.dataType === dt);
    const meta = [];
    for (const f of fields) {
      if (f.id === view.colFieldId || f.id === view.laneFieldId) { continue; }
      if (f.type === 'SINGLE_SELECT') {
        const optId = L.optionOf(it, f.id);
        const o = optId && (f.options || []).find(x => x.id === optId);
        if (o) { meta.push(`<span class="lbl opt ${L.colorClass(o.color)}">${esc(o.name)}</span>`); }
      } else if (f.type === 'NUMBER' || f.type === 'DATE') {
        const t = L.valueText(model, it, f);
        if (t !== null) { meta.push(`<span class="lbl num">${esc(f.name)}: ${esc(t)}</span>`); }
      }
    }
    if (has('LINKED_PULL_REQUESTS')) {
      for (const pr of it.prs) {
        const cls = pr.state === 'MERGED' ? ' merged' : pr.state === 'CLOSED' ? ' closed' : pr.isDraft ? ' draft' : '';
        const icn = pr.state === 'MERGED' ? 'git-merge' : pr.state === 'CLOSED' ? 'git-pull-request-closed' : pr.isDraft ? 'git-pull-request-draft' : 'git-pull-request';
        meta.push(`<span class="lbl pr${cls}">${ic(icn)}#${pr.number}</span>`);
      }
    }
    let progress = '';
    if (has('SUB_ISSUES_PROGRESS') && it.sub && it.sub.total) {
      const s = L.segments(it.sub.total, it.sub.completed);
      const segs = Array.from({ length: s.n }, (_, i) => `<span class="seg${i < s.on ? ' on' : ''}"></span>`).join('');
      progress = `<div class="progress"><span>${it.sub.completed} / ${it.sub.total}</span><div class="segs">${segs}</div><span>${it.sub.percent}%</span></div>`;
    }
    const avatars = has('ASSIGNEES') && it.assignees.length
      ? `<span class="avatars">${it.assignees.slice(0, 3).map(a => `<img src="${esc(a.avatar)}" alt="@${esc(a.login)}" data-tip="@${esc(a.login)}"/>`).join('')}</span>` : '';
    const ref = it.type === 'DraftIssue' ? 'Draft' : `${esc(it.repo || '')} #${it.number}`;
    const temp = it.id.startsWith('tmp-');
    const cls = `card${selectedId === it.id ? ' selected' : ''}${isPending(it.id) ? ' pending' : ''}`;
    return `<article class="${cls}" ${temp ? 'data-temp="1"' : 'draggable="true" tabindex="0"'} data-id="${esc(it.id)}">
      <div class="card-top">${stateIcon(it)}<span class="repo">${ref}</span>${avatars}</div>
      <div class="card-title">${esc(it.title)}</div>
      ${meta.length ? `<div class="card-meta">${meta.join('')}</div>` : ''}${progress}
    </article>`;
  }

  // ---------- board ----------
  function sums(view, items) {
    return visibleFields(view).filter(f => f.type === 'NUMBER').map(f => {
      const total = items.reduce((s, it) => { const v = it.values[f.id]; return s + (v && typeof v.number === 'number' ? v.number : 0); }, 0);
      return `<span class="est">${esc(f.name)}: ${Math.round(total * 100) / 100}</span>`;
    }).join('');
  }

  function colHead(view, c, items, withDesc) {
    const key = keyOf(c.optionId);
    return `<div class="col-h"><div class="col-h-row">
        <span class="dot ${L.colorClass(c.color)}"></span>
        <span class="col-name">${esc(c.name)}</span>
        <span class="counter">${items.length}</span>${sums(view, items)}
        <span class="col-acts"><button class="icon-btn" data-colmenu="${esc(key)}" data-tip="Column actions">${ic('kebab-horizontal')}</button><button class="icon-btn" data-additem="${esc(key)}" data-tip="Add item">${ic('plus')}</button></span>
      </div>${withDesc ? `<div class="col-desc">${esc(c.description || '')}</div>` : ''}</div>`;
  }

  function columns(view) {
    const hidden = new Set(hiddenCols[view.number] || []);
    return L.groupsOf(model, view.colFieldId, model.items).filter(c => !hidden.has(keyOf(c.optionId)));
  }

  function renderBoard() {
    const wrap = $('#boardWrap');
    if (!model) { wrap.innerHTML = `<div class="empty-board">${loadError ? esc(loadError) : 'Loading…'}</div>`; return; }
    if (model.emptyReason) { wrap.innerHTML = `<div class="empty-board">${esc(model.emptyReason)}<br/><button class="btn" data-gh="${esc(model.url)}">${ic('link-external')}Open on GitHub</button></div>`; return; }
    const view = currentView();
    const scroll = { x: wrap.scrollLeft, y: wrap.scrollTop };
    const items = L.filterItems(model, filter);
    const cols = columns(view);
    const inCol = (it, c) => L.optionOf(it, view.colFieldId) === c.optionId;
    if (!view.laneFieldId) {
      wrap.innerHTML = `<div class="board">${cols.map(c => {
        const list = items.filter(it => inCol(it, c));
        const key = esc(keyOf(c.optionId));
        const body = list.length ? list.map(it => cardHtml(it, view)).join('') : `<button class="add-item" data-additem="${key}">${ic('plus')}Add item</button>`;
        return `<section class="col" data-colsec="${key}">${colHead(view, c, list, true)}<div class="col-body" data-col="${key}">${body}</div>${list.length ? `<div class="col-foot"><button class="add-item" data-additem="${key}">${ic('plus')}Add item</button></div>` : ''}</section>`;
      }).join('')}<button class="btn btn-icon add-col" data-gh="${esc(model.url)}" data-tip="Add column — opens on GitHub">${ic('plus')}</button></div>`;
    } else {
      const lanes = L.groupsOf(model, view.laneFieldId, model.items);
      wrap.innerHTML = `<div class="lanes"><div class="lane-heads">${cols.map(c => `<section class="col">${colHead(view, c, items.filter(it => inCol(it, c)), false)}</section>`).join('')}</div>
        ${lanes.map(l => {
          const laneItems = items.filter(it => L.optionOf(it, view.laneFieldId) === l.optionId);
          if (!laneItems.length) { return ''; }
          const lk = keyOf(l.optionId);
          const ck = `${view.number}:${lk}`;
          const collapsed = collapsedLanes.has(ck);
          return `<div class="lane${collapsed ? ' collapsed' : ''}">
            <div class="lane-h" data-togglelane="${esc(ck)}"><span class="chev">${ic(collapsed ? 'chevron-right' : 'chevron-down')}</span>
              <span class="dot ${L.colorClass(l.color)}"></span><b>${esc(l.name)}</b><span class="counter">${laneItems.length}</span>${sums(view, laneItems)}</div>
            <div class="lane-row">${cols.map(c => `<div class="cell col-body" data-col="${esc(keyOf(c.optionId))}" data-lane="${esc(lk)}">${laneItems.filter(it => inCol(it, c)).map(it => cardHtml(it, view)).join('')}</div>`).join('')}</div>
          </div>`;
        }).join('')}</div>`;
    }
    wrap.scrollLeft = scroll.x; wrap.scrollTop = scroll.y;
    $('#finput').classList.toggle('has-value', !!filter);
  }

  function renderAll() {
    if (!model) { renderBoard(); return; }
    if (viewNumber === undefined || !boardViews().some(v => v.number === viewNumber)) {
      const v = boardViews()[0]; viewNumber = v ? v.number : undefined;
    }
    renderHeader(); renderTabs(); renderBanners(); renderBoard();
    if (selectedId) { if (itemById(selectedId)) { renderPane(); } else { closePane(); } }
  }

  // ---------- menus ----------
  const menu = $('#menu'); let menuAnchor = null;
  function closeMenu() { menu.hidden = true; menuAnchor = null; }
  function openMenu(anchor, html, onPick) {
    if (menuAnchor === anchor && !menu.hidden) { closeMenu(); return; }
    menuAnchor = anchor; menu.innerHTML = html; menu.hidden = false;
    const r = anchor.getBoundingClientRect();
    let left = r.left; const w = menu.offsetWidth;
    if (left + w > innerWidth - 8) { left = r.right - w; }
    menu.style.left = Math.max(8, left) + 'px';
    const top = r.bottom + 4; menu.style.top = top + 'px'; menu.style.maxHeight = (innerHeight - top - 12) + 'px';
    menu.onclick = e => { const b = e.target.closest('.mi'); if (!b || b.classList.contains('disabled')) { return; } closeMenu(); onPick(b.dataset); };
    const first = menu.querySelector('.mi.on') || menu.querySelector('.mi:not(.disabled)');
    if (first) { first.focus(); }
  }
  const mi = (label, data, o = {}) =>
    `<button class="mi${o.on ? ' on' : ''}${o.disabled ? ' disabled' : ''}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}><span class="check">${ic('check')}</span>${o.icon || ''}<span>${esc(label)}</span>${o.sub ? `<span class="sub">${esc(o.sub)}</span>` : ''}</button>`;

  // ---------- side pane ----------
  function openPane(id) {
    const it = itemById(id); if (!it || id.startsWith('tmp-')) { return; }
    if (selectedId !== id) { editingFieldId = null; Object.keys(fieldErrors).forEach(k => delete fieldErrors[k]); }
    selectedId = id;
    if (!detail || detail.itemId !== id) {
      detail = { itemId: id };
      detailReq = 'd' + Date.now() + Math.random().toString(36).slice(2, 6);
      vscode.postMessage({ type: 'detail', reqId: detailReq, ctx: ctx(), itemId: id });
    }
    renderBoard(); renderPane();
    $('#pane').classList.add('open'); $('#scrim').classList.add('open'); $('#pane').setAttribute('aria-hidden', 'false');
  }
  function closePane() {
    $('#pane').classList.remove('open'); $('#scrim').classList.remove('open'); $('#pane').setAttribute('aria-hidden', 'true');
    selectedId = null; editingFieldId = null; renderBoard();
  }

  function fieldRow(it, f) {
    const icn = f.type === 'SINGLE_SELECT' ? 'single-select' : f.type === 'NUMBER' ? 'number' : f.type === 'DATE' ? 'calendar' : 'typography';
    const err = fieldErrors[f.id] ? `<div class="sf-err">${esc(fieldErrors[f.id])}</div>` : '';
    const head = `<div class="sf-name">${ic(icn)}${esc(f.name)}</div>`;
    const t = L.valueText(model, it, f);
    if (f.type === 'TEXT') {
      return `<div class="sf">${head}<div class="sf-val ro">${t !== null ? esc(t) : '<span class="empty">Empty</span>'}</div>${err}</div>`;
    }
    if (editingFieldId === f.id && (f.type === 'NUMBER' || f.type === 'DATE')) {
      const input = f.type === 'NUMBER'
        ? `<input id="editInput" type="text" inputmode="decimal" value="${t !== null ? esc(t) : ''}" placeholder="Enter number"/>`
        : `<input id="editInput" type="date" value="${t !== null ? esc(t) : ''}"/>`;
      return `<div class="sf">${head}<div class="sf-edit" data-editing="${esc(f.id)}">${input}<button class="btn" data-save>Save</button><button class="btn" data-clear>Clear</button><button class="icon-btn" data-cancel data-tip="Cancel (Esc)">${ic('x')}</button></div>${err}</div>`;
    }
    let val;
    if (f.type === 'SINGLE_SELECT') {
      const optId = L.optionOf(it, f.id);
      const o = optId && (f.options || []).find(x => x.id === optId);
      val = o ? `<span class="lbl opt ${L.colorClass(o.color)}">${esc(o.name)}</span>` : '<span class="empty">Choose an option</span>';
    } else {
      val = t !== null ? esc(t) : `<span class="empty">${f.type === 'DATE' ? 'Pick a date' : 'Enter number'}</span>`;
    }
    return `<div class="sf">${head}<div class="sf-val" data-editfield="${esc(f.id)}">${val}</div>${err}</div>`;
  }

  function renderPane() {
    const it = itemById(selectedId); if (!it) { return; }
    const stateCls = it.type === 'DraftIssue' ? 'draft' : it.state === 'merged' ? 'done' : it.state === 'closed' ? (it.stateReason === 'NOT_PLANNED' ? 'closed' : 'done') : 'open';
    const stateLabel = { draft: 'Draft', closed: 'Closed', done: it.state === 'merged' ? 'Merged' : 'Closed', open: 'Open' }[stateCls];
    const stateIc = { draft: 'issue-draft', closed: 'skip', done: it.type === 'PullRequest' ? 'git-merge' : 'issue-closed', open: it.type === 'PullRequest' ? 'git-pull-request' : 'issue-opened' }[stateCls];
    const editable = model.fields.filter(f => ['SINGLE_SELECT', 'NUMBER', 'DATE', 'TEXT'].includes(f.type));
    const assignees = it.assignees.length ? it.assignees.map(a => `<img src="${esc(a.avatar)}" alt=""/>${esc(a.login)}`).join(' ') : '<span class="empty">No one assigned</span>';
    let body;
    if (!detail || detail.itemId !== it.id || (!detail.detail && !detail.error)) { body = '<div class="loading">Loading…</div>'; }
    else if (detail.error) { body = `<div class="markdown-body"><p class="muted">Failed to load details: ${esc(detail.error)}</p></div>`; }
    else {
      const d = detail.detail;
      const comments = (d.comments || []).map(c => `<div class="comment-box"><div class="comment-hd"><b>${esc(c.author)}</b> commented ${esc((c.createdAt || '').slice(0, 10))}</div><div class="markdown-body">${c.bodyHtml || '<p class="muted"><em>Empty</em></p>'}</div></div>`).join('');
      body = `<div class="comment-box"><div class="comment-hd"><b>${esc(d.author || '')}</b>${d.author ? ' opened this' : 'Description'}</div><div class="markdown-body">${d.bodyHtml || '<p class="muted"><em>No description provided.</em></p>'}</div></div>${comments ? `<div class="comments">${comments}</div>` : ''}`;
    }
    $('#pane').innerHTML = `
      <div class="pane-top">${stateIcon(it)}<span>${it.type === 'DraftIssue' ? 'Draft issue' : esc(it.repo || '') + ' #' + it.number}</span><span class="spacer"></span>
        ${it.url ? `<button class="btn btn-invisible" data-openurl="${esc(it.url)}">${ic('link-external')}Open on GitHub</button>` : ''}
        <button class="icon-btn" id="paneClose" data-tip="Close panel (Esc)">${ic('x')}</button></div>
      <div class="pane-scroll">
        <div class="pane-head"><h2>${esc(it.title)} ${it.number ? `<span class="num">#${it.number}</span>` : ''}</h2>
          <span class="state-badge ${stateCls}">${ic(stateIc)}${stateLabel}</span></div>
        <div class="pane-grid"><div>${body}</div>
          <div class="side-fields">
            <div class="sf"><div class="sf-name">${ic('person')}Assignees</div><div class="sf-val ro">${assignees}</div></div>
            ${editable.map(f => fieldRow(it, f)).join('')}
          </div></div>
      </div>`;
    const inp = $('#editInput'); if (inp) { inp.focus(); if (inp.select) { inp.select(); } }
  }

  // ---------- writes (optimistic) ----------
  function sendSetField(it, f, value) {
    if (value === null) { delete it.values[f.id]; } else { it.values[f.id] = value; }
    const opId = newOp();
    pending.set(opId, { itemId: it.id, fieldId: f.id });
    delete fieldErrors[f.id];
    vscode.postMessage({ type: 'setField', opId, ctx: ctx(), itemId: it.id, fieldId: f.id, value });
    renderBoard(); if (selectedId === it.id) { renderPane(); }
  }

  function saveEdit() {
    const f = fieldById(editingFieldId); const it = itemById(selectedId); const inp = $('#editInput');
    if (!f || !it || !inp) { return; }
    let value;
    if (f.type === 'NUMBER') {
      const r = L.parseNumber(inp.value);
      if (!r.ok) { fieldErrors[f.id] = r.error; renderPane(); return; }
      value = { number: r.value };
    } else {
      if (!L.isValidDate(inp.value)) { fieldErrors[f.id] = 'Pick a valid date or use Clear'; renderPane(); return; }
      value = { date: inp.value };
    }
    editingFieldId = null;
    sendSetField(it, f, value);
  }

  function addItemInline(container, colKey) {
    if (container.querySelector('.newinput')) { container.querySelector('.newinput').focus(); return; }
    const body = container.classList.contains('col-body') ? container : container.querySelector('.col-body');
    const box = document.createElement('div'); box.className = 'card';
    box.innerHTML = '<input class="newinput" placeholder="Start typing to create a draft, Enter to add"/>';
    body.appendChild(box); const input = box.querySelector('input'); input.focus(); body.scrollTop = body.scrollHeight;
    input.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') { box.remove(); }
      if (ev.key === 'Enter' && input.value.trim()) {
        const view = currentView(); const title = input.value.trim().slice(0, 256);
        const laneKey = body.dataset.lane;
        const opId = newOp(); const tmpId = 'tmp-' + opId;
        const values = {};
        const colOpt = optOfKey(colKey); if (colOpt) { values[view.colFieldId] = { optionId: colOpt }; }
        const laneOpt = view.laneFieldId ? optOfKey(laneKey) : null; if (laneOpt) { values[view.laneFieldId] = { optionId: laneOpt }; }
        model.items.push({ id: tmpId, type: 'DraftIssue', title, state: 'open', isDraft: false, assignees: [], prs: [], values });
        pending.set(opId, { itemId: tmpId });
        vscode.postMessage({ type: 'addDraft', opId, ctx: ctx(), title, viewNumber: view.number, colFieldId: view.colFieldId, colOptionId: colOpt, laneFieldId: view.laneFieldId, laneOptionId: laneOpt });
        renderBoard();
      }
    });
    input.addEventListener('blur', () => setTimeout(() => { if (box.isConnected && !input.value) { box.remove(); } }, 150));
  }

  // ---------- toast / tooltip ----------
  function toast(msg, err) {
    $('#toastMsg').textContent = msg;
    const t = $('#toast'); t.classList.toggle('err', !!err);
    $('#toastIc').innerHTML = ic(err ? 'alert' : 'check');
    t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), err ? 6000 : 2400);
  }
  const tip = $('#tip');
  document.addEventListener('mouseover', e => {
    const el = e.target.closest('[data-tip]'); if (!el) { tip.hidden = true; return; }
    tip.textContent = el.dataset.tip; tip.hidden = false;
    const r = el.getBoundingClientRect();
    tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2)) + 'px';
    tip.style.top = (r.bottom + 6) + 'px';
  });

  // ---------- events ----------
  document.addEventListener('click', e => {
    const t = e.target;
    if (menu.contains(t)) { return; }
    if (!model) { return; }
    const link = t.closest('.markdown-body a[href]');
    if (link && /^https:\/\/github\.com\//.test(link.getAttribute('href'))) { e.preventDefault(); vscode.postMessage({ type: 'openUrl', url: link.getAttribute('href') }); return; }
    if (t.closest('#pTitle') || t.closest('#titleCaret')) { e.stopPropagation(); vscode.postMessage({ type: 'projects' }); return; }
    if (t.closest('[data-refresh]') || t.closest('#refreshBtn')) { vscode.postMessage({ type: 'refresh' }); return; }
    const viewMenu = t.closest('[data-viewmenu]');
    if (viewMenu) {
      e.stopPropagation(); const v = currentView();
      const col = fieldById(v.colFieldId), lane = v.laneFieldId && fieldById(v.laneFieldId);
      openMenu(viewMenu, `<div class="menu-title">View: ${esc(v.name)}</div>${mi('Layout: Board', { x: 1 }, { on: true })}${mi('Column by: ' + (col ? col.name : '—'), { x: 2 }, { disabled: true })}${lane ? mi('Swimlanes: ' + lane.name, { x: 3 }, { disabled: true }) : ''}${v.synthetic ? '' : '<div class="menu-sep"></div>' + mi('Open view on GitHub', { gh: `${model.url}/views/${v.number}` })}`,
        d => { if (d.gh) { vscode.postMessage({ type: 'openUrl', url: d.gh }); } });
      return;
    }
    const tab = t.closest('.tab[data-view]');
    if (tab) {
      const v = model.views.find(x => String(x.number) === tab.dataset.view);
      if (!v) { return; }
      if (v.layout !== 'BOARD' || !v.colFieldId) { vscode.postMessage({ type: 'openUrl', url: `${model.url}/views/${v.number}` }); return; }
      viewNumber = v.number; persist(); closeMenu(); renderTabs(); renderBoard(); return;
    }
    const gh = t.closest('[data-gh]'); if (gh) { vscode.postMessage({ type: 'openUrl', url: gh.dataset.gh }); return; }
    if (t.closest('#viewBtn')) {
      e.stopPropagation(); const v = currentView(); const on = new Set(visibleFieldIds(v));
      const choices = model.fields.filter(f => ['ASSIGNEES', 'LINKED_PULL_REQUESTS', 'SUB_ISSUES_PROGRESS'].includes(f.dataType) || ['SINGLE_SELECT', 'NUMBER', 'DATE'].includes(f.type));
      openMenu($('#viewBtn'), `<div class="menu-title">Fields on cards</div>${choices.map(f => mi(f.name, { field: f.id }, { on: on.has(f.id) })).join('')}${cardFields[v.number] ? '<div class="menu-sep"></div>' + mi('Reset to view settings', { reset: 1 }) : ''}`,
        d => {
          if (d.reset) { delete cardFields[v.number]; }
          else { const cur = new Set(visibleFieldIds(v)); cur.has(d.field) ? cur.delete(d.field) : cur.add(d.field); cardFields[v.number] = [...cur]; }
          persist(); renderBoard();
        });
      return;
    }
    const cm = t.closest('[data-colmenu]');
    if (cm) {
      e.stopPropagation(); const v = currentView(); const key = cm.dataset.colmenu;
      const hidden = hiddenCols[v.number] || [];
      openMenu(cm, `${mi('Hide from view', { hide: key })}${hidden.length ? mi(`Show hidden columns (${hidden.length})`, { showall: 1 }) : ''}${mi('Set limit', { x: 1 }, { disabled: true, sub: 'GitHub only' })}`,
        d => {
          if (d.showall) { delete hiddenCols[v.number]; }
          else if (d.hide !== undefined) { hiddenCols[v.number] = [...new Set([...(hiddenCols[v.number] || []), d.hide])]; }
          persist(); renderBoard();
        });
      return;
    }
    const add = t.closest('[data-additem]');
    if (add) {
      const sec = add.closest('.col, .cell');
      let body = sec && (sec.classList.contains('col-body') ? sec : sec.querySelector('.col-body'));
      // Swimlane header "+": add into the first visible lane cell of that column.
      if (!body) { body = [...document.querySelectorAll('.lane:not(.collapsed) .cell')].find(c => c.dataset.col === add.dataset.additem); }
      if (!body) { toast('Expand a swimlane to add an item to this column', true); return; }
      addItemInline(body, add.dataset.additem); return;
    }
    const lane = t.closest('[data-togglelane]'); if (lane) { const k = lane.dataset.togglelane; collapsedLanes.has(k) ? collapsedLanes.delete(k) : collapsedLanes.add(k); persist(); renderBoard(); return; }
    if (t.closest('#paneClose') || t.closest('#scrim')) { closePane(); return; }
    const ou = t.closest('[data-openurl]'); if (ou) { vscode.postMessage({ type: 'openUrl', url: ou.dataset.openurl }); return; }
    if (t.closest('[data-save]')) { saveEdit(); return; }
    if (t.closest('[data-clear]')) { const f = fieldById(editingFieldId); const it = itemById(selectedId); editingFieldId = null; if (f && it) { sendSetField(it, f, null); } return; }
    if (t.closest('[data-cancel]')) { editingFieldId = null; renderPane(); return; }
    const ef = t.closest('[data-editfield]');
    if (ef) {
      e.stopPropagation(); const f = fieldById(ef.dataset.editfield); const it = itemById(selectedId);
      if (!f || !it) { return; }
      if (f.type === 'NUMBER' || f.type === 'DATE') { editingFieldId = f.id; delete fieldErrors[f.id]; renderPane(); return; }
      const cur = L.optionOf(it, f.id);
      openMenu(ef, `<div class="menu-title">${esc(f.name)}</div>${(f.options || []).map(o => mi(o.name, { opt: o.id }, { on: cur === o.id, icon: `<span class="dot sm ${L.colorClass(o.color)}"></span>` })).join('')}<div class="menu-sep"></div>${mi('Clear', { clear: 1 }, { disabled: cur === null })}`,
        d => { if (d.clear) { sendSetField(it, f, null); } else if (d.opt !== cur) { sendSetField(it, f, { optionId: d.opt }); } });
      return;
    }
    const card = t.closest('.card[data-id]'); if (card && !card.dataset.temp) { closeMenu(); openPane(card.dataset.id); return; }
    closeMenu();
  });

  document.addEventListener('keydown', e => {
    if (e.target && e.target.id === 'editInput') {
      if (e.key === 'Enter') { e.preventDefault(); saveEdit(); }
      if (e.key === 'Escape') { e.preventDefault(); editingFieldId = null; renderPane(); }
      return;
    }
    if (e.key === 'Escape') { if (!menu.hidden) { closeMenu(); } else if ($('#pane').classList.contains('open')) { closePane(); } }
    if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('card') && e.target.dataset.id) { openPane(e.target.dataset.id); }
    if (!menu.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const all = [...menu.querySelectorAll('.mi:not(.disabled)')]; const i = all.indexOf(document.activeElement);
      const next = all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]; if (next) { next.focus(); }
      e.preventDefault();
    }
  });

  let qTimer;
  $('#q').addEventListener('input', e => { clearTimeout(qTimer); qTimer = setTimeout(() => { filter = e.target.value; persist(); renderBoard(); }, 120); });
  $('#qClear').addEventListener('click', () => { $('#q').value = ''; filter = ''; persist(); renderBoard(); $('#q').focus(); });

  // ---------- drag & drop ----------
  let dragId = null; const line = document.createElement('div'); line.className = 'drop-line';
  document.addEventListener('dragstart', e => {
    const c = e.target.closest && e.target.closest('.card[data-id]'); if (!c || c.dataset.temp) { return; }
    dragId = c.dataset.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId);
    requestAnimationFrame(() => c.classList.add('dragging')); tip.hidden = true;
  });
  document.addEventListener('dragend', () => { dragId = null; line.remove(); document.querySelectorAll('.dragging,.drop-target').forEach(x => x.classList.remove('dragging', 'drop-target')); });
  document.addEventListener('dragover', e => {
    if (!dragId) { return; }
    const body = (e.target.closest && e.target.closest('.col-body')) || (e.target.closest && e.target.closest('.col') && e.target.closest('.col').querySelector('.col-body'));
    if (!body || body.dataset.col === undefined) { return; }
    e.preventDefault();
    const target = body.closest('.col') || body;
    document.querySelectorAll('.drop-target').forEach(x => { if (x !== target) { x.classList.remove('drop-target'); } });
    target.classList.add('drop-target');
    const cards = [...body.querySelectorAll('.card[data-id]:not(.dragging)')];
    const after = cards.find(c => { const r = c.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    if (after) { body.insertBefore(line, after); } else { body.appendChild(line); }
  });
  document.addEventListener('drop', e => {
    if (!dragId || !line.isConnected) { return; }
    e.preventDefault();
    const body = line.parentElement; const view = currentView(); const it = itemById(dragId);
    const id = dragId;
    let next = line.nextElementSibling;
    while (next && (!next.dataset || !next.dataset.id || next.dataset.id === id)) { next = next.nextElementSibling; }
    const cellIds = [...body.querySelectorAll('.card[data-id]')].filter(c => !c.dataset.temp).map(c => c.dataset.id);
    line.remove(); dragId = null;
    if (!it) { return; }
    const r = L.computeDrop(cellIds, id, next ? next.dataset.id : null);
    const colOpt = optOfKey(body.dataset.col);
    const laneOpt = view.laneFieldId ? optOfKey(body.dataset.lane) : undefined;
    const colChanged = L.optionOf(it, view.colFieldId) !== colOpt;
    const laneChanged = view.laneFieldId ? L.optionOf(it, view.laneFieldId) !== laneOpt : false;
    if (!colChanged && !laneChanged && !r.positionChange) { renderBoard(); return; }
    if (colChanged) { if (colOpt === null) { delete it.values[view.colFieldId]; } else { it.values[view.colFieldId] = { optionId: colOpt }; } }
    if (laneChanged) { if (laneOpt === null) { delete it.values[view.laneFieldId]; } else { it.values[view.laneFieldId] = { optionId: laneOpt }; } }
    if (r.positionChange) { model.items = L.applyPosition(model.items, id, r.afterId); }
    const opId = newOp(); pending.set(opId, { itemId: id });
    vscode.postMessage({ type: 'move', opId, ctx: ctx(), itemId: id, viewNumber: view.number, colFieldId: view.colFieldId, colOptionId: colOpt, laneFieldId: view.laneFieldId, laneOptionId: view.laneFieldId ? laneOpt : undefined, afterId: r.afterId, positionChange: r.positionChange });
    renderBoard();
  });

  // ---------- render ack (used by tests; also re-sent on theme change) ----------
  function postRendered() {
    vscode.postMessage({
      type: 'rendered', generation, projectId: model && model.projectId,
      columns: document.querySelectorAll('.col[data-colsec], .lane-heads .col').length,
      cards: document.querySelectorAll('.card[data-id]').length,
      theme: document.body.className,
      view: model ? (currentView() || {}).number : undefined
    });
  }
  new MutationObserver(() => postRendered()).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // ---------- host messages ----------
  window.addEventListener('message', ev => {
    const msg = ev.data || {};
    switch (msg.type) {
      case 'data': {
        const projectChanged = !model || !msg.model || model.projectId !== msg.model.projectId;
        model = msg.model || null; generation = msg.generation; stale = !!msg.stale; loadError = msg.error || null; unsynced = null;
        if (projectChanged) { selectedId = null; detail = null; editingFieldId = null; closeMenu(); $('#pane').classList.remove('open'); $('#scrim').classList.remove('open'); }
        renderAll();
        postRendered();
        break;
      }
      case 'opResult': {
        const p = pending.get(msg.opId); pending.delete(msg.opId);
        if (msg.status === 'ok') { toast(msg.message); }
        else {
          toast(msg.message, true);
          if (p && p.fieldId) { fieldErrors[p.fieldId] = msg.message; }
        }
        if (model) { renderBoard(); if (selectedId) { renderPane(); } }
        break;
      }
      case 'unsynced': unsynced = msg.message; if (model) { renderBanners(); } break;
      case 'selectView':
        // From the sidebar view chips. Kept even before data arrives; renderAll validates it.
        viewNumber = msg.number; persist();
        if (model) { closeMenu(); renderTabs(); renderBoard(); postRendered(); }
        break;
      case 'detail':
        if (msg.reqId !== detailReq || !detail || detail.itemId !== msg.itemId) { break; }
        detail = { itemId: msg.itemId, detail: msg.detail, error: msg.error };
        if (selectedId === msg.itemId) { renderPane(); }
        break;
      case 'projects': {
        if (msg.error) { toast(msg.error, true); break; }
        const anchor = $('#pTitle');
        openMenu(anchor, `<div class="menu-title">Switch project</div>${(msg.projects || []).map(p => mi(p.title, { num: p.number }, { on: model && p.number === model.number, sub: '#' + p.number })).join('')}`,
          d => { const n = Number(d.num); if (model && n !== model.number) { vscode.postMessage({ type: 'pickProject', number: n }); } });
        break;
      }
    }
  });

  renderBoard();
  vscode.postMessage({ type: 'ready' });
})();
