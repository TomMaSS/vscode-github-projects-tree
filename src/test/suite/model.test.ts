import * as assert from 'assert';
import { toBoardModel, boardViews } from '../../model';
import { toProjectData } from '../../github';
import { rawProject, rawNoBoardView, rawNoSelect } from '../fixtures/project';

suite('Board model mapping', () => {
  test('columns come from verticalGroupByFields, lanes from groupByFields (board views only)', () => {
    const m = toBoardModel(rawProject());
    const byNum = (n: number) => m.views.find(v => v.number === n)!;
    assert.strictEqual(byNum(1).layout, 'BOARD');
    assert.strictEqual(byNum(1).colFieldId, 'F_STATUS');
    assert.strictEqual(byNum(1).laneFieldId, undefined);
    assert.strictEqual(byNum(2).laneFieldId, 'F_PRIO');
    assert.strictEqual(byNum(3).layout, 'TABLE');
    assert.strictEqual(byNum(3).colFieldId, undefined);
    assert.deepStrictEqual(boardViews(m).map(v => v.number), [1, 2]);
    assert.strictEqual(m.info, undefined);
  });

  test('items: values keyed by field id, states normalised, inaccessible content skipped', () => {
    const m = toBoardModel(rawProject());
    assert.deepStrictEqual(m.items.map(i => i.id), ['I1', 'I2', 'I3', 'I4', 'I5']);
    const i1 = m.items[0];
    assert.deepStrictEqual(i1.values, { F_STATUS: { optionId: 'S_TODO' }, F_PRIO: { optionId: 'P_0' }, F_EST: { number: 3 }, F_DUE: { date: '2026-12-31' } });
    assert.deepStrictEqual(i1.assignees, [{ login: 'alice', avatar: 'https://avatars.githubusercontent.com/u/1' }]);
    assert.deepStrictEqual(i1.sub, { total: 4, completed: 1, percent: 25 });
    assert.strictEqual(i1.prs[0].number, 9);
    assert.deepStrictEqual(m.items[1].values.F_EST, { number: 0 }, 'zero must survive (not treated as empty)');
    assert.strictEqual(m.items[2].state, 'merged');
    assert.strictEqual(m.items[3].type, 'DraftIssue');
    assert.strictEqual(m.items[4].stateReason, 'NOT_PLANNED');
    assert.strictEqual(m.workflows, 2, 'only enabled workflows are counted');
    const status = m.fields.find(f => f.id === 'F_STATUS')!;
    assert.deepStrictEqual(status.options!.map(o => o.color), ['GRAY', 'BLUE', 'GREEN']);
    assert.strictEqual(m.fields.find(f => f.id === 'F_PRS')!.dataType, 'LINKED_PULL_REQUESTS');
  });

  test('project without board views gets a synthetic Status board and an info line', () => {
    const m = toBoardModel(rawNoBoardView());
    const bv = boardViews(m);
    assert.strictEqual(bv.length, 1);
    assert.strictEqual(bv[0].synthetic, true);
    assert.strictEqual(bv[0].colFieldId, 'F_STATUS');
    assert.ok(m.info && m.info.includes('Status'));
    assert.ok(m.views.some(v => v.layout === 'TABLE'), 'real views stay as (disabled) tabs');
  });

  test('project without single-select fields yields an empty state, not a broken board', () => {
    const m = toBoardModel(rawNoSelect());
    assert.ok(m.emptyReason);
    assert.strictEqual(boardViews(m).length, 0);
  });

  test('board view with a non-select column field falls back to Status', () => {
    const raw = rawProject();
    raw.views.nodes[0].verticalGroupByFields = { nodes: [{ id: 'F_EST' }] };
    assert.strictEqual(toBoardModel(raw).views[0].colFieldId, 'F_STATUS');
  });

  test('legacy tree shape is unchanged by the richer payload', () => {
    const d = toProjectData(rawProject());
    assert.strictEqual(d.projectId, 'PVT_TEST');
    assert.deepStrictEqual(d.singleSelectFields.map(f => f.name), ['Status', 'Priority']);
    assert.deepStrictEqual(d.singleSelectFields[0].options[0], { id: 'S_TODO', name: 'Todo' });
    assert.strictEqual(d.statusFieldId, 'F_STATUS');
    const i1 = d.items.find(i => i.id === 'I1')!;
    assert.deepStrictEqual(i1.singleSelects, { F_STATUS: 'Todo', F_PRIO: 'P0' });
    assert.deepStrictEqual(i1.assignees, ['alice']);
    assert.strictEqual(i1.contentType, 'Issue');
    assert.strictEqual(i1.typeIcon, 'issues');
    assert.strictEqual(d.items.find(i => i.id === 'I3')!.typeIcon, 'git-merge');
  });
});
