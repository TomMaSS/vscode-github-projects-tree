// Sidebar "Project" section. Renders the HomeState posted by the extension.
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const root = document.getElementById('root');
  const icon = document.body.dataset.icon;
  const OC = window.OCTICONS || {};
  const oc = (n, cls) => `<svg class="oc ${cls || ''}" viewBox="0 0 16 16" aria-hidden="true">${OC[n] || ''}</svg>`;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const layoutIcon = l => l === 'TABLE' ? 'table' : l === 'ROADMAP' ? 'project-roadmap' : 'project';

  function step(n, state, title, desc, button) {
    const num = state === 'done' ? oc('check') : n;
    return `<div class="step ${state}"><span class="num">${num}</span><div>
      <div class="st">${esc(title)}</div><div class="sd">${esc(desc)}</div>${button || ''}</div></div>`;
  }

  function welcome(s) {
    const signedIn = s.step !== 'signin';
    return `<section class="welcome">
      <div class="logo"><img src="${esc(icon)}" alt=""><div><h3>Projects Board for GitHub</h3>
        <p>Your GitHub Projects board, inside the editor.</p></div></div>
      ${step(1, 'done', 'Install', 'Done — you’re here.')}
      ${step(2, signedIn ? 'done' : 'now', 'Sign in with GitHub', 'To read your projects and save changes back.',
        signedIn ? '' : `<button class="big" data-act="signIn">${oc('person')} Sign in with GitHub</button>`)}
      ${step(3, signedIn ? 'now' : 'todo', 'Choose a project', 'Yours or your organizations’. The board opens right after.',
        signedIn ? `<button class="big" data-act="pick">${oc('project')} Choose project</button>` : '')}
    </section>`;
  }

  function project(s) {
    const p = s.project;
    const title = p ? esc(p.title) : (s.loading ? 'Loading…' : 'Project');
    const owner = p && p.owner ? `<span class="po">${esc(p.owner)}</span>` : '';
    const err = s.error ? `<div class="err">${oc('alert')} ${esc(s.error)} <a href="#" data-act="refresh">Retry</a></div>` : '';
    const views = s.views.length ? `<div class="views">${s.views.map(v => v.board
      ? `<button class="chip" data-act="view" data-view="${v.number}" title="Open this view on the board">${oc(layoutIcon(v.layout))}${esc(v.name)}</button>`
      : `<button class="chip dim" data-act="url" data-url="${esc(v.url)}" title="Opens on GitHub">${oc(layoutIcon(v.layout))}${esc(v.name)}${oc('link-external', 'ext')}</button>`).join('')}</div>` : '';
    return `<section class="proj">
      <button class="picker" data-act="pick" title="Switch project">${oc('project')}<span class="pt">${title}</span>${owner}<span class="tri">${oc('triangle-down')}</span></button>
      <button class="big" data-act="openBoard" ${p ? '' : 'disabled'}>${oc('project')} Open board</button>
      ${views}${err}
    </section>`;
  }

  function render(s) {
    root.innerHTML = s.step === 'project' ? project(s) : welcome(s);
  }

  root.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) { return; }
    e.preventDefault();
    const act = el.dataset.act;
    if (act === 'view') { vscode.postMessage({ type: 'openBoard', view: Number(el.dataset.view) }); }
    else if (act === 'url') { vscode.postMessage({ type: 'openUrl', url: el.dataset.url }); }
    else { vscode.postMessage({ type: act }); }
  });

  window.addEventListener('message', ev => {
    const msg = ev.data || {};
    if (msg.type === 'state') { render(msg.state); }
  });

  render({ step: 'project', loading: true, views: [] });
  vscode.postMessage({ type: 'ready' });
})();
