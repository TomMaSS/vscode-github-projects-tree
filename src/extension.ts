import * as vscode from 'vscode';
import {
  ProjectData,
  ProjectItem,
  ProjectRef,
  OwnerRef,
  OwnedProjectRef,
  getToken,
  getViewerLogin,
  isSignedIn,
  listAccessibleProjects,
  listProjects,
  loadProject,
  setSelect,
  addDraftIssue,
  fetchItemDetail
} from './github';
import { resolveGroupBy } from './board';
import { HomeViewProvider } from './homeView';
import { MyTasksProvider } from './myTasksView';
import { BoardPanel, BoardSource, githubBoardApi } from './boardPanel';
import type { BoardApi } from './boardController';

const GROUP_ASSIGNEE = '__assignee__';
const NO_VALUE = (field: string) => `No ${field}`;
const UNASSIGNED = 'Unassigned';

const KEY_ACTIVE = 'ghProjects.activeNumber';
const KEY_OWNER = 'ghProjects.activeOwner';
const KEY_GROUP = 'ghProjects.groupBy';

export type TreeNode =
  | { kind: 'selector' }
  | { kind: 'column'; name: string }
  | { kind: 'item'; item: ProjectItem };

interface Config {
  owner: string;
  projectNumber: number;
  ownerType: string;
}

function readConfig(): Config {
  const cfg = vscode.workspace.getConfiguration('ghProjects');
  return {
    owner: (cfg.get<string>('owner', '') || '').trim(),
    projectNumber: cfg.get<number>('projectNumber', 0),
    ownerType: cfg.get<string>('ownerType', 'user')
  };
}

export type ProjectLoader = (projectNumber: number, owner?: OwnerRef) => Promise<ProjectData>;

let viewerLogin: string | undefined;

/** Owner to use: the configured one, else the one picked in the switcher, else the signed-in user. */
async function resolveOwner(token: string, picked?: OwnerRef): Promise<OwnerRef> {
  if (picked) { return picked; }
  if (!viewerLogin) { viewerLogin = await getViewerLogin(token); }
  return { login: viewerLogin, type: 'user' };
}

export interface LoadResult { ok: boolean; generation?: number; error?: string; superseded?: boolean; notYet?: boolean; }

export interface LoadOptions {
  force?: boolean;
  /** Publish only if the fetched data satisfies this (read-after-write check). */
  accept?: (data: ProjectData) => boolean;
}

export interface LoadEvent { data?: ProjectData; generation: number; stale: boolean; error?: string; }

const defaultLoader: ProjectLoader = async (projectNumber: number, owner?: OwnerRef) => {
  const token = await getToken();
  const o = await resolveOwner(token, owner);
  return loadProject(token, o.login, projectNumber, o.type);
};

/** No project chosen yet (fresh install with no `projectNumber` setting). */
export const NO_PROJECT = 'Select a project to start';

export class ProjectsProvider implements vscode.TreeDataProvider<TreeNode> {
  private _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private data?: ProjectData;
  private filter = '';

  // Load freshness: every request gets a sequence number and the project
  // number it was issued for. Only the latest request for the currently
  // active project may publish its result.
  private seq = 0;
  private inflight?: { seq: number; key: string; promise: Promise<LoadResult> };
  private dataKey?: string;
  private generation = 0;
  private lastError?: string;

  private _onDidLoad = new vscode.EventEmitter<LoadEvent>();
  readonly onDidLoad = this._onDidLoad.event;

  constructor(
    private readonly state: vscode.Memento,
    private view?: vscode.TreeView<TreeNode>,
    private readonly loader: ProjectLoader = defaultLoader
  ) {}

  setView(view: vscode.TreeView<TreeNode>): void {
    this.view = view;
  }

  getData(): ProjectData | undefined {
    return this.data;
  }

  /** Current snapshot for the board: data, generation and staleness. */
  snapshot(): LoadEvent {
    return {
      data: this.data,
      generation: this.generation,
      stale: !!this.lastError && !!this.data,
      error: this.lastError
    };
  }

  getGroupBy(): string {
    const saved = this.state.get<string>(KEY_GROUP);
    if (!this.data) { return saved || ''; }
    return resolveGroupBy(this.data, saved);
  }

