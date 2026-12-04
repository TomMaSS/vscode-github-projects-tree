import * as assert from 'assert';
import * as vscode from 'vscode';
import {
  buildSelectMutationVars, buildNumberVars, buildDateVars, buildClearVars, buildPositionVars, buildOptionVars,
  fetchProjectRaw, gql, getToken, getViewerLogin
} from '../../github';
import { toBoardModel, boardViews } from '../../model';

const EXT_ID = 'tommass.projects-board-for-github';

// Live project used by these tests. Defaults: the token owner's project #1.
// GH_TEST_OWNER / GH_TEST_OWNER_TYPE / GH_TEST_PROJECT override it.
// GH_TEST_PAGED_PROJECT (same owner) enables the pagination check; it needs
// a project with more than 100 items.
const TEST_PROJECT = Number(process.env.GH_TEST_PROJECT || 1);
const PAGED_PROJECT = Number(process.env.GH_TEST_PAGED_PROJECT || 0);

async function testOwner(token: string): Promise<{ login: string; type: 'user' | 'org' }> {
  const login = process.env.GH_TEST_OWNER || await getViewerLogin(token);
  return { login, type: process.env.GH_TEST_OWNER_TYPE === 'org' ? 'org' : 'user' };
}

suite('Live integration (token owner project, see GH_TEST_PROJECT)', () => {
  let api: any;

  suiteSetup(async function () {
    this.timeout(60000);
    const ext = vscode.extensions.getExtension(EXT_ID);
    assert.ok(ext, `extension ${EXT_ID} not found`);
    api = await ext!.activate();
    assert.ok(api && api.provider, 'activate() did not return provider');
    const owner = await testOwner(await getToken());
    const r = await api.provider.setActive({ number: TEST_PROJECT, owner });
    assert.ok(r.ok, `could not load ${owner.login} project #${TEST_PROJECT}: ${r.error}`);
  });

  test('registers all commands', async () => {
    const cmds = await vscode.commands.getCommands(true);
    for (const c of [
      'ghProjects.refresh', 'ghProjects.selectProject', 'ghProjects.groupBy',
      'ghProjects.filter', 'ghProjects.createIssue', 'ghProjects.changeField',
      'ghProjects.setStatus', 'ghProjects.openDetail', 'ghProjects.open', 'ghProjects.openBoard'
    ]) {
      assert.ok(cmds.includes(c), `missing command ${c}`);
    }
  });

  test('loads project with multiple single-select fields', () => {
    const data = api.provider.getData();
    assert.ok(data, 'no data');
    const names = data.singleSelectFields.map((f: any) => f.name);
    assert.ok(names.includes('Status'), 'Status field missing');
    assert.ok(data.statusFieldId, 'statusFieldId missing');
    assert.ok(data.items.length > 0, 'no items');
    // items carry per-field single-select map + assignees array
    const anyItem = data.items[0];
    assert.ok(typeof anyItem.singleSelects === 'object');
    assert.ok(Array.isArray(anyItem.assignees));
  });

  test('default grouping (Status) partitions all items', () => {
    const data = api.provider.getData();
    const cols = api.provider.getChildren();
    assert.ok(cols.length > 0, 'no columns');
    let sum = 0;
    for (const col of cols) {
      const kids = api.provider.getChildren(col);
      kids.forEach((n: any) => assert.strictEqual(n.kind, 'item'));
      sum += kids.length;
    }
    assert.strictEqual(sum, data.items.length, 'grouping lost items');
  });

  test('re-grouping by another field keeps every item', async () => {
    const data = api.provider.getData();
    const other = data.singleSelectFields.find((f: any) => f.name !== 'Status');
    if (!other) { return; } // project may have only Status
    await api.provider.setGroupBy(other.id);
    const cols = api.provider.getChildren();
    let sum = 0;
    for (const col of cols) { sum += api.provider.getChildren(col).length; }
    assert.strictEqual(sum, data.items.length, `regroup by ${other.name} lost items`);
    await api.provider.setGroupBy(data.statusFieldId); // restore
  });

  test('item TreeItem renders label, icon and detail command', () => {
    const cols = api.provider.getChildren();
    const withItems = cols
      .map((c: any) => api.provider.getChildren(c))
      .find((a: any[]) => a.length > 0);
    assert.ok(withItems, 'no items in any column');
    const ti = api.provider.getTreeItem(withItems[0]);
    assert.ok(String(ti.label).length > 0, 'empty label');
    assert.ok(ti.iconPath instanceof vscode.ThemeIcon, 'icon not ThemeIcon');
    assert.strictEqual(ti.command.command, 'ghProjects.openDetail');
    assert.strictEqual(ti.contextValue, 'ghItem');
  });

  test('buildSelectMutationVars resolves option id and rejects bad input', () => {
    const data = api.provider.getData();
    const field = data.singleSelectFields.find((f: any) => f.id === data.statusFieldId);
    const item = data.items[0];
    const optName = field.options[0].name;
    const vars = buildSelectMutationVars(data, item.id, field.id, optName);
    assert.strictEqual(vars.project, data.projectId);
    assert.strictEqual(vars.item, item.id);
    assert.strictEqual(vars.field, field.id);
    assert.strictEqual(vars.value, field.options[0].id);
    assert.throws(() => buildSelectMutationVars(data, item.id, field.id, '__nope__'), /unknown option/);
  });

  test('detail panel renders GitHub markdown (headings, code) under CSP', async function () {
    this.timeout(30000);
    const data = api.provider.getData();
    const item = data.items.find((i: any) => i.number === 31) || data.items.find((i: any) => i.contentType === 'Issue');
    assert.ok(item, 'no issue item');
    await vscode.commands.executeCommand('ghProjects.openDetail', { kind: 'item', item });
    const html: string = api.detailHtmlNow();
    assert.ok(html, 'panel has no html');
    assert.ok(html.includes('Content-Security-Policy'), 'missing CSP');
    assert.ok(html.includes('class="markdown-body"'), 'missing markdown container');
    if (item.number === 31) {
      assert.ok(/<h2[ >]/.test(html), 'markdown headings not rendered');
      assert.ok(/<pre[ >]/.test(html), 'code blocks not rendered');
    }
  });

  test('detail panel always targets the most recently opened item', async function () {
    this.timeout(30000);
    const items = api.provider.getData().items;
    const a = items[0];
    const b = items[1];
    await vscode.commands.executeCommand('ghProjects.openDetail', { kind: 'item', item: a });
    await vscode.commands.executeCommand('ghProjects.openDetail', { kind: 'item', item: b });
    assert.strictEqual(api.detailTargetId(), b.id, 'panel still bound to previous item');
  });

  test('All Items tree: only groups (picker moved to the Project section), collapsed by default', () => {
    const root = api.provider.getChildren();
    assert.ok(root.length > 0 && root.every((n: any) => n.kind === 'column'), 'only group rows at the root');
    const ti = api.provider.getTreeItem(root[0]);
    assert.strictEqual(ti.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
  });

  test('sidebar: Project section and My tasks follow the loaded project', async function () {
    this.timeout(30000);
    await api.refreshSidebar();
    const data = api.provider.getData();
    const state = await api.home.update();
    assert.strictEqual(state.step, 'project');
    assert.strictEqual(state.project.title, data.title);
    assert.strictEqual(state.project.number, data.number);
    assert.ok(state.views.some((v: any) => v.board), 'at least one view opens on the board');

    const login = await getViewerLogin(await getToken());
    const expected = data.model.items.filter((i: any) => i.state === 'open' &&
      i.assignees.some((a: any) => a.login.toLowerCase() === login.toLowerCase())).length;
    assert.strictEqual(api.mine.count(), expected, 'My tasks = open items assigned to the token owner');
    for (const g of api.mine.getChildren()) {
      for (const n of api.mine.getChildren(g)) {
        const ti = api.mine.getTreeItem(n);
        assert.strictEqual(ti.command.command, 'ghProjects.openDetail');
        assert.strictEqual(ti.contextValue, 'ghItem', 'inline actions work in My tasks too');
      }
    }
  });

  test('mutation var builders validate input', () => {
    assert.deepStrictEqual(buildOptionVars('P', 'I', 'F', 'O'), { project: 'P', item: 'I', field: 'F', value: { singleSelectOptionId: 'O' } });
    assert.deepStrictEqual(buildNumberVars('P', 'I', 'F', 0).value, { number: 0 });
    assert.throws(() => buildNumberVars('P', 'I', 'F', NaN));
    assert.deepStrictEqual(buildDateVars('P', 'I', 'F', '2026-12-31').value, { date: '2026-12-31' });
    assert.throws(() => buildDateVars('P', 'I', 'F', '2026-13-01'));
    assert.deepStrictEqual(buildClearVars('P', 'I', 'F'), { project: 'P', item: 'I', field: 'F' });
    assert.throws(() => buildClearVars('P', '', 'F'));
    assert.deepStrictEqual(buildPositionVars('P', 'I', null), { project: 'P', item: 'I', after: null });
    assert.deepStrictEqual(buildPositionVars('P', 'I', 'J'), { project: 'P', item: 'I', after: 'J' });
    assert.throws(() => buildPositionVars('P', 'I', 'I'));
  });

  test('live read-only: a large project loads every page, board views and option colours', async function () {
    if (!PAGED_PROJECT) { this.skip(); }
    this.timeout(120000);
    const token = await getToken();
    const owner = await testOwner(token);
    const root = owner.type === 'org' ? 'organization' : 'user';
    const raw = await fetchProjectRaw(token, owner.login, PAGED_PROJECT, owner.type);
    const count = await gql(token,
      `query($l: String!, $n: Int!) { o: ${root}(login: $l) { projectV2(number: $n) { items { totalCount } } } }`,
      { l: owner.login, n: PAGED_PROJECT });
    const total = count.o.projectV2.items.totalCount;
    assert.ok(total > 100, 'needs more than two pages to be a pagination test');
    assert.strictEqual(raw.items.nodes.length, total, 'every page fetched');
    const m = toBoardModel(raw);
    const bv = boardViews(m);
    assert.ok(bv.length >= 1, 'at least one board view');
    assert.ok(bv.every(v => !!v.colFieldId));
    const status = m.fields.find(f => f.name === 'Status')!;
    assert.ok(status.options!.length > 0 && status.options!.every(o => !!o.color));
  });
});

