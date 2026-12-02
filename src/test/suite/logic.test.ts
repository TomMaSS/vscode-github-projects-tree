import * as assert from 'assert';
import * as path from 'path';
import { toBoardModel } from '../../model';
import { rawProject } from '../fixtures/project';

// The webview's pure logic module (UMD), loaded the same way the tests ship it.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const L = require(path.join(__dirname, '..', '..', '..', 'media', 'board', 'logic.js'));

suite('Board webview logic', () => {
  test('computeDrop: top of a non-empty cell → afterId null', () => {
    assert.deepStrictEqual(L.computeDrop(['a', 'b'], 'x', 'a'), { afterId: null, positionChange: true, index: 0 });
  });
  test('computeDrop: middle and end use the previous card', () => {
    assert.strictEqual(L.computeDrop(['a', 'b', 'c'], 'x', 'c').afterId, 'b');
    assert.strictEqual(L.computeDrop(['a', 'b', 'c'], 'x', null).afterId, 'c');
  });
  test('computeDrop: empty cell → no position write', () => {
    assert.deepStrictEqual(L.computeDrop([], 'x', null), { afterId: null, positionChange: false, index: 0 });
    assert.strictEqual(L.computeDrop(['x'], 'x', null).positionChange, false, 'only the dragged card is in the cell');
  });
  test('computeDrop: dragged card is excluded; same spot is a no-op', () => {
    // a b c, drag b and drop it back between a and c
    assert.strictEqual(L.computeDrop(['a', 'b', 'c'], 'b', 'c').positionChange, false);
    // insertion line right above b itself is also the same spot
    assert.strictEqual(L.computeDrop(['a', 'b', 'c'], 'b', 'b').positionChange, false);
    // move b to the end: after c
    assert.deepStrictEqual(L.computeDrop(['a', 'b', 'c'], 'b', null), { afterId: 'c', positionChange: true, index: 2 });
    // move c to the top
    assert.deepStrictEqual(L.computeDrop(['a', 'b', 'c'], 'c', 'a'), { afterId: null, positionChange: true, index: 0 });
  });
  test('applyPosition mirrors the server move', () => {
    const items = ['a', 'b', 'c', 'd'].map(id => ({ id }));
    assert.deepStrictEqual(L.applyPosition(items, 'd', null).map((i: any) => i.id), ['d', 'a', 'b', 'c']);
    assert.deepStrictEqual(L.applyPosition(items, 'a', 'c').map((i: any) => i.id), ['b', 'c', 'a', 'd']);
  });
  test('filter: text, field:value, negation, no:, is:, assignee:', () => {
    const m = toBoardModel(rawProject());
    const ids = (q: string) => L.filterItems(m, q).map((i: any) => i.id);
    assert.deepStrictEqual(ids(''), ['I1', 'I2', 'I3', 'I4', 'I5']);
    assert.deepStrictEqual(ids('first'), ['I1']);
    assert.deepStrictEqual(ids('status:todo'), ['I1', 'I2']);
    assert.deepStrictEqual(ids('-status:todo'), ['I3', 'I4', 'I5']);
    assert.deepStrictEqual(ids('no:priority'), ['I2', 'I4', 'I5']);
    assert.deepStrictEqual(ids('is:draft'), ['I4']);
    assert.deepStrictEqual(ids('assignee:alice'), ['I1']);
    assert.deepStrictEqual(ids('estimate:0'), ['I2']);
    assert.deepStrictEqual(ids('priority:p0,p1 status:done'), ['I3']);
  });
  test('groupsOf adds "No X" only when some item lacks a value', () => {
    const m = toBoardModel(rawProject());
    const cols = L.groupsOf(m, 'F_STATUS', m.items);
    assert.deepStrictEqual(cols.map((c: any) => c.name), ['Todo', 'Doing', 'Done', 'No Status']);
    assert.strictEqual(cols[3].optionId, null);
    const noDraft = m.items.filter(i => i.id !== 'I4');
    assert.deepStrictEqual(L.groupsOf(m, 'F_STATUS', noDraft).map((c: any) => c.name), ['Todo', 'Doing', 'Done']);
  });
  test('parseNumber: 0 is valid, empty and garbage are errors', () => {
    assert.deepStrictEqual(L.parseNumber('0'), { ok: true, value: 0 });
    assert.deepStrictEqual(L.parseNumber(' -2.5 '), { ok: true, value: -2.5 });
    assert.strictEqual(L.parseNumber('').ok, false);
    assert.strictEqual(L.parseNumber('1e3').ok, false);
    assert.strictEqual(L.parseNumber('12abc').ok, false);
  });
  test('isValidDate rejects impossible dates', () => {
    assert.strictEqual(L.isValidDate('2026-02-28'), true);
    assert.strictEqual(L.isValidDate('2026-02-30'), false);
    assert.strictEqual(L.isValidDate('26-1-1'), false);
  });
  test('segments scale to at most 20', () => {
    assert.deepStrictEqual(L.segments(9, 4), { n: 9, on: 4 });
    assert.deepStrictEqual(L.segments(40, 10), { n: 20, on: 5 });
    assert.deepStrictEqual(L.segments(0, 0), { n: 0, on: 0 });
  });
});
