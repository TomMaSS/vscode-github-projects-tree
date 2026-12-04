import * as assert from 'assert';
import { buildHomeState, ownerFromUrl } from '../../homeState';
import { toBoardModel } from '../../model';
import { rawProject, rawNoBoardView } from '../fixtures/project';

suite('Sidebar "Project" section state', () => {
  test('first run: sign in, then pick a project', () => {
    assert.strictEqual(buildHomeState({ signedIn: false, hasProject: true, loading: false }).step, 'signin');
    assert.strictEqual(buildHomeState({ signedIn: true, hasProject: false, loading: false }).step, 'pick');
  });

  test('project: title, owner and views; only board views open in the tab', () => {
    const m = { ...toBoardModel(rawProject()), url: 'https://github.com/orgs/acme/projects/7' };
    const s = buildHomeState({ signedIn: true, hasProject: true, loading: false, model: m });
    assert.strictEqual(s.step, 'project');
    assert.deepStrictEqual(s.project, { title: m.title, owner: 'acme', number: m.number, url: m.url });
    assert.deepStrictEqual(s.views.map(v => [v.number, v.board]), [[1, true], [2, true], [3, false]]);
    assert.strictEqual(s.views[2].url, 'https://github.com/orgs/acme/projects/7/views/3');
  });

  test('synthetic board (project without board views) is not listed as a view', () => {
    const s = buildHomeState({ signedIn: true, hasProject: true, loading: false, model: toBoardModel(rawNoBoardView()) });
    assert.ok(s.views.every(v => !v.board));
  });

  test('loading without data shows the error only when there is no data', () => {
    const s = buildHomeState({ signedIn: true, hasProject: true, loading: true, error: 'no access' });
    assert.strictEqual(s.loading, true);
    assert.strictEqual(s.error, 'no access');
    assert.strictEqual(s.project, undefined);
  });

  test('ownerFromUrl handles users, orgs and garbage', () => {
    assert.strictEqual(ownerFromUrl('https://github.com/users/TomMaSS/projects/5'), 'TomMaSS');
    assert.strictEqual(ownerFromUrl('https://github.com/orgs/acme/projects/1'), 'acme');
    assert.strictEqual(ownerFromUrl('nope'), '');
  });
});
