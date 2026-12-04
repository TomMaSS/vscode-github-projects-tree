// Board editor tab: a singleton WebviewPanel that renders the GitHub-style
// board and forwards webview messages to the BoardController.
import * as vscode from 'vscode';
import { BoardApi, BoardController, ReloadResult, Snapshot } from './boardController';
import type { BoardModel } from './model';
import { nonce } from './board';
import {
  getToken, setFieldValue, clearFieldValue, setPosition, addDraftIssue, fetchItemDetail,
  buildOptionVars, buildNumberVars, buildDateVars, ProjectData
} from './github';

/** What the board needs from the project provider (kept narrow to avoid a cycle). */
export interface BoardSource {
  snapshot(): { data?: ProjectData; generation: number; stale: boolean; error?: string };
  load(opts?: { force?: boolean; accept?: (d: ProjectData) => boolean }): Promise<{ ok: boolean; error?: string; superseded?: boolean; notYet?: boolean }>;
  onDidLoad: vscode.Event<unknown>;
  setActive(ref: { number: number }): Promise<unknown>;
}

export interface RenderedAck { generation: number; projectId?: string; columns: number; cards: number; theme?: string; view?: number; }

/** Snapshot + read-after-write reload on top of a project source; shared by the panel and live tests. */
export function sourceAdapter(source: BoardSource): { snapshot(): Snapshot; reload(accept?: (m: BoardModel) => boolean): Promise<ReloadResult> } {
  return {
    snapshot: () => {
      const s = source.snapshot();
      return { model: s.data?.model, generation: s.generation, stale: s.stale, error: s.error };
    },
    reload: (accept?: (m: BoardModel) => boolean) =>
      source.load({ force: true, accept: accept && (d => !!d.model && accept(d.model)) })
  };
}

export function githubBoardApi(): BoardApi {
  return {
    async setOption(p, i, f, o) { await setFieldValue(await getToken(), buildOptionVars(p, i, f, o)); },
    async setNumber(p, i, f, n) { await setFieldValue(await getToken(), buildNumberVars(p, i, f, n)); },
    async setDate(p, i, f, d) { await setFieldValue(await getToken(), buildDateVars(p, i, f, d)); },
    async clear(p, i, f) { await clearFieldValue(await getToken(), p, i, f); },
    async setPosition(p, i, a) { await setPosition(await getToken(), p, i, a); },
    async addDraft(p, title) { return addDraftIssue(await getToken(), p, title, ''); },
    async detail(contentId) { return fetchItemDetail(await getToken(), contentId); }
  };
}

export function boardHtml(webview: vscode.Webview, extUri: vscode.Uri, n: string): string {
  const res = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(extUri, 'media', 'board', f)).toString();
  const csp = [
    "default-src 'none'",
    'img-src https: data:',
    `style-src ${webview.cspSource}`,
    `font-src ${webview.cspSource}`,
    `script-src 'nonce-${n}'`
  ].join('; ');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/>
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<link rel="stylesheet" href="${res('board.css')}"/>
<title>Board</title>
</head><body>
<div class="ph">
  <h1><span id="lockIc"></span><span id="pTitle" data-tip="Switch project">Loading…</span><span id="titleCaret" class="caret-ic"><span data-ic="triangle-down"></span></span></h1>
  <div class="spacer"></div>
  <button class="btn btn-invisible" id="statusBtn" data-tip="Opens on GitHub">Add status update</button>
  <div class="btn-group">
    <button class="btn" id="insightsBtn" data-tip="Opens on GitHub"><span data-ic="graph"></span>Insights</button>
    <button class="btn" id="workflowsBtn" data-tip="Opens on GitHub"><span data-ic="workflow"></span>Workflows<span class="counter" id="wfCount" hidden></span></button>
  </div>
  <button class="btn btn-icon" id="refreshBtn" data-tip="Refresh"><span data-ic="sync"></span></button>
  <button class="btn btn-icon" id="moreBtn" data-tip="Project settings — opens on GitHub"><span data-ic="kebab-horizontal"></span></button>
</div>
<div class="tabs" id="tabs"></div>
<div class="fbar">
  <div class="finput" id="finput"><span data-ic="search"></span><input id="q" placeholder="Filter by keyword or by field" autocomplete="off" spellcheck="false"/><button class="clear" id="qClear" data-tip="Clear filter"><span data-ic="x"></span></button></div>
  <button class="btn" id="viewBtn"><span data-ic="gear"></span>View</button>
