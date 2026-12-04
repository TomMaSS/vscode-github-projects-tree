// State shown by the "Project" section of the sidebar. Pure: no vscode import.
import type { BoardModel } from './model';

export interface HomeView {
  number: number;
  name: string;
  layout: string;
  /** Opens in the board tab; otherwise the view opens on GitHub. */
  board: boolean;
  url: string;
}

export interface HomeState {
  /** 'signin' and 'pick' are the first-run steps; 'project' is normal use. */
  step: 'signin' | 'pick' | 'project';
  loading: boolean;
  error?: string;
  project?: { title: string; owner: string; number: number; url: string };
  views: HomeView[];
}

/** Owner login from a project URL: https://github.com/(users|orgs)/<login>/projects/<n>. */
export function ownerFromUrl(url: string): string {
  const m = /github\.com\/(?:users|orgs)\/([^/]+)\/projects\//.exec(url || '');
  return m ? m[1] : '';
}

export function buildHomeState(input: {
  signedIn: boolean;
  hasProject: boolean;
  loading: boolean;
  model?: BoardModel;
  error?: string;
}): HomeState {
  if (!input.signedIn) { return { step: 'signin', loading: false, views: [] }; }
  if (!input.hasProject) { return { step: 'pick', loading: false, views: [] }; }
  const m = input.model;
  const views: HomeView[] = m
    ? m.views.filter(v => !v.synthetic).map(v => ({
      number: v.number,
      name: v.name,
      layout: v.layout,
      board: v.layout === 'BOARD' && !!v.colFieldId,
      url: `${m.url}/views/${v.number}`
    }))
    : [];
  return {
    step: 'project',
    loading: input.loading,
    error: input.error,
    project: m ? { title: m.title, owner: ownerFromUrl(m.url), number: m.number, url: m.url } : undefined,
    views
  };
}