  async setGroupBy(value: string): Promise<void> {
    await this.state.update(KEY_GROUP, value);
    this._onDidChangeTreeData.fire();
  }

  setFilter(text: string): void {
    this.filter = text.trim().toLowerCase();
    this._onDidChangeTreeData.fire();
    if (this.view) {
      this.view.message = this.filter ? `Filter: "${this.filter}"` : undefined;
    }
  }

  activeNumber(): number {
    const saved = this.state.get<number>(KEY_ACTIVE);
    return typeof saved === 'number' ? saved : readConfig().projectNumber;
  }

  hasProject(): boolean { return this.activeNumber() > 0; }

  isLoading(): boolean { return !!this.inflight; }

  /** Owner of the active project; undefined means the signed-in user. */
  activeOwner(): OwnerRef | undefined {
    const cfg = readConfig();
    if (cfg.owner) { return { login: cfg.owner, type: cfg.ownerType === 'org' ? 'org' : 'user' }; }
    return this.state.get<OwnerRef>(KEY_OWNER);
  }

  private activeKey(): string {
    const o = this.activeOwner();
    return `${o ? o.type + ':' + o.login : 'viewer'}#${this.activeNumber()}`;
  }

  async setActive(ref: { number: number; owner?: OwnerRef }): Promise<LoadResult> {
    await this.state.update(KEY_ACTIVE, ref.number);
    if (ref.owner) { await this.state.update(KEY_OWNER, ref.owner); }
    return this.load({ force: true });
  }

  /**
   * Load the active project. Without `force` a call joins a running request
   * for the same project; `force` always starts a new one (used after writes
   * and project switches) so the result reflects the latest server state.
   */
  load(opts: LoadOptions = {}): Promise<LoadResult> {
    const key = this.activeKey();
    if (!(this.activeNumber() > 0)) {
      this.data = undefined;
      this.dataKey = undefined;
      this.lastError = NO_PROJECT;
      if (this.view) { this.view.message = undefined; }
      this.publish();
      return Promise.resolve({ ok: false, error: NO_PROJECT });
    }
    if (!opts.force && !opts.accept && this.inflight && this.inflight.key === key) {
      return this.inflight.promise;
    }
    const seq = ++this.seq;
    const promise = this._load(seq, key, opts.accept).finally(() => {
      if (this.inflight && this.inflight.seq === seq) { this.inflight = undefined; }
    });
    this.inflight = { seq, key, promise };
    return promise;
  }

  private isCurrent(seq: number, key: string): boolean {
    return seq === this.seq && key === this.activeKey();
  }

  private async _load(seq: number, key: string, accept?: (d: ProjectData) => boolean): Promise<LoadResult> {
    if (this.view && !accept) { this.view.message = 'Loading...'; }
    try {
      const data = await this.loader(this.activeNumber(), this.activeOwner());
      if (!this.isCurrent(seq, key)) { return { ok: false, superseded: true }; }
      // GitHub reads lag behind writes: data that does not show the write yet
      // is not published (it would revert the optimistic UI); caller retries.
      if (accept && !accept(data)) { return { ok: false, notYet: true }; }
      this.data = data;
      this.dataKey = key;
      this.lastError = undefined;
      this.generation++;
      if (this.view) {
        this.view.title = 'GH Projects';
        this.view.message = this.filter ? `Filter: "${this.filter}"` : undefined;
      }
      this.publish();
      return { ok: true, generation: this.generation };
    } catch (e: any) {
      if (!this.isCurrent(seq, key)) { return { ok: false, superseded: true, error: e.message }; }
      this.lastError = e.message;
      // Keep the last good data only if it belongs to the requested project.
      if (this.data && this.dataKey !== key) { this.data = undefined; this.dataKey = undefined; }
      this.generation++;
      if (this.view) { this.view.message = `Error: ${e.message}`; }
      vscode.window.showErrorMessage(`GH Projects: ${e.message}`);
      this.publish();
      return { ok: false, error: e.message };
    }
  }

  private publish(): void {
    void vscode.commands.executeCommand('setContext', 'ghProjects.hasProject', this.hasProject());
    this._onDidChangeTreeData.fire();
    this._onDidLoad.fire(this.snapshot());
  }

  // ---- grouping helpers ----

