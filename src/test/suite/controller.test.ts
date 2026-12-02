import * as assert from 'assert';
import { BoardController, BoardApi, BoardHost, ReloadResult, Snapshot, valueIs, positionIs } from '../../boardController';
import { toBoardModel } from '../../model';
import { rawProject } from '../fixtures/project';

interface Call { fn: string; args: unknown[]; }

function setup(opts: { failOn?: string; reload?: (accept?: (m: any) => boolean) => Promise<ReloadResult>; delayMs?: number; retryDelaysMs?: number[] } = {}) {
  const calls: Call[] = [];
  const posted: any[] = [];
  let model = toBoardModel(rawProject());
  let generation = 1;
  let draftSeq = 0;
  const rec = (fn: string) => async (...args: unknown[]) => {
    calls.push({ fn, args });
    if (opts.delayMs) { await new Promise(r => setTimeout(r, opts.delayMs)); }
    if (opts.failOn === fn) { throw new Error(`${fn} boom`); }
  };
  const api: BoardApi = {
    setOption: rec('setOption'), setNumber: rec('setNumber'), setDate: rec('setDate'),
    clear: rec('clear'), setPosition: rec('setPosition'),
    addDraft: async (...args: unknown[]) => {
      calls.push({ fn: 'addDraft', args });
      if (opts.failOn === 'addDraft') { throw new Error('addDraft boom'); }
      return `DRAFT_${++draftSeq}`;
    },
    detail: async () => ({ title: 't', bodyHtml: '<p>b</p>', comments: [] })
  };
  let reloads = 0;
  const host: BoardHost = {
    snapshot: (): Snapshot => ({ model, generation, stale: false }),
    reload: async (accept?: (m: any) => boolean) => { reloads++; calls.push({ fn: accept ? 'reload?' : 'reload', args: [] }); generation++; return opts.reload ? opts.reload(accept) : { ok: true }; },
    post: m => posted.push(m),
    openUrl: url => calls.push({ fn: 'openUrl', args: [url] }),
    pickProject: async n => { calls.push({ fn: 'pickProject', args: [n] }); },
    listProjects: async () => [{ number: 42, title: 'Test project' }]
  };
  const sleeps: number[] = [];
  const c = new BoardController(api, host, { retryDelaysMs: opts.retryDelaysMs || [0, 10, 20], sleep: async ms => { sleeps.push(ms); } });
  const ctx = { projectId: 'PVT_TEST', generation: 1 };
  return {
    c, calls, posted, ctx,
    fns: () => calls.map(x => x.fn === 'reload?' ? 'reload' : x.fn),
    rawFns: () => calls.map(x => x.fn),
    results: () => posted.filter(p => p.type === 'opResult'),
    reloads: () => reloads,
    sleeps,
    setModel: (m: typeof model) => { model = m; }
  };
}