</div>
<div id="banners"></div>
<div class="board-wrap" id="boardWrap"></div>
<div class="scrim" id="scrim"></div>
<aside class="pane" id="pane" aria-hidden="true"></aside>
<div class="menu" id="menu" hidden></div>
<div class="tip" id="tip" hidden></div>
<div class="toast" id="toast"><span id="toastIc"></span><span id="toastMsg"></span></div>
<script nonce="${n}" src="${res('octicons.js')}"></script>
<script nonce="${n}" src="${res('logic.js')}"></script>
<script nonce="${n}" src="${res('board.js')}"></script>
</body></html>`;
}

export class BoardPanel {
  static current: BoardPanel | undefined;

  private readonly disposables: vscode.Disposable[] = [];
  private readonly controller: BoardController;
  private lastRendered?: RenderedAck;
  private readonly renderWaiters: { pred: (a: RenderedAck) => boolean; resolve: (a: RenderedAck) => void }[] = [];

  static show(
    extUri: vscode.Uri,
    source: BoardSource,
    api: BoardApi,
    listProjects: () => Promise<{ number: number; title: string }[]>,
    viewNumber?: number
  ): BoardPanel {
    if (BoardPanel.current) {
      BoardPanel.current.panel.reveal(vscode.ViewColumn.Active);
      if (viewNumber !== undefined) { BoardPanel.current.selectView(viewNumber); }
      return BoardPanel.current;
    }
    const panel = vscode.window.createWebviewPanel('ghProjectsBoard', 'Board', vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(extUri, 'media', 'board')]
    });
    BoardPanel.current = new BoardPanel(panel, extUri, source, api, listProjects);
    if (viewNumber !== undefined) { BoardPanel.current.selectView(viewNumber); }
    return BoardPanel.current;
  }

  private ready = false;
  private pendingView?: number;

  /** Switch the board to a view; delivered once the webview has started. */
  selectView(viewNumber: number): void {
    if (this.ready) { void this.panel.webview.postMessage({ type: 'selectView', number: viewNumber }); }
    else { this.pendingView = viewNumber; }
  }

  private constructor(
    readonly panel: vscode.WebviewPanel,
    extUri: vscode.Uri,
    private readonly source: BoardSource,
    api: BoardApi,
    listProjects: () => Promise<{ number: number; title: string }[]>
  ) {
    panel.iconPath = vscode.Uri.joinPath(extUri, 'media', 'icon.svg');
    const adapter = sourceAdapter(source);
    this.controller = new BoardController(api, {
      snapshot: adapter.snapshot,
      reload: adapter.reload,
      post: msg => { void panel.webview.postMessage(msg); },
      openUrl: url => { void vscode.env.openExternal(vscode.Uri.parse(url)); },
      pickProject: async num => { await this.source.setActive({ number: num }); },
      listProjects
    });
    // Handlers are registered exactly once per panel.
    this.disposables.push(
      panel.webview.onDidReceiveMessage(msg => this.onMessage(msg)),
      source.onDidLoad(() => { this.updateTitle(); this.controller.postData(); }),
      panel.onDidDispose(() => this.dispose())
    );
    panel.webview.html = boardHtml(panel.webview, extUri, nonce());
    this.updateTitle();
    if (!source.snapshot().data) { void source.load(); }
  }


  private updateTitle(): void {
    const s = this.source.snapshot();
    this.panel.title = s.data ? `Board — ${s.data.title}` : 'Board';
  }

  private onMessage(msg: any): void {
    if (msg && msg.type === 'rendered') {
      const ack: RenderedAck = { generation: msg.generation, projectId: msg.projectId, columns: msg.columns, cards: msg.cards, theme: msg.theme, view: msg.view };
      this.lastRendered = ack;
      for (let i = this.renderWaiters.length - 1; i >= 0; i--) {
        if (this.renderWaiters[i].pred(ack)) { this.renderWaiters[i].resolve(ack); this.renderWaiters.splice(i, 1); }
      }
      return;
    }
    const handled = this.controller.handle(msg).catch(e => vscode.window.showErrorMessage(`GH Projects: ${e && e.message}`));
    if (msg && msg.type === 'ready') {
      this.ready = true;
      const v = this.pendingView;
      this.pendingView = undefined;
      // After the initial data message, so the view exists when it is selected.
      if (v !== undefined) { void handled.then(() => this.selectView(v)); }
    }
  }

  /** Test hook: resolves on the first webview render ack matching `pred`. */
  waitRendered(pred: (a: RenderedAck) => boolean, timeoutMs = 20000): Promise<RenderedAck> {
    if (this.lastRendered && pred(this.lastRendered)) { return Promise.resolve(this.lastRendered); }
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      this.renderWaiters.push(w);
      setTimeout(() => {
        const i = this.renderWaiters.indexOf(w);
        if (i >= 0) { this.renderWaiters.splice(i, 1); reject(new Error('board render ack timeout')); }
      }, timeoutMs);
    });
  }

  dispose(): void {
    if (BoardPanel.current === this) { BoardPanel.current = undefined; }
    while (this.disposables.length) { const d = this.disposables.pop(); try { d && d.dispose(); } catch { /* ignore */ } }
  }
}
