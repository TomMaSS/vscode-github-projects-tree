// Synthetic project payloads shaped like the GraphQL `projectV2` response.
// No real project data: safe to publish.

const f = (id: string, name: string, dataType: string, options?: { id: string; name: string; color: string }[]) => ({
  __typename: options ? 'ProjectV2SingleSelectField' : 'ProjectV2Field',
  id, name, dataType,
  ...(options ? { options: options.map(o => ({ ...o, description: `${o.name} desc` })) } : {})
});

const ref = (id: string) => ({ nodes: [{ id }] });
const refs = (...ids: string[]) => ({ nodes: ids.map(id => ({ id })) });

const sel = (fieldId: string, optionId: string, name: string) =>
  ({ __typename: 'ProjectV2ItemFieldSingleSelectValue', name, optionId, field: { id: fieldId } });
const num = (fieldId: string, n: number) => ({ __typename: 'ProjectV2ItemFieldNumberValue', number: n, field: { id: fieldId } });
const date = (fieldId: string, d: string) => ({ __typename: 'ProjectV2ItemFieldDateValue', date: d, field: { id: fieldId } });

export const FIELDS = [
  f('F_TITLE', 'Title', 'TITLE'),
  f('F_ASSIGNEES', 'Assignees', 'ASSIGNEES'),
  f('F_STATUS', 'Status', 'SINGLE_SELECT', [
    { id: 'S_TODO', name: 'Todo', color: 'GRAY' },
    { id: 'S_DOING', name: 'Doing', color: 'BLUE' },
    { id: 'S_DONE', name: 'Done', color: 'GREEN' }
  ]),
  f('F_PRIO', 'Priority', 'SINGLE_SELECT', [
    { id: 'P_0', name: 'P0', color: 'RED' },
    { id: 'P_1', name: 'P1', color: 'ORANGE' }
  ]),
  f('F_EST', 'Estimate', 'NUMBER'),
  f('F_DUE', 'Due', 'DATE'),
  f('F_NOTES', 'Notes', 'TEXT'),
  f('F_PRS', 'Linked pull requests', 'LINKED_PULL_REQUESTS'),
  f('F_SUB', 'Sub-issues progress', 'SUB_ISSUES_PROGRESS')
];

const VISIBLE = refs('F_TITLE', 'F_ASSIGNEES', 'F_STATUS', 'F_PRIO', 'F_EST', 'F_PRS', 'F_SUB');

export function rawItems() {
  return [
    { id: 'I1', content: { __typename: 'Issue', id: 'C1', title: 'First', number: 1, url: 'https://github.com/o/r/issues/1', state: 'OPEN', repository: { name: 'r' },
      assignees: { nodes: [{ login: 'alice', avatarUrl: 'https://avatars.githubusercontent.com/u/1' }] },
      subIssuesSummary: { total: 4, completed: 1, percentCompleted: 25 }, closedByPullRequestsReferences: { nodes: [{ number: 9, state: 'OPEN', isDraft: false }] } },
      fieldValues: { nodes: [sel('F_STATUS', 'S_TODO', 'Todo'), sel('F_PRIO', 'P_0', 'P0'), num('F_EST', 3), date('F_DUE', '2026-12-31')] } },
    { id: 'I2', content: { __typename: 'Issue', id: 'C2', title: 'Second', number: 2, url: 'https://github.com/o/r/issues/2', state: 'OPEN', repository: { name: 'r' }, assignees: { nodes: [] } },
      fieldValues: { nodes: [sel('F_STATUS', 'S_TODO', 'Todo'), num('F_EST', 0)] } },
    { id: 'I3', content: { __typename: 'PullRequest', id: 'C3', title: 'A PR', number: 3, url: 'https://github.com/o/r/pull/3', state: 'MERGED', isDraft: false, repository: { name: 'r' }, assignees: { nodes: [] } },
      fieldValues: { nodes: [sel('F_STATUS', 'S_DONE', 'Done'), sel('F_PRIO', 'P_1', 'P1')] } },
    { id: 'I4', content: { __typename: 'DraftIssue', id: 'C4', title: 'A draft', assignees: { nodes: [] } },
      fieldValues: { nodes: [] } },
    { id: 'I5', content: { __typename: 'Issue', id: 'C5', title: 'Dropped', number: 5, url: 'https://github.com/o/r/issues/5', state: 'CLOSED', stateReason: 'NOT_PLANNED', repository: { name: 'r' }, assignees: { nodes: [] } },
      fieldValues: { nodes: [sel('F_STATUS', 'S_DONE', 'Done')] } },
    // Redacted/inaccessible content must be skipped by the board model.
    { id: 'I6', content: null, fieldValues: { nodes: [] } }
  ];
}

export function rawProject(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'PVT_TEST', number: 42, title: 'Test project', url: 'https://github.com/users/o/projects/42', public: false,
    workflows: { nodes: [{ enabled: true }, { enabled: true }, { enabled: false }] },
    fields: { nodes: FIELDS },
    views: { nodes: [
      { number: 1, name: 'Board', layout: 'BOARD_LAYOUT', filter: '', fields: VISIBLE, verticalGroupByFields: ref('F_STATUS'), groupByFields: { nodes: [] } },
      { number: 2, name: 'Lanes', layout: 'BOARD_LAYOUT', filter: '', fields: VISIBLE, verticalGroupByFields: ref('F_STATUS'), groupByFields: ref('F_PRIO') },
      { number: 3, name: 'Table', layout: 'TABLE_LAYOUT', filter: '', fields: VISIBLE, verticalGroupByFields: { nodes: [] }, groupByFields: { nodes: [] } }
    ] },
    items: { nodes: rawItems() },
    ...overrides
  };
}

export function rawNoBoardView(): any {
  const p = rawProject();
  p.views.nodes = p.views.nodes.filter((v: any) => v.layout !== 'BOARD_LAYOUT');
  return p;
}

export function rawNoSelect(): any {
  const p = rawProject();
  p.fields.nodes = p.fields.nodes.filter((x: any) => x.dataType !== 'SINGLE_SELECT');
  return p;
}