  private groupLabel(): string {
    const g = this.getGroupBy();
    if (g === GROUP_ASSIGNEE) { return 'Assignee'; }
    const f = this.data?.singleSelectFields.find(x => x.id === g);
    return f ? f.name : 'Status';
  }

  private valueOf(item: ProjectItem): string {
    const g = this.getGroupBy();
    if (g === GROUP_ASSIGNEE) {
      return item.assignees.length ? item.assignees[0] : UNASSIGNED;
    }
    return item.singleSelects[g] || NO_VALUE(this.groupLabel());
  }

  private columns(): string[] {
    if (!this.data) { return []; }
    const g = this.getGroupBy();
    const items = this.filtered();
    if (g === GROUP_ASSIGNEE) {
      const set = new Set<string>();
      let hasUnassigned = false;
      for (const it of items) {
        if (it.assignees.length) { it.assignees.slice(0, 1).forEach(a => set.add(a)); }
        else { hasUnassigned = true; }
      }
      const names = [...set].sort();
      if (hasUnassigned) { names.push(UNASSIGNED); }
      return names;
    }
    const field = this.data.singleSelectFields.find(f => f.id === g);
    const names = field ? field.options.map(o => o.name) : [];
    if (items.some(it => !it.singleSelects[g])) { names.push(NO_VALUE(this.groupLabel())); }
    return names;
  }

  private filtered(): ProjectItem[] {
    if (!this.data) { return []; }
    if (!this.filter) { return this.data.items; }
    const f = this.filter;
    return this.data.items.filter(it =>
      it.title.toLowerCase().includes(f) ||
      String(it.number || '').includes(f) ||
      it.assignees.some(a => a.toLowerCase().includes(f))
    );
  }

  private badges(item: ProjectItem): string {
    if (!this.data) { return ''; }
    const g = this.getGroupBy();
    const parts: string[] = [];
    for (const f of this.data.singleSelectFields) {
      if (f.id === g) { continue; }
      const v = item.singleSelects[f.id];
      if (v) { parts.push(v); }
    }
    if (g !== GROUP_ASSIGNEE && item.assignees.length) {
      parts.push(item.assignees.map(a => '@' + a).join(' '));
    }
    return parts.join(' · ');
  }

  // ---- TreeDataProvider ----

  getTreeItem(node: TreeNode): vscode.TreeItem {
    if (node.kind === 'selector') {
      const ti = new vscode.TreeItem(
        this.data ? this.data.title : 'Select project…',
        vscode.TreeItemCollapsibleState.None
      );
      ti.iconPath = new vscode.ThemeIcon('chevron-down');
      ti.description = this.data ? `#${this.data.number}` : undefined;
      ti.tooltip = 'Switch project';
      ti.contextValue = 'ghProjectSelector';
      ti.command = { command: 'ghProjects.selectProject', title: 'Switch project' };
      return ti;
    }
    if (node.kind === 'column') {
      const count = this.filtered().filter(i => this.valueOf(i) === node.name).length;
      // Collapsed: "My tasks" above is the quick list; this tree is the full project.
      const ti = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Collapsed);
      ti.description = String(count);
      ti.iconPath = new vscode.ThemeIcon('list-unordered');
      ti.contextValue = 'ghColumn';
      return ti;
    }
    const it = node.item;
    const label = it.number ? `#${it.number} ${it.title}` : it.title;
    const ti = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
    ti.iconPath = new vscode.ThemeIcon(it.typeIcon);
    ti.description = this.badges(it);
    ti.contextValue = 'ghItem';
    const tip = new vscode.MarkdownString();
    tip.appendMarkdown(`**${it.title}**\n\n`);
    const b = this.badges(it);
    if (b) { tip.appendMarkdown(b + '\n\n'); }
    if (it.url) { tip.appendMarkdown(`[open on github](${it.url})`); }
    ti.tooltip = tip;
    ti.command = { command: 'ghProjects.openDetail', title: 'Open', arguments: [node] };
    return ti;
  }

  getChildren(node?: TreeNode): TreeNode[] {
    if (!node) {
      // The project picker lives in the "Project" section above this tree.
      if (!this.data) { return []; }
      return this.columns().map(name => ({ kind: 'column', name } as TreeNode));
    }
    if (!this.data) { return []; }
    if (node.kind === 'column') {
      return this.filtered()
        .filter(i => this.valueOf(i) === node.name)
        .map(item => ({ kind: 'item', item } as TreeNode));
    }
    return [];
  }
}

