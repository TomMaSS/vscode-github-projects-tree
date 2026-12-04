import * as assert from 'assert';
import * as vscode from 'vscode';
import { toProjectData, ProjectData } from '../../github';
import { toBoardModel } from '../../model';
import type { BoardApi } from '../../boardController';
import { rawProject } from '../fixtures/project';

const EXT_ID = 'tommass.projects-board-for-github';

suite('Board webview end-to-end (synthetic data)', () => {
  test('webview renders the model and re-renders on new data', async function () {
    this.timeout(60000);
    const ext = vscode.extensions.getExtension(EXT_ID)!;
    const api = await ext.activate();
    const emitter = new vscode.EventEmitter<unknown>();
    const raw = rawProject();
    let current: ProjectData = { ...toProjectData(raw), model: toBoardModel(raw) };
    let generation = 1;
    const source = {
      snapshot: () => ({ data: current, generation, stale: false }),
      load: async () => ({ ok: true }),
      onDidLoad: emitter.event,
      setActive: async () => undefined
    };
    const fakeApi: BoardApi = {
      setOption: async () => {}, setNumber: async () => {}, setDate: async () => {}, clear: async () => {},
      setPosition: async () => {}, addDraft: async () => 'X', detail: async () => ({ title: '', bodyHtml: '', comments: [] })
    };
    const existing = api.boardPanel();
    if (existing) { existing.panel.dispose(); }
    const panel = api.openBoard(source, fakeApi);
    try {
      const first = await panel.waitRendered((a: any) => a.projectId === 'PVT_TEST' && a.generation === 1);
      assert.strictEqual(first.cards, 5, 'all 5 accessible items rendered as cards');
      assert.strictEqual(first.columns, 4, 'Todo, Doing, Done + No Status');
      assert.strictEqual(panel.panel.title, 'Board — Test project');

      const raw2 = rawProject();
      raw2.items.nodes = raw2.items.nodes.filter((n: any) => n.id !== 'I4');
      current = { ...toProjectData(raw2), model: toBoardModel(raw2) };
      generation = 2;
      emitter.fire(undefined);
      const second = await panel.waitRendered((a: any) => a.generation === 2);
      assert.strictEqual(second.cards, 4);
      assert.strictEqual(second.columns, 3, 'No Status disappears when every item has a status');

      // Real VS Code theme switch: the webview must pick up the body class.
      const wb = vscode.workspace.getConfiguration('workbench');
      await wb.update('colorTheme', 'Default Light Modern', vscode.ConfigurationTarget.Global);
      const light = await panel.waitRendered((a: any) => /\bvscode-light\b/.test(a.theme || ''));
      assert.ok(light.theme);
      await wb.update('colorTheme', 'Default Dark Modern', vscode.ConfigurationTarget.Global);
      const dark = await panel.waitRendered((a: any) => /\bvscode-dark\b/.test(a.theme || ''));
      assert.ok(dark.theme);

      const html = panel.panel.webview.html;
      assert.ok(/script-src 'nonce-[A-Za-z0-9]{32}'/.test(html), 'nonce CSP');
      assert.ok(!/unsafe-inline/.test(html), 'no unsafe-inline');
      assert.strictEqual((html.match(/<script nonce=/g) || []).length, 3);
    } finally {
      panel.panel.dispose();
      emitter.dispose();
    }
  });

  test('sidebar view chip opens the board on that view (new and already open board)', async function () {
    this.timeout(60000);
    const api = await vscode.extensions.getExtension(EXT_ID)!.activate();
    const emitter = new vscode.EventEmitter<unknown>();
    const raw = rawProject();
    const data: ProjectData = { ...toProjectData(raw), model: toBoardModel(raw) };
    const source = {
      snapshot: () => ({ data, generation: 1, stale: false }),
      load: async () => ({ ok: true }),
      onDidLoad: emitter.event,
      setActive: async () => undefined
    };
    const fakeApi: BoardApi = {
      setOption: async () => {}, setNumber: async () => {}, setDate: async () => {}, clear: async () => {},
      setPosition: async () => {}, addDraft: async () => 'X', detail: async () => ({ title: '', bodyHtml: '', comments: [] })
    };
    const existing = api.boardPanel();
    if (existing) { existing.panel.dispose(); }
    const panel = api.openBoard(source, fakeApi, 2);
    try {
      const lanes = await panel.waitRendered((a: any) => a.projectId === 'PVT_TEST' && a.view === 2);
      assert.strictEqual(lanes.view, 2, 'fresh board opens on the requested view');
      const again = api.openBoard(source, fakeApi, 1);
      assert.strictEqual(again, panel, 'one board panel is reused');
      const board = await panel.waitRendered((a: any) => a.view === 1);
      assert.strictEqual(board.view, 1, 'open board switches view');
    } finally {
      panel.panel.dispose();
      emitter.dispose();
    }
  });
});
