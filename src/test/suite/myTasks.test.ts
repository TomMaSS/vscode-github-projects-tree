import * as assert from 'assert';
import { toBoardModel, BoardModel } from '../../model';
import { myTaskGroups, groupField, isMine } from '../../myTasks';
import { rawProject, rawNoBoardView, rawNoSelect } from '../fixtures/project';

const me = { login: 'Alice', avatar: '' };

function withAssignee(m: BoardModel, ids: string[]): BoardModel {
  return { ...m, items: m.items.map(i => ids.includes(i.id) ? { ...i, assignees: [me] } : i) };
}

suite('My tasks', () => {
  test('only open items assigned to me, login compared case-insensitively', () => {
    const m = toBoardModel(rawProject());
    assert.ok(isMine(m.items.find(i => i.id === 'I1')!, 'ALICE'));
    const groups = myTaskGroups(m, 'alice');
    assert.deepStrictEqual(groups.map(g => [g.name, g.items.map(i => i.id)]), [['Todo', ['I1']]]);
  });

  test('groups follow the option order; closed and merged items are left out', () => {
    // I3 is a merged PR, I5 a closed issue: assigned to me but not open.
    const m = withAssignee(toBoardModel(rawProject()), ['I2', 'I3', 'I4', 'I5']);
    const groups = myTaskGroups(m, 'alice');
    assert.deepStrictEqual(groups.map(g => g.name), ['Todo', 'No Status']);
    assert.deepStrictEqual(groups[0].items.map(i => i.id), ['I1', 'I2']);
    assert.deepStrictEqual(groups[1].items.map(i => i.id), ['I4']);
    assert.strictEqual(groups[0].color, 'GRAY');
    assert.strictEqual(groups[1].optionId, null);
  });

  test('nothing assigned → no groups (the view shows its empty message)', () => {
    assert.deepStrictEqual(myTaskGroups(toBoardModel(rawProject()), 'bob'), []);
  });

  test('groups by the first board view column field; falls back to Status', () => {
    assert.strictEqual(groupField(toBoardModel(rawProject()))!.name, 'Status');
    assert.strictEqual(groupField(toBoardModel(rawNoBoardView()))!.name, 'Status');
  });

  test('project without single-select fields → one flat group', () => {
    const m = toBoardModel(rawNoSelect());
    const mine = withAssignee(m, m.items.map(i => i.id));
    const groups = myTaskGroups(mine, 'alice');
    assert.ok(groups.length <= 1);
    if (groups.length) { assert.strictEqual(groups[0].name, 'Assigned to me'); }
  });
});