// ---------- detail webview ----------

let detailPanel: vscode.WebviewPanel | undefined;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function nonce(): string {
  let t = '';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 24; i++) { t += chars.charAt(Math.floor(Math.random() * chars.length)); }
  return t;
}

function detailHtml(
  data: ProjectData,
  item: ProjectItem,
  detail: { title: string; url?: string; state?: string; bodyHtml: string; author?: string; comments: { author: string; bodyHtml: string; createdAt: string }[] }
): string {
  const n = nonce();
  const fields = data.singleSelectFields.map(f => {
    const current = item.singleSelects[f.id] || '';
    const opts = f.options.map(o => {
      const active = o.name === current ? ' active' : '';
      return `<button class="chip${active}" data-field="${f.id}" data-opt="${esc(o.name)}">${esc(o.name)}</button>`;
    }).join('');
    return `<div class="field"><div class="flabel">${esc(f.name)}</div><div class="chips">${opts}</div></div>`;
  }).join('');

  const comments = detail.comments.length
    ? detail.comments.map(c =>
        `<div class="comment"><div class="cmeta">@${esc(c.author)} · ${esc(c.createdAt.slice(0, 10))}</div><div class="markdown-body">${c.bodyHtml || '<p class="muted">(empty)</p>'}</div></div>`
      ).join('')
    : '<div class="muted">No comments.</div>';

  const assignees = item.assignees.length ? item.assignees.map(a => '@' + esc(a)).join(', ') : '<span class="muted">unassigned</span>';
  const openBtn = detail.url ? `<button id="openBtn" class="link">Open on GitHub ↗</button>` : '';
  const stateBadge = detail.state ? `<span class="state">${esc(detail.state)}</span>` : `<span class="state">${esc(item.contentType)}</span>`;

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; script-src 'nonce-${n}';">
<style>
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 12px 16px; }
  h1.title { font-size: 1.2em; margin: 0 0 6px; line-height: 1.3; }
  .state { font-size: .7em; vertical-align: middle; border: 1px solid var(--vscode-panel-border); border-radius: 10px; padding: 1px 8px; margin-left: 6px; opacity: .8; }
  .muted { opacity: .6; }
  .field { margin: 10px 0; }
  .flabel { font-size: .72em; text-transform: uppercase; letter-spacing: .05em; opacity: .7; margin-bottom: 4px; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .chip { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: 1px solid transparent; border-radius: 12px; padding: 2px 10px; cursor: pointer; font-size: .85em; }
  .chip:hover { border-color: var(--vscode-focusBorder); }
  .chip.active { background: var(--vscode-button-background); color: var(--vscode-button-foreground); font-weight: 600; }
  .link { background: none; color: var(--vscode-textLink-foreground); border: none; cursor: pointer; padding: 0; font-size: .9em; white-space: nowrap; flex-shrink: 0; }
  hr { border: none; border-top: 1px solid var(--vscode-panel-border); margin: 14px 0; }
  .row { display:flex; align-items:flex-start; justify-content: space-between; gap: 12px; }
  .comment { border-top: 1px solid var(--vscode-panel-border); padding: 8px 0; }
  .cmeta { font-size: .78em; opacity: .7; margin-bottom: 4px; }

  /* --- GitHub markdown rendering --- */
  .markdown-body { line-height: 1.55; overflow-wrap: anywhere; }
  .markdown-body > *:first-child { margin-top: 0; }
  .markdown-body h1, .markdown-body h2, .markdown-body h3,
  .markdown-body h4, .markdown-body h5, .markdown-body h6 {
    margin: 18px 0 8px; line-height: 1.25; font-weight: 600;
    border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 3px;
  }
  .markdown-body h1 { font-size: 1.35em; }
  .markdown-body h2 { font-size: 1.2em; }
  .markdown-body h3 { font-size: 1.05em; border-bottom: none; }
  .markdown-body h4, .markdown-body h5, .markdown-body h6 { font-size: 1em; border-bottom: none; opacity: .9; }
  .markdown-body p { margin: 8px 0; }
  .markdown-body ul, .markdown-body ol { margin: 8px 0; padding-left: 1.6em; }
  .markdown-body li { margin: 3px 0; }
  .markdown-body li > p { margin: 2px 0; }
  .markdown-body a { color: var(--vscode-textLink-foreground); text-decoration: none; }
  .markdown-body a:hover { text-decoration: underline; }
  .markdown-body code {
    font-family: var(--vscode-editor-font-family, monospace); font-size: .9em;
    background: var(--vscode-textCodeBlock-background, rgba(127,127,127,.18));
    padding: .15em .4em; border-radius: 4px;
  }
  .markdown-body pre {
    background: var(--vscode-textCodeBlock-background, rgba(127,127,127,.12));
    border: 1px solid var(--vscode-panel-border); border-radius: 6px;
    padding: 10px 12px; overflow-x: auto; margin: 10px 0;
  }
  .markdown-body pre code { background: none; padding: 0; font-size: .88em; line-height: 1.45; }
  .markdown-body blockquote {
    margin: 10px 0; padding: 2px 12px; opacity: .85;
    border-left: 3px solid var(--vscode-panel-border);
  }
  .markdown-body table { border-collapse: collapse; margin: 10px 0; display: block; overflow-x: auto; }
  .markdown-body th, .markdown-body td { border: 1px solid var(--vscode-panel-border); padding: 5px 10px; }
  .markdown-body th { background: var(--vscode-textCodeBlock-background, rgba(127,127,127,.12)); }
  .markdown-body img { max-width: 100%; }
  .markdown-body hr { margin: 14px 0; }
  .markdown-body input[type=checkbox] { margin-right: 6px; }
</style></head>
<body>
  <div class="row"><h1 class="title">${esc(detail.title)} ${stateBadge}</h1>${openBtn}</div>
  <div class="muted">${item.number ? '#' + item.number + ' · ' : ''}assignees: ${assignees}</div>
  <hr/>
  ${fields}
  <hr/>
  <div class="markdown-body">${detail.bodyHtml || '<p class="muted">No description.</p>'}</div>
  <hr/>
  <div class="flabel">Comments (${detail.comments.length})</div>
  ${comments}
  <script nonce="${n}">
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => {
      vscode.postMessage({ type: 'setField', field: b.dataset.field, opt: b.dataset.opt });
    }));
    const ob = document.getElementById('openBtn');
    if (ob) ob.addEventListener('click', () => vscode.postMessage({ type: 'open' }));
  </script>
