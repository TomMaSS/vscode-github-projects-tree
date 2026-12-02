// Opt-in live test (GH_LIVE_WRITE=1): runs the real board write path
// (BoardController + GitHub API + ProjectsProvider) against a throwaway
// project on the token owner's account, verifies every change by reading the
// server back, and deletes the project at the end.
import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { ProjectsProvider } from '../../extension';
import { BoardController } from '../../boardController';
import { githubBoardApi, sourceAdapter } from '../../boardPanel';
import { getToken, gql, loadProject } from '../../github';
import type { BoardModel } from '../../model';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const L = require(path.join(__dirname, '..', '..', '..', 'media', 'board', 'logic.js'));

class MemoryMemento implements vscode.Memento {
  private m = new Map<string, unknown>();
  keys(): readonly string[] { return [...this.m.keys()]; }
  get<T>(key: string, def?: T): T { return (this.m.has(key) ? this.m.get(key) : def) as T; }
  update(key: string, value: unknown): Thenable<void> { this.m.set(key, value); return Promise.resolve(); }
}

suite('LIVE write path on a throwaway project', function () {
  this.timeout(300000);
  let token = '';
  let login = '';
  let projectId = '';
  let projectNumber = 0;

  suiteSetup(async function () {
    if (process.env.GH_LIVE_WRITE !== '1') { this.skip(); }
    token = await getToken();
    const v = await gql(token, 'query { viewer { id login } }', {});
    login = v.viewer.login;
    const created = await gql(token,
      'mutation($owner: ID!, $title: String!) { createProjectV2(input: { ownerId: $owner, title: $title }) { projectV2 { id number } } }',
      { owner: v.viewer.id, title: `gh-projects-tree e2e ${new Date().toISOString()}` });
    projectId = created.createProjectV2.projectV2.id;
    projectNumber = created.createProjectV2.projectV2.number;
    for (const [name, dataType] of [['Estimate', 'NUMBER'], ['Due', 'DATE']]) {
      await gql(token,
        'mutation($p: ID!, $n: String!, $t: ProjectV2CustomFieldType!) { createProjectV2Field(input: { projectId: $p, name: $n, dataType: $t }) { clientMutationId } }',
        { p: projectId, n: name, t: dataType });
    }
  });

  suiteTeardown(async function () {
    if (projectId) {
      await gql(token, 'mutation($p: ID!) { deleteProjectV2(input: { projectId: $p }) { clientMutationId } }', { p: projectId });
    }
  });

  test('drafts, moves (top / middle / empty column / end), number 0 + clear, date + clear', async () => {
    const memento = new MemoryMemento();
    await memento.update('ghProjects.activeNumber', projectNumber);
    const provider = new ProjectsProvider(memento, undefined, n => loadProject(token, login, n, 'user'));
    const posted: any[] = [];
    const adapter = sourceAdapter(provider);
    const c = new BoardController(githubBoardApi(), {
      snapshot: adapter.snapshot,
      reload: adapter.reload,
      post: m => posted.push(m),
      openUrl: () => undefined,
      pickProject: async () => undefined,
      listProjects: async () => []
    });
    const loaded = await provider.load({ force: true });
    assert.ok(loaded.ok, loaded.error);

    const model = (): BoardModel => provider.getData()!.model!;
    const view = () => model().views.find(v => v.layout === 'BOARD' && v.colFieldId)!;
    const status = () => model().fields.find(f => f.id === view().colFieldId)!;
    const opt = (name: string) => status().options!.find(o => o.name === name)!.id;
    const ctx = () => ({ projectId: model().projectId, generation: provider.snapshot().generation });
    const titles = (colName: string) => model().items.filter(i => L.optionOf(i, status().id) === opt(colName)).map(i => i.title);
    const idOf = (title: string) => model().items.find(i => i.title === title)!.id;
    const ok = (opId: string) => {
      const r = posted.find(p => p.type === 'opResult' && p.opId === opId);
      assert.ok(r, `no result for ${opId}`);
      assert.strictEqual(r.status, 'ok', `${opId}: ${r.message}`);
    };

    // A fresh project has only a table view: the synthetic Status board is used.
    assert.strictEqual(view().synthetic, true, 'synthetic board view for a project without board views');
    const todo = opt('Todo');
    const inProgress = opt('In Progress');

    for (const t of ['A', 'B', 'C', 'T']) {
      await c.handle({ type: 'addDraft', opId: `add-${t}`, ctx: ctx(), title: t, viewNumber: view().number, colFieldId: status().id, colOptionId: todo });
      ok(`add-${t}`);
    }
    const dump = () => JSON.stringify({
      items: model().items.map(i => `${i.title}:${L.optionOf(i, status().id) ? status().options!.find(o => o.id === L.optionOf(i, status().id))!.name : '-'}`),
      msgs: posted.filter(p => p.type !== 'data').map(p => `${p.type}:${p.opId || ''}:${p.status || ''}:${p.message || ''}`)
    });
    assert.deepStrictEqual(titles('Todo'), ['A', 'B', 'C', 'T'], 'new drafts land at the bottom of the column ' + dump());

    // Drag T to the top of Todo (line above A).
    const move = async (opId: string, title: string, col: string, beforeTitle: string | null) => {
      const cellIds = model().items.filter(i => L.optionOf(i, status().id) === opt(col)).map(i => i.id);
      const d = L.computeDrop(cellIds, idOf(title), beforeTitle ? idOf(beforeTitle) : null);
      await c.handle({ type: 'move', opId, ctx: ctx(), itemId: idOf(title), viewNumber: view().number, colFieldId: status().id, colOptionId: opt(col), afterId: d.afterId, positionChange: d.positionChange });
      ok(opId);
    };
    await move('top', 'T', 'Todo', 'A');
    assert.deepStrictEqual(titles('Todo'), ['T', 'A', 'B', 'C'], 'top');
    await move('middle', 'T', 'Todo', 'B');
    assert.deepStrictEqual(titles('Todo'), ['A', 'T', 'B', 'C'], 'middle');
    assert.deepStrictEqual(titles('In Progress'), [], 'target column is empty');
    await move('empty', 'T', 'In Progress', null);
    assert.deepStrictEqual(titles('In Progress'), ['T'], 'moved into empty column');
    assert.deepStrictEqual(titles('Todo'), ['A', 'B', 'C']);
    await move('end', 'T', 'Todo', null);
    assert.deepStrictEqual(titles('Todo'), ['A', 'B', 'C', 'T'], 'end');
    assert.strictEqual(L.optionOf(model().items.find(i => i.title === 'T')!, status().id), todo);
    void inProgress;

    const est = model().fields.find(f => f.name === 'Estimate')!;
    const due = model().fields.find(f => f.name === 'Due')!;
    const val = (f: string) => model().items.find(i => i.title === 'T')!.values[f];
    await c.handle({ type: 'setField', opId: 'est0', ctx: ctx(), itemId: idOf('T'), fieldId: est.id, value: { number: 0 } });
    ok('est0');
    assert.deepStrictEqual(val(est.id), { number: 0 }, 'Estimate 0 is stored as a value');
    await c.handle({ type: 'setField', opId: 'estClear', ctx: ctx(), itemId: idOf('T'), fieldId: est.id, value: null });
    ok('estClear');
    assert.strictEqual(val(est.id), undefined, 'Estimate cleared');
    await c.handle({ type: 'setField', opId: 'due', ctx: ctx(), itemId: idOf('T'), fieldId: due.id, value: { date: '2027-01-15' } });
    ok('due');
    assert.deepStrictEqual(val(due.id), { date: '2027-01-15' });
    await c.handle({ type: 'setField', opId: 'dueClear', ctx: ctx(), itemId: idOf('T'), fieldId: due.id, value: null });
    ok('dueClear');
    assert.strictEqual(val(due.id), undefined);

    // Clearing the column field moves the card to "No Status".
    const tId = idOf('T');
    await c.handle({ type: 'move', opId: 'nostatus', ctx: ctx(), itemId: tId, viewNumber: view().number, colFieldId: status().id, colOptionId: null, afterId: null, positionChange: false });
    ok('nostatus');
    assert.strictEqual(L.optionOf(model().items.find(i => i.id === tId)!, status().id), null);
    assert.ok(!posted.some(p => p.type === 'unsynced'), 'no unsynced banner');
  });
});
