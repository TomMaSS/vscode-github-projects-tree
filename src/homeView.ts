// "Project" section at the top of the sidebar: first-run steps, project picker,
// the Open board button and the project's views.
import * as vscode from 'vscode';
import { buildHomeState, HomeState } from './homeState';
import type { BoardModel } from './model';

export interface HomeSource {
  snapshot(): { data?: { model?: BoardModel }; error?: string };
  hasProject(): boolean;
  isLoading(): boolean;
  onDidLoad: vscode.Event<unknown>;
}

export interface HomeActions {
  isSignedIn(): Promise<boolean>;
  signIn(): Promise<void>;
  pickProject(): Promise<void>;
  openBoard(viewNumber?: number): void;
  refresh(): void;
}

function nonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) { s += chars.charAt(Math.floor(Math.random() * chars.length)); }
  return s;
}

export class HomeViewProvider implements vscode.WebviewViewProvider {
  static readonly viewId = 'ghProjectsHome';
  private view?: vscode.WebviewView;
  private last?: HomeState;
  private resolvedOnce = false;

  constructor(
    private readonly extUri: vscode.Uri,
    private readonly source: HomeSource,
    private readonly actions: HomeActions,
    /** Called once, the first time the section is shown in this window. */
    private readonly onFirstShow: () => void
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.extUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    const res = (p: string) => view.webview.asWebviewUri(vscode.Uri.joinPath(media, p)).toString();
    const n = nonce();
    const csp = `default-src 'none'; img-src ${view.webview.cspSource}; style-src ${view.webview.cspSource}; script-src 'nonce-${n}';`;
    view.webview.html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${res('home/home.css')}"></head>
<body data-icon="${res('icon.png')}"><main id="root"></main>
<script nonce="${n}" src="${res('board/octicons.js')}"></script>
<script nonce="${n}" src="${res('home/home.js')}"></script>
</body></html>`;
    view.webview.onDidReceiveMessage(msg => this.onMessage(msg));
    view.onDidChangeVisibility(() => { if (view.visible) { void this.update(); } });
    if (!this.resolvedOnce) { this.resolvedOnce = true; this.onFirstShow(); }
  }

  private async onMessage(msg: any): Promise<void> {
    switch (msg && msg.type) {
      case 'ready': await this.update(); return;
      case 'signIn':
        try { await this.actions.signIn(); } catch { /* user cancelled */ }
        await this.update(); return;
      case 'pick': return this.actions.pickProject();
      case 'openBoard': return this.actions.openBoard(typeof msg.view === 'number' ? msg.view : undefined);
      case 'openUrl':
        if (typeof msg.url === 'string' && msg.url.startsWith('https://github.com/')) {
          await vscode.env.openExternal(vscode.Uri.parse(msg.url));
        }
        return;
      case 'refresh': return this.actions.refresh();
    }
  }

  /** Recompute and post the state; cheap, called on every load and auth change. */
  async update(): Promise<HomeState> {
    const snap = this.source.snapshot();
    const state = buildHomeState({
      signedIn: await this.actions.isSignedIn(),
      hasProject: this.source.hasProject(),
      loading: this.source.isLoading(),
      model: snap.data && snap.data.model,
      error: snap.data ? undefined : snap.error
    });
    this.last = state;
    if (this.view) { void this.view.webview.postMessage({ type: 'state', state }); }
    return state;
  }

  /** Test hook. */
  lastState(): HomeState | undefined { return this.last; }
}