</body></html>`;
}

// The detail panel is a singleton. Its message listener is registered once and
// always acts on the *currently shown* item, so opening item B never leaves a
// stale listener that would also mutate item A.
let detailCurrent: { provider: ProjectsProvider; item: ProjectItem } | undefined;
let detailSeq = 0;

async function renderDetail(): Promise<void> {
  if (!detailPanel || !detailCurrent) { return; }
  const { provider, item } = detailCurrent;
  const data = provider.getData();
  if (!data) { return; }
  const seq = ++detailSeq;
  let detail;
  try {
    const token = await getToken();
    detail = item.contentId
      ? await fetchItemDetail(token, item.contentId)
      : { title: item.title, url: item.url, state: item.state, bodyHtml: '', comments: [] };
  } catch (e: any) {
    detail = { title: item.title, url: item.url, state: item.state, bodyHtml: `<p class="muted">Failed to load details: ${esc(e.message)}</p>`, comments: [] };
  }
  // A newer open/render started while we were fetching: drop this result.
  if (seq !== detailSeq || !detailPanel) { return; }
  detailPanel.webview.html = detailHtml(data, item, detail);
}

async function onDetailMessage(msg: any): Promise<void> {
  if (!detailCurrent) { return; }
  const { provider, item } = detailCurrent;
  if (msg.type === 'open') {
    if (item.url) { vscode.env.openExternal(vscode.Uri.parse(item.url)); }
    return;
  }
  if (msg.type !== 'setField') { return; }
  const data = provider.getData();
  if (!data) { return; }
  try {
    const token = await getToken();
    await setSelect(token, data, item.id, msg.field, msg.opt);
    await provider.load({ force: true });
    // Re-bind to the fresh item object after reload so the panel shows server state.
    const fresh = provider.getData()?.items.find(i => i.id === item.id);
    if (fresh && detailCurrent && detailCurrent.item.id === item.id) {
      detailCurrent = { provider, item: fresh };
    }
    await renderDetail();
    vscode.window.setStatusBarMessage('GH Projects: field updated', 2500);
  } catch (e: any) {
    vscode.window.showErrorMessage(`GH Projects: ${e.message}`);
  }
}

async function openDetail(provider: ProjectsProvider, node?: TreeNode): Promise<void> {
  if (!node || node.kind !== 'item') { return; }
  if (!provider.getData()) { return; }
  detailCurrent = { provider, item: node.item };

  if (!detailPanel) {
    detailPanel = vscode.window.createWebviewPanel(
      'ghProjectsDetail',
      node.item.title,
      vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    detailPanel.webview.onDidReceiveMessage(onDetailMessage);
    detailPanel.onDidDispose(() => { detailPanel = undefined; detailCurrent = undefined; });
  }
  detailPanel.title = node.item.title;
  detailPanel.reveal(vscode.ViewColumn.Beside, true);
  await renderDetail();
}

// ---------- commands ----------

async function selectProject(provider: ProjectsProvider): Promise<boolean> {
  try {
    const cfg = readConfig();
    const token = await getToken();
    const projects: OwnedProjectRef[] = cfg.owner
      ? (await listProjects(token, cfg.owner, cfg.ownerType)).map(p => ({
        ...p, owner: { login: cfg.owner, type: cfg.ownerType === 'org' ? 'org' : 'user' } as OwnerRef
      }))
      : await listAccessibleProjects(token);
    if (!projects.length) {
      vscode.window.showInformationMessage(cfg.owner
        ? `GH Projects: no open projects for "${cfg.owner}".`
        : 'GH Projects: no open projects in your account or your organizations.');
      return false;
    }
    const current = provider.activeNumber();
    const curOwner = provider.activeOwner();
    const viewer = await resolveOwner(token);
    const isCurrent = (p: OwnedProjectRef) => p.number === current &&
      p.owner.login === (curOwner ? curOwner.login : viewer.login);
    type Item = vscode.QuickPickItem & { ref?: OwnedProjectRef };
    const items: Item[] = [];
    let lastOwner = '';
    for (const p of projects) {
      if (p.owner.login !== lastOwner) {
        items.push({ label: p.owner.login, kind: vscode.QuickPickItemKind.Separator });
        lastOwner = p.owner.login;
      }
      items.push({
        label: `${isCurrent(p) ? '$(check) ' : ''}${p.title}`,
        description: `${p.owner.login} #${p.number}`,
        ref: p
      });
    }
    const pick = await vscode.window.showQuickPick(items, {
      placeHolder: 'Pick a project — yours and your organizations\'',
      matchOnDescription: true
    });
    if (pick && pick.ref) {
      const r = await provider.setActive({ number: pick.ref.number, owner: pick.ref.owner });
      return r.ok;
    }
    return false;
  } catch (e: any) {
    vscode.window.showErrorMessage(`GH Projects: ${e.message}`);
    return false;
  }
}

