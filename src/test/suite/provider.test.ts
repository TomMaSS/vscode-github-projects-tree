import * as assert from 'assert';
import * as vscode from 'vscode';
import { ProjectsProvider, LoadEvent, NO_PROJECT } from '../../extension';
import { ProjectData, toProjectData } from '../../github';
import { toBoardModel } from '../../model';
import { rawProject } from '../fixtures/project';

class MemoryMemento implements vscode.Memento {
  private m = new Map<string, unknown>();
  constructor(init: Record<string, unknown> = {}) { Object.entries(init).forEach(([k, v]) => this.m.set(k, v)); }
  keys(): readonly string[] { return [...this.m.keys()]; }
  get<T>(key: string, def?: T): T { return (this.m.has(key) ? this.m.get(key) : def) as T; }
  update(key: string, value: unknown): Thenable<void> { this.m.set(key, value); return Promise.resolve(); }
}

function data(number: number, title: string): ProjectData {
  const raw = rawProject({ id: `PVT_${number}`, number, title });
  return { ...toProjectData(raw), model: toBoardModel(raw) };
}

/** Loader whose calls resolve only when the test says so. */
function deferredLoader() {
  const calls: { n: number; resolve: (d: ProjectData) => void; reject: (e: Error) => void }[] = [];
  const loader = (n: number) => new Promise<ProjectData>((resolve, reject) => calls.push({ n, resolve, reject }));
  return { loader, calls };
}

const tick = () => new Promise(r => setTimeout(r, 0));