suite('Board controller (fake API)', () => {
  test('move across columns + lanes runs the full chain in order, then reloads', async () => {
    const t = setup();
    await t.c.handle({ type: 'move', opId: 'o1', ctx: t.ctx, itemId: 'I2', viewNumber: 2, colFieldId: 'F_STATUS', colOptionId: 'S_DOING', laneFieldId: 'F_PRIO', laneOptionId: 'P_1', afterId: 'I1', positionChange: true });
    assert.deepStrictEqual(t.fns(), ['setOption', 'setOption', 'setPosition', 'reload']);
    assert.deepStrictEqual(t.calls[0].args, ['PVT_TEST', 'I2', 'F_STATUS', 'S_DOING']);
    assert.deepStrictEqual(t.calls[1].args, ['PVT_TEST', 'I2', 'F_PRIO', 'P_1']);
    assert.deepStrictEqual(t.calls[2].args, ['PVT_TEST', 'I2', 'I1']);
    const r = t.results()[0];
    assert.strictEqual(r.status, 'ok');
    assert.deepStrictEqual(r.done, ['Status → Doing', 'Priority → P1', 'position']);
  });

  test('move to "No Status" clears the field; unchanged fields are not written', async () => {
    const t = setup();
    await t.c.handle({ type: 'move', opId: 'o1', ctx: t.ctx, itemId: 'I1', viewNumber: 1, colFieldId: 'F_STATUS', colOptionId: null, afterId: null, positionChange: false });
    assert.deepStrictEqual(t.fns(), ['clear', 'reload']);
    const t2 = setup();
    await t2.c.handle({ type: 'move', opId: 'o2', ctx: t2.ctx, itemId: 'I1', viewNumber: 1, colFieldId: 'F_STATUS', colOptionId: 'S_TODO', afterId: null, positionChange: true });
    assert.deepStrictEqual(t2.fns(), ['setPosition', 'reload'], 'reorder inside the same column writes only the position');
    assert.deepStrictEqual(t2.calls[0].args, ['PVT_TEST', 'I1', null]);
  });

  test('partial failure reports what was saved and forces a reload', async () => {
    const t = setup({ failOn: 'setPosition' });
    await t.c.handle({ type: 'move', opId: 'o1', ctx: t.ctx, itemId: 'I2', viewNumber: 1, colFieldId: 'F_STATUS', colOptionId: 'S_DONE', afterId: 'I3', positionChange: true });
    const r = t.results()[0];
    assert.strictEqual(r.status, 'partial');
    assert.deepStrictEqual(r.done, ['Status → Done']);
    assert.strictEqual(r.failed, 'position');
    assert.ok(/Status → Done — saved/.test(r.message) && /Not saved: position/.test(r.message), r.message);
    assert.deepStrictEqual(t.fns(), ['setOption', 'setPosition', 'reload']);
  });

  test('first-step failure is "failed" and still reloads', async () => {
    const t = setup({ failOn: 'setOption' });
    await t.c.handle({ type: 'setField', opId: 'o1', ctx: t.ctx, itemId: 'I1', fieldId: 'F_PRIO', value: { optionId: 'P_1' } });
    assert.strictEqual(t.results()[0].status, 'failed');
    assert.deepStrictEqual(t.fns(), ['setOption', 'reload']);
  });

  test('setField: clear sends null-clear, number 0 is a real value, dates validated', async () => {
    const t = setup();
    await t.c.handle({ type: 'setField', opId: 'a', ctx: t.ctx, itemId: 'I1', fieldId: 'F_EST', value: null });
    await t.c.handle({ type: 'setField', opId: 'b', ctx: t.ctx, itemId: 'I1', fieldId: 'F_EST', value: { number: 0 } });
    await t.c.handle({ type: 'setField', opId: 'c', ctx: t.ctx, itemId: 'I1', fieldId: 'F_DUE', value: { date: '2026-02-30' } });
    await t.c.handle({ type: 'setField', opId: 'd', ctx: t.ctx, itemId: 'I1', fieldId: 'F_DUE', value: { date: '2027-01-15' } });
    assert.deepStrictEqual(t.fns(), ['clear', 'reload', 'setNumber', 'reload', 'setDate', 'reload']);
    assert.deepStrictEqual(t.calls[2].args, ['PVT_TEST', 'I1', 'F_EST', 0]);
    assert.strictEqual(t.results().find(r => r.opId === 'c').status, 'failed');
  });

  test('addDraft: field step fails → reported once, draft never re-created', async () => {
    const t = setup({ failOn: 'setOption' });
    await t.c.handle({ type: 'addDraft', opId: 'n1', ctx: t.ctx, title: '  New thing ', viewNumber: 1, colFieldId: 'F_STATUS', colOptionId: 'S_DOING' });
    assert.deepStrictEqual(t.fns(), ['addDraft', 'setOption', 'reload']);
    assert.deepStrictEqual(t.calls[0].args, ['PVT_TEST', 'New thing']);
    assert.deepStrictEqual(t.calls[1].args, ['PVT_TEST', 'DRAFT_1', 'F_STATUS', 'S_DOING'], 'fields go to the created id');
    const r = t.results()[0];
    assert.strictEqual(r.status, 'partial');
    assert.strictEqual(r.createdItemId, 'DRAFT_1');
    assert.ok(/draft created — saved/.test(r.message), r.message);
    assert.strictEqual(t.calls.filter(c => c.fn === 'addDraft').length, 1);
  });

  test('two quick edits are serialized (second starts after the first finished)', async () => {
    const t = setup({ delayMs: 30 });
    const a = t.c.handle({ type: 'setField', opId: 'a', ctx: t.ctx, itemId: 'I1', fieldId: 'F_EST', value: { number: 1 } });
    const b = t.c.handle({ type: 'setField', opId: 'b', ctx: t.ctx, itemId: 'I1', fieldId: 'F_EST', value: { number: 2 } });
    await Promise.all([a, b]);
    assert.deepStrictEqual(t.fns(), ['setNumber', 'reload', 'setNumber', 'reload']);
    assert.deepStrictEqual(t.calls.filter(c => c.fn === 'setNumber').map(c => c.args[3]), [1, 2]);
    assert.deepStrictEqual(t.results().map(r => r.opId), ['a', 'b']);
  });

  test('rejected without any API call: wrong project, unknown item/field/option, type mismatch, wrong view fields', async () => {
    const t = setup();
    const bad = [
      { type: 'setField', opId: '1', ctx: { projectId: 'OTHER', generation: 1 }, itemId: 'I1', fieldId: 'F_EST', value: { number: 1 } },
      { type: 'setField', opId: '2', ctx: t.ctx, itemId: 'NOPE', fieldId: 'F_EST', value: { number: 1 } },
      { type: 'setField', opId: '3', ctx: t.ctx, itemId: 'I1', fieldId: 'F_NOPE', value: { number: 1 } },
      { type: 'setField', opId: '4', ctx: t.ctx, itemId: 'I1', fieldId: 'F_PRIO', value: { optionId: 'S_TODO' } },
      { type: 'setField', opId: '5', ctx: t.ctx, itemId: 'I1', fieldId: 'F_PRIO', value: { number: 1 } },
      { type: 'setField', opId: '6', ctx: t.ctx, itemId: 'I1', fieldId: 'F_NOTES', value: null },
      { type: 'move', opId: '7', ctx: t.ctx, itemId: 'I1', viewNumber: 1, colFieldId: 'F_PRIO', colOptionId: 'P_0', positionChange: false },
      { type: 'move', opId: '8', ctx: t.ctx, itemId: 'I1', viewNumber: 3, colFieldId: 'F_STATUS', colOptionId: 'S_DONE', positionChange: false },
      { type: 'move', opId: '9', ctx: t.ctx, itemId: 'I1', viewNumber: 1, colFieldId: 'F_STATUS', colOptionId: 'S_DONE', afterId: 'I1', positionChange: true },
      { type: 'move', opId: '10', ctx: t.ctx, itemId: 'I1', viewNumber: 1, colFieldId: 'F_STATUS', colOptionId: 'S_DONE', afterId: 'GHOST', positionChange: true },
      { type: 'addDraft', opId: '11', ctx: t.ctx, title: '   ', viewNumber: 1, colFieldId: 'F_STATUS', colOptionId: null }
    ];
    for (const m of bad) { await t.c.handle(m); }
    assert.deepStrictEqual(t.fns(), [], 'no API calls and no reloads for rejected messages');
    const rs = t.results();
    assert.strictEqual(rs.length, bad.length);
    assert.ok(rs.every(r => r.status === 'failed'));
    assert.ok(/Project changed/.test(rs[0].message));
  });

  test('reload failure after a write posts "unsynced" instead of claiming rollback', async () => {
    const t = setup({ failOn: 'setOption', reload: async () => ({ ok: false, error: 'network down' }) });
    await t.c.handle({ type: 'setField', opId: 'a', ctx: t.ctx, itemId: 'I1', fieldId: 'F_PRIO', value: { optionId: 'P_1' } });
    const kinds = t.posted.map(p => p.type);
    assert.deepStrictEqual(kinds, ['opResult', 'unsynced']);
    assert.ok(/network down/.test(t.posted[1].message));
  });

  test('superseded reload (project switched) is not reported as unsynced', async () => {
    const t = setup({ reload: async () => ({ ok: false, superseded: true }) });
    await t.c.handle({ type: 'setField', opId: 'a', ctx: t.ctx, itemId: 'I1', fieldId: 'F_EST', value: { number: 5 } });
    assert.deepStrictEqual(t.posted.map(p => p.type), ['opResult']);
  });

  test('openUrl only forwards github.com URLs; detail drops stale responses', async () => {
    const t = setup();
    await t.c.handle({ type: 'openUrl', url: 'https://github.com/o/r/issues/1' });
    await t.c.handle({ type: 'openUrl', url: 'https://evil.example/x' });
    assert.deepStrictEqual(t.calls.filter(c => c.fn === 'openUrl').map(c => c.args[0]), ['https://github.com/o/r/issues/1']);
    const first = t.c.handle({ type: 'detail', reqId: 'r1', ctx: t.ctx, itemId: 'I1' });
    const second = t.c.handle({ type: 'detail', reqId: 'r2', ctx: t.ctx, itemId: 'I2' });
    await Promise.all([first, second]);
    const details = t.posted.filter(p => p.type === 'detail');
    assert.deepStrictEqual(details.map(d => d.reqId), ['r2'], 'older detail response is dropped');
  });

  test('read-after-write: stale reads are not published; retries until GitHub shows the write', async () => {
    let n = 0;
    const t = setup({ reload: async accept => { n++; return accept && n < 3 ? { ok: false, notYet: true } : { ok: true }; } });
    await t.c.handle({ type: 'setField', opId: 'a', ctx: t.ctx, itemId: 'I1', fieldId: 'F_EST', value: { number: 7 } });
    assert.deepStrictEqual(t.rawFns(), ['setNumber', 'reload?', 'reload?', 'reload?']);
    assert.deepStrictEqual(t.sleeps, [10, 20], 'waits between retries');
    assert.ok(!t.posted.some(p => p.type === 'unsynced'));
  });

  test('read-after-write: GitHub never catches up → publish server data and say so', async () => {
    const t = setup({ reload: async accept => (accept ? { ok: false, notYet: true } : { ok: true }) });
    await t.c.handle({ type: 'addDraft', opId: 'n', ctx: t.ctx, title: 'X', viewNumber: 1, colFieldId: 'F_STATUS', colOptionId: 'S_TODO' });
    assert.deepStrictEqual(t.rawFns(), ['addDraft', 'setOption', 'reload?', 'reload?', 'reload?', 'reload']);
    const u = t.posted.find(p => p.type === 'unsynced');
    assert.ok(u && /does not show/.test(u.message), u && u.message);
  });

  test('checks: valueIs and positionIs read the server model', () => {
    const m = toBoardModel(rawProject());
    assert.strictEqual(valueIs('I1', 'F_STATUS', { optionId: 'S_TODO' })(m), true);
    assert.strictEqual(valueIs('I1', 'F_STATUS', { optionId: 'S_DONE' })(m), false);
    assert.strictEqual(valueIs('I2', 'F_EST', { number: 0 })(m), true);
    assert.strictEqual(valueIs('I2', 'F_PRIO', null)(m), true);
    assert.strictEqual(valueIs('I1', 'F_PRIO', null)(m), false);
    assert.strictEqual(valueIs('GHOST', 'F_PRIO', null)(m), false, 'missing item is never "consistent"');
    assert.strictEqual(valueIs('I1', 'F_DUE', { date: '2026-12-31' })(m), true);
    assert.strictEqual(positionIs('I1', null)(m), true);
    assert.strictEqual(positionIs('I3', 'I2')(m), true);
    assert.strictEqual(positionIs('I3', 'I1')(m), false);
  });
});