/** Login of the signed-in user, without prompting; undefined when signed out. */
async function viewerLoginIfSignedIn(): Promise<string | undefined> {
  if (!(await isSignedIn())) { return undefined; }
  try { return (await resolveOwner(await getToken())).login; } catch { return undefined; }
}

async function chooseGroupBy(provider: ProjectsProvider): Promise<void> {
  const data = provider.getData();
  if (!data) { return; }
  const options = [
    ...data.singleSelectFields.map(f => ({ label: f.name, id: f.id })),
    { label: 'Assignee', id: GROUP_ASSIGNEE }
  ];
  const pick = await vscode.window.showQuickPick(
    options.map(o => o.label),
    { placeHolder: 'Group board by…' }
  );
  if (!pick) { return; }
  const chosen = options.find(o => o.label === pick);
  if (chosen) { await provider.setGroupBy(chosen.id); }
}

async function changeField(provider: ProjectsProvider, node?: TreeNode): Promise<void> {
  if (!node || node.kind !== 'item') { return; }
  const data = provider.getData();
  if (!data || !data.singleSelectFields.length) { return; }
  const fieldPick = await vscode.window.showQuickPick(
    data.singleSelectFields.map(f => f.name),
    { placeHolder: 'Which field to change?' }
  );
  if (!fieldPick) { return; }
  const field = data.singleSelectFields.find(f => f.name === fieldPick)!;
  const optPick = await vscode.window.showQuickPick(
    field.options.map(o => o.name),
    { placeHolder: `Set ${field.name} for "${node.item.title}"` }
  );
  if (!optPick) { return; }
  try {
    const token = await getToken();
    await setSelect(token, data, node.item.id, field.id, optPick);
    await provider.load({ force: true });
    vscode.window.setStatusBarMessage(`GH Projects: ${field.name} → ${optPick}`, 2500);
  } catch (e: any) {
    vscode.window.showErrorMessage(`GH Projects: ${e.message}`);
  }
}