suite('Provider load freshness', () => {
  test('non-forced loads for the same project share one request', async () => {
    const d = deferredLoader();
    const p = new ProjectsProvider(new MemoryMemento({ 'ghProjects.activeNumber': 1 }), undefined, d.loader);
    const a = p.load(); const b = p.load();
    await tick();
    assert.strictEqual(d.calls.length, 1);
    d.calls[0].resolve(data(1, 'One'));
    assert.deepStrictEqual(await a, await b);
  });

  test('project switch during a load drops the old result', async () => {
    const d = deferredLoader();
    const p = new ProjectsProvider(new MemoryMemento({ 'ghProjects.activeNumber': 1 }), undefined, d.loader);
    const first = p.load();
    const switched = p.setActive({ number: 2 });
    await tick(); await tick();
    assert.deepStrictEqual(d.calls.map(c => c.n), [1, 2]);
    d.calls[1].resolve(data(2, 'Two'));
    assert.strictEqual((await switched).ok, true);
    d.calls[0].resolve(data(1, 'One'));
    const r1 = await first;
    assert.strictEqual(r1.superseded, true);
    assert.strictEqual(p.getData()!.number, 2, 'late result for project 1 must not overwrite project 2');
  });

  test('forced load (after a write) wins over an older in-flight load, in either finish order', async () => {
    for (const order of ['newFirst', 'oldFirst']) {
      const d = deferredLoader();
      const p = new ProjectsProvider(new MemoryMemento({ 'ghProjects.activeNumber': 1 }), undefined, d.loader);
      const events: LoadEvent[] = [];
      p.onDidLoad(e => events.push(e));
      const old = p.load();
      const fresh = p.load({ force: true });
      await tick();
      assert.strictEqual(d.calls.length, 2, 'force must start a new request');
      const before = data(1, 'before write');
      const after = data(1, 'after write');
      if (order === 'newFirst') { d.calls[1].resolve(after); await fresh; d.calls[0].resolve(before); await old; }
      else { d.calls[0].resolve(before); await old; d.calls[1].resolve(after); await fresh; }
      assert.strictEqual(p.getData()!.title, 'after write', order);
      assert.strictEqual(events.length, 1, `${order}: only the fresh result is published`);
    }
  });

  test('an error keeps the last good data and marks it stale', async () => {
    const d = deferredLoader();
    const p = new ProjectsProvider(new MemoryMemento({ 'ghProjects.activeNumber': 1 }), undefined, d.loader);
    const ok = p.load(); await tick(); d.calls[0].resolve(data(1, 'One')); await ok;
    const genOk = p.snapshot().generation;
    const bad = p.load({ force: true }); await tick(); d.calls[1].reject(new Error('rate limited'));
    const r = await bad;
    assert.strictEqual(r.ok, false);
    const s = p.snapshot();
    assert.strictEqual(s.data!.title, 'One');
    assert.strictEqual(s.stale, true);
    assert.strictEqual(s.error, 'rate limited');
    assert.ok(s.generation > genOk);
  });

  test('an error after switching projects does not show the previous project', async () => {
    const d = deferredLoader();
    const p = new ProjectsProvider(new MemoryMemento({ 'ghProjects.activeNumber': 1 }), undefined, d.loader);
    const ok = p.load(); await tick(); d.calls[0].resolve(data(1, 'One')); await ok;
    const sw = p.setActive({ number: 2 }); await tick(); await tick(); d.calls[1].reject(new Error('no access'));
    await sw;
    assert.strictEqual(p.getData(), undefined);
    assert.strictEqual(p.snapshot().error, 'no access');
  });

  test('accept=false: data that does not show the write is not published', async () => {
    const d = deferredLoader();
    const p = new ProjectsProvider(new MemoryMemento({ 'ghProjects.activeNumber': 1 }), undefined, d.loader);
    const ok = p.load(); await tick(); d.calls[0].resolve(data(1, 'One')); await ok;
    const events: LoadEvent[] = [];
    p.onDidLoad(e => events.push(e));
    const gen = p.snapshot().generation;
    const r = p.load({ force: true, accept: x => x.title === 'Two' }); await tick();
    d.calls[1].resolve(data(1, 'still One'));
    assert.deepStrictEqual(await r, { ok: false, notYet: true });
    assert.strictEqual(p.getData()!.title, 'One');
    assert.strictEqual(p.snapshot().generation, gen);
    assert.strictEqual(events.length, 0);
    const r2 = p.load({ force: true, accept: x => x.title === 'Two' }); await tick();
    d.calls[2].resolve(data(1, 'Two'));
    assert.strictEqual((await r2).ok, true);
    assert.strictEqual(events.length, 1);
  });

  test('fresh install (no project chosen) loads nothing and asks to pick one', async () => {
    const d = deferredLoader();
    const p = new ProjectsProvider(new MemoryMemento(), undefined, d.loader);
    const r = await p.load();
    assert.strictEqual(d.calls.length, 0, 'no API call without a project');
    assert.deepStrictEqual(r, { ok: false, error: NO_PROJECT });
    assert.strictEqual(p.snapshot().error, NO_PROJECT);
    assert.deepStrictEqual(p.getChildren(), [], 'All Items stays empty; the Project section asks to pick');
  });

  test('switching to the same number of another owner drops the old result', async () => {
    const calls: { n: number; owner?: string; resolve: (d: ProjectData) => void }[] = [];
    const loader = (n: number, owner?: { login: string }) =>
      new Promise<ProjectData>(resolve => calls.push({ n, owner: owner && owner.login, resolve }));
    const p = new ProjectsProvider(new MemoryMemento({
      'ghProjects.activeNumber': 1, 'ghProjects.activeOwner': { login: 'alice', type: 'user' }
    }), undefined, loader);
    const first = p.load(); await tick();
    const second = p.setActive({ number: 1, owner: { login: 'acme', type: 'org' } }); await tick();
    assert.deepStrictEqual(calls.map(c => c.owner), ['alice', 'acme']);
    calls[0].resolve(data(1, 'Alice board'));
    assert.strictEqual((await first).superseded, true);
    calls[1].resolve(data(1, 'Acme board'));
    assert.strictEqual((await second).ok, true);
    assert.strictEqual(p.getData()!.title, 'Acme board');
  });
});
