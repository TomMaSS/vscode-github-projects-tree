import * as assert from 'assert';
import * as vscode from 'vscode';

const EXT_ID = 'tommass.gh-projects-tree';

suite('GitHub Projects Tree — integration (live project TomMaSS/projects/1)', () => {
  let api: any;

  suiteSetup(async function () {
    this.timeout(60000);
    const ext = vscode.extensions.getExtension(EXT_ID);
    assert.ok(ext, `extension ${EXT_ID} not found`);
    api = await ext!.activate();
    assert.ok(api && api.provider, 'activate() did not return provider API');
    // real network load against GitHub using GH_TOKEN
    await api.provider.load();
  });

  test('extension activates and registers all commands', async () => {
    const cmds = await vscode.commands.getCommands(true);
    for (const c of ['ghProjects.refresh', 'ghProjects.setStatus', 'ghProjects.open', 'ghProjects.openSettings']) {
      assert.ok(cmds.includes(c), `command ${c} not registered`);
    }
  });

  test('loads live project data with a Status field', () => {
    const data = api.provider.getData();
    assert.ok(data, 'no project data loaded (check GH_TOKEN scopes)');
    assert.ok(data.statusFieldId, 'Status field id missing');
    const names = data.statusOptions.map((o: any) => o.name);
    assert.ok(names.includes('Backlog'), 'expected Backlog status option');
    assert.ok(names.includes('Done'), 'expected Done status option');
    assert.ok(data.items.length > 0, 'project has no items');
  });

  test('TreeView root yields one column per status, counts sum to total', () => {
    const data = api.provider.getData();
    const cols = api.provider.getChildren();
    assert.ok(cols.length > 0, 'no columns produced');
    cols.forEach((c: any) => assert.strictEqual(c.kind, 'column'));

    // every real status option appears as a column
    const colNames = cols.map((c: any) => c.name);
    data.statusOptions.forEach((o: any) =>
      assert.ok(colNames.includes(o.name), `status "${o.name}" missing as column`)
    );

    // children grouping partitions all items exactly
    let sum = 0;
    for (const col of cols) {
      const children = api.provider.getChildren(col);
      children.forEach((n: any) => assert.strictEqual(n.kind, 'item'));
      sum += children.length;
    }
    assert.strictEqual(sum, data.items.length, 'grouped children do not cover all items');
  });

  test('item TreeItem renders label, icon and open command', () => {
    const cols = api.provider.getChildren();
    const firstWithItems = cols
      .map((c: any) => api.provider.getChildren(c))
      .find((arr: any[]) => arr.length > 0);
    assert.ok(firstWithItems, 'no column has items');
    const node = firstWithItems[0];
    const ti = api.provider.getTreeItem(node);
    assert.ok(ti.label && String(ti.label).length > 0, 'empty label');
    assert.ok(ti.iconPath instanceof vscode.ThemeIcon, 'icon is not a ThemeIcon');
    assert.strictEqual(ti.contextValue, 'ghItem');
    if (node.item.url) {
      assert.ok(ti.command, 'item has url but no open command');
      assert.strictEqual(ti.command.command, 'ghProjects.open');
      assert.strictEqual(ti.command.arguments[0].item.url, node.item.url);
    }
  });

  test('set-status builds a valid GraphQL mutation payload', () => {
    const data = api.provider.getData();
    const item = data.items[0];
    const target = data.statusOptions[0].name;
    const vars = api.buildStatusMutationVars(data, item.id, target);
    assert.strictEqual(vars.project, data.projectId);
    assert.strictEqual(vars.item, item.id);
    assert.strictEqual(vars.field, data.statusFieldId);
    const opt = data.statusOptions.find((o: any) => o.name === target);
    assert.strictEqual(vars.value, opt.id, 'mutation value must be the single-select option id');
    assert.throws(() => api.buildStatusMutationVars(data, item.id, '__nope__'), /unknown status option/);
  });
});