async function setStatusQuick(provider: ProjectsProvider, node?: TreeNode): Promise<void> {
  if (!node || node.kind !== 'item') { return; }
  const data = provider.getData();
  if (!data || !data.statusFieldId) { return; }
  const field = data.singleSelectFields.find(f => f.id === data.statusFieldId)!;
  const pick = await vscode.window.showQuickPick(
    field.options.map(o => o.name),
    { placeHolder: `Set Status for "${node.item.title}"` }
  );
  if (!pick) { return; }
  try {
    const token = await getToken();
    await setSelect(token, data, node.item.id, field.id, pick);
    await provider.load({ force: true });
    vscode.window.setStatusBarMessage(`GH Projects: moved to "${pick}"`, 2500);
  } catch (e: any) {
    vscode.window.showErrorMessage(`GH Projects: ${e.message}`);
  }
}

async function filterBoard(provider: ProjectsProvider): Promise<void> {
  const text = await vscode.window.showInputBox({
    placeHolder: 'Filter by title / #number / @assignee (empty to clear)',
    prompt: 'Filter board'
  });
  provider.setFilter(text || '');
}

function currentBranch(): string | undefined {
  try {
    const git = vscode.extensions.getExtension('vscode.git')?.exports;
    const api = git?.getAPI?.(1);
    const repo = api?.repositories?.[0];
    return repo?.state?.HEAD?.name;
  } catch {
    return undefined;
  }
}

async function createIssue(provider: ProjectsProvider): Promise<void> {
  const data = provider.getData();
  if (!data) {
    vscode.window.showErrorMessage('GH Projects: load a project first.');
    return;
  }
  const editor = vscode.window.activeTextEditor;
  let defaultTitle = '';
  let bodyCtx = '';
  if (editor) {
    const sel = editor.document.getText(editor.selection).trim();
    const rel = vscode.workspace.asRelativePath(editor.document.uri);
    const start = editor.selection.start.line + 1;
    const end = editor.selection.end.line + 1;
    const loc = start === end ? `${rel}:${start}` : `${rel}:${start}-${end}`;
    defaultTitle = sel ? sel.split('\n')[0].slice(0, 80) : '';
    const branch = currentBranch();
    bodyCtx = `From \`${loc}\`${branch ? ` on branch \`${branch}\`` : ''}\n\n`;
    if (sel) { bodyCtx += '```\n' + sel + '\n```\n'; }
  }
  const title = await vscode.window.showInputBox({
    prompt: 'New draft issue title',
    value: defaultTitle
  });
  if (!title) { return; }
  const body = await vscode.window.showInputBox({
    prompt: 'Body (optional)',
    value: bodyCtx
  });
  try {
    const token = await getToken();
    await addDraftIssue(token, data.projectId, title, body || '');
    await provider.load({ force: true });
    vscode.window.showInformationMessage(`GH Projects: created "${title}"`);
  } catch (e: any) {
    vscode.window.showErrorMessage(`GH Projects: ${e.message}`);
  }
}

function ownerProjectsLister(provider: ProjectsProvider): () => Promise<{ number: number; title: string }[]> {
  return async () => {
    const token = await getToken();
    const o = await resolveOwner(token, provider.activeOwner());
    return listProjects(token, o.login, o.type);
  };
}

export function activate(context: vscode.ExtensionContext): any {
  const provider = new ProjectsProvider(context.globalState);
  const openBoard = (source: BoardSource = provider, api: BoardApi = githubBoardApi(), viewNumber?: number) =>
    BoardPanel.show(context.extensionUri, source, api, ownerProjectsLister(provider), viewNumber);

  // Pick a project, then show its board right away.
  const pickAndOpen = async () => {
    if (await selectProject(provider)) { openBoard(); }
  };
  const openBoardCmd = async (viewNumber?: number) => {
    if (!provider.hasProject() && !(await selectProject(provider))) { return; }
    openBoard(provider, githubBoardApi(), viewNumber);
  };

  const home = new HomeViewProvider(context.extensionUri, provider, {
    isSignedIn,
    signIn: async () => {
      await getToken();
      viewerLogin = undefined;
      if (!provider.hasProject()) { await pickAndOpen(); } else { await provider.load({ force: true }); }
    },
    pickProject: pickAndOpen,
    openBoard: v => { void openBoardCmd(v); },
    refresh: () => { void provider.load({ force: true }); }
  }, () => {
    // First time the sidebar is shown in this window: open the board too.
    if (provider.hasProject() && !BoardPanel.current) { openBoard(); }
  });

  const mine = new MyTasksProvider(viewerLoginIfSignedIn);
  const mineView = vscode.window.createTreeView('ghProjectsMine', { treeDataProvider: mine });
  const view = vscode.window.createTreeView<TreeNode>('ghProjectsTree', {
    treeDataProvider: provider,
    showCollapseAll: true
  });
  provider.setView(view);

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'ghProjects.openBoard';
  status.tooltip = 'Open the project board';

  const refreshSidebar = async () => {
    const data = provider.getData();
    await mine.update(data);
    const n = mine.count();
    mineView.badge = n ? { value: n, tooltip: `${n} open task${n === 1 ? '' : 's'} assigned to you` } : undefined;
    mineView.message = data && n === 0 ? 'No open tasks assigned to you in this project.' : undefined;
    if (data) { status.text = `$(project) ${data.title}`; status.show(); } else { status.hide(); }
    await home.update();
  };

  void vscode.commands.executeCommand('setContext', 'ghProjects.hasProject', provider.hasProject());

  context.subscriptions.push(
    view,
    mineView,
    status,
    vscode.window.registerWebviewViewProvider(HomeViewProvider.viewId, home),
    provider.onDidLoad(() => { void refreshSidebar(); }),
    vscode.authentication.onDidChangeSessions(e => {
      if (e.provider.id !== 'github') { return; }
      viewerLogin = undefined;
      if (provider.hasProject()) { void provider.load({ force: true }); } else { void refreshSidebar(); }
    }),
    vscode.commands.registerCommand('ghProjects.openBoard', (viewNumber?: number) =>
      openBoardCmd(typeof viewNumber === 'number' ? viewNumber : undefined)),
    vscode.commands.registerCommand('ghProjects.refresh', () => provider.load({ force: true })),
    vscode.commands.registerCommand('ghProjects.selectProject', pickAndOpen),
    vscode.commands.registerCommand('ghProjects.groupBy', () => chooseGroupBy(provider)),
    vscode.commands.registerCommand('ghProjects.filter', () => filterBoard(provider)),
    vscode.commands.registerCommand('ghProjects.createIssue', () => createIssue(provider)),
    vscode.commands.registerCommand('ghProjects.changeField', (n?: TreeNode) => changeField(provider, n)),
    vscode.commands.registerCommand('ghProjects.setStatus', (n?: TreeNode) => setStatusQuick(provider, n)),
    vscode.commands.registerCommand('ghProjects.openDetail', (n?: TreeNode) => openDetail(provider, n)),
    vscode.commands.registerCommand('ghProjects.open', (n?: TreeNode) => {
      if (n && n.kind === 'item' && n.item.url) {
        vscode.env.openExternal(vscode.Uri.parse(n.item.url));
      }
    }),
    vscode.commands.registerCommand('ghProjects.openSettings', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', 'ghProjects')
    ),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('ghProjects')) { provider.load({ force: true }); }
    })
  );

  provider.load();
  return {
    provider,
    // test hooks
    detailTargetId: () => detailCurrent?.item.id,
    detailHtmlNow: () => detailPanel?.webview.html,
    openBoard,
    boardPanel: () => BoardPanel.current,
    home,
    mine,
    refreshSidebar,
    ProjectsProvider
  };
}

export function deactivate(): void {}
