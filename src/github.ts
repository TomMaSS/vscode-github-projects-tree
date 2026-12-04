import * as vscode from 'vscode';
import { BoardModel, toBoardModel } from './model';
import { isValidDate } from './validate';
export { isValidDate };

const GRAPHQL_ENDPOINT = 'https://api.github.com/graphql';

export interface SelectOption { id: string; name: string; }
export interface SelectField { id: string; name: string; options: SelectOption[]; }

export interface ProjectRef {
  id: string;
  number: number;
  title: string;
  url: string;
}

export interface ProjectItem {
  id: string;            // ProjectV2Item id
  contentId?: string;    // Issue/PR/DraftIssue node id
  contentType: 'Issue' | 'PullRequest' | 'DraftIssue' | 'Unknown';
  title: string;
  url?: string;
  number?: number;
  state?: string;
  typeIcon: string;
  assignees: string[];
  // fieldId -> selected option name
  singleSelects: Record<string, string>;
}

export interface ProjectData {
  projectId: string;
  number: number;
  title: string;
  url: string;
  singleSelectFields: SelectField[];
  statusFieldId?: string;
  items: ProjectItem[];
  /** Board view model built from the same payload (absent in hand-built fixtures). */
  model?: BoardModel;
}

export interface ItemDetail {
  title: string;
  url?: string;
  state?: string;
  bodyHtml: string;
  author?: string;
  comments: { author: string; bodyHtml: string; createdAt: string }[];
}

// read:org lets the project switcher see private organization memberships.
export const AUTH_SCOPES = ['repo', 'project', 'read:org'];

// Set only by the test runner (src/test/suite/index.ts). The extension itself
// never reads tokens from the environment: VS Code's GitHub sign-in is the only source.
let testToken: string | undefined;
export function setTestToken(token: string | undefined): void { testToken = token || undefined; }

export async function getToken(): Promise<string> {
  if (testToken) { return testToken; }
  const session = await vscode.authentication.getSession('github', AUTH_SCOPES, { createIfNone: true });
  return session.accessToken;
}

/** True when a token is available without prompting the user. */
export async function isSignedIn(): Promise<boolean> {
  if (testToken) { return true; }
  try {
    return !!(await vscode.authentication.getSession('github', AUTH_SCOPES, { silent: true }));
  } catch {
    return false;
  }
}

export async function gql(token: string, query: string, variables: any, allowPartial = false): Promise<any> {
  const doFetch: any = (globalThis as any).fetch;
  if (typeof doFetch !== 'function') { throw new Error('global fetch unavailable in this runtime'); }
  const res = await doFetch(GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'vscode-projects-board-for-github'
    },
    body: JSON.stringify({ query, variables })
  });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  }
  const json: any = await res.json();
  // Partial results: one organization that blocks this OAuth app must not
  // hide the projects of every other owner.
  if (json.errors && !(allowPartial && json.data)) {
    throw new Error(json.errors.map((e: any) => e.message).join('; '));
  }
  return json.data;
}

const LIST_PROJECTS = `
query($login: String!) {
  owner: OWNER_ROOT(login: $login) {
    projectsV2(first: 50, orderBy: { field: TITLE, direction: ASC }) {
      nodes { id number title url closed }
    }
  }
}`;

export async function listProjects(
  token: string,
  login: string,
  ownerType: string
): Promise<ProjectRef[]> {
  const root = ownerType === 'org' ? 'organization' : 'user';
  const data = await gql(token, LIST_PROJECTS.replace('OWNER_ROOT', root), { login });
  const nodes = (data.owner && data.owner.projectsV2 && data.owner.projectsV2.nodes) || [];
  return nodes
    .filter((p: any) => !p.closed)
    .map((p: any) => ({ id: p.id, number: p.number, title: p.title, url: p.url }));
}

export interface OwnerRef { login: string; type: 'user' | 'org'; }

export interface OwnedProjectRef extends ProjectRef { owner: OwnerRef; }

const ACCESSIBLE_PROJECTS = `
query {
  viewer {
    login
    projectsV2(first: 50, orderBy: { field: TITLE, direction: ASC }) {
      nodes { id number title url closed }
    }
    organizations(first: 50) {
      nodes {
        login
        projectsV2(first: 50, orderBy: { field: TITLE, direction: ASC }) {
          nodes { id number title url closed }
        }
      }
    }
  }
}`;

/** Login of the signed-in user. */
export async function getViewerLogin(token: string): Promise<string> {
  const data = await gql(token, 'query { viewer { login } }', {});
  return data.viewer.login;
}

/** Open projects of the signed-in user and of every organization they belong to. */
export async function listAccessibleProjects(token: string): Promise<OwnedProjectRef[]> {
  const data = await gql(token, ACCESSIBLE_PROJECTS, {}, true);
  const v = data.viewer;
  const pick = (nodes: any[], owner: OwnerRef): OwnedProjectRef[] =>
    (nodes || [])
      .filter((p: any) => p && !p.closed)
      .map((p: any) => ({ id: p.id, number: p.number, title: p.title, url: p.url, owner }));
  const out = pick(v.projectsV2 && v.projectsV2.nodes, { login: v.login, type: 'user' });
  for (const org of (v.organizations && v.organizations.nodes) || []) {
    if (!org) { continue; }
    out.push(...pick(org.projectsV2 && org.projectsV2.nodes, { login: org.login, type: 'org' }));
  }
  return out;
}

const PROJECT_QUERY = `
query($login: String!, $number: Int!, $cursor: String) {
  owner: OWNER_ROOT(login: $login) {
    projectV2(number: $number) {
      id
      number
      title
      url
      public
      workflows(first: 50) { nodes { enabled } }
      fields(first: 50) {
        nodes {
          __typename
          ... on ProjectV2FieldCommon { id name dataType }
          ... on ProjectV2SingleSelectField { options { id name color description } }
        }
      }
      views(first: 30) {
        nodes {
          number name layout filter
          fields(first: 50) { nodes { ... on ProjectV2FieldCommon { id } } }
          verticalGroupByFields(first: 1) { nodes { ... on ProjectV2FieldCommon { id } } }
          groupByFields(first: 1) { nodes { ... on ProjectV2FieldCommon { id } } }
        }
      }
      items(first: 50, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          content {
            __typename
            ... on Issue {
              id title number url state stateReason repository { name }
              assignees(first: 10) { nodes { login avatarUrl(size: 48) } }
              subIssuesSummary { total completed percentCompleted }
              closedByPullRequestsReferences(first: 5) { nodes { number state isDraft } }
            }
            ... on PullRequest {
              id title number url state isDraft repository { name }
              assignees(first: 10) { nodes { login avatarUrl(size: 48) } }
            }
            ... on DraftIssue { id title assignees(first: 10) { nodes { login avatarUrl(size: 48) } } }
          }
          fieldValues(first: 50) {
            nodes {
              __typename
              ... on ProjectV2ItemFieldSingleSelectValue { name optionId field { ... on ProjectV2FieldCommon { id } } }
              ... on ProjectV2ItemFieldNumberValue { number field { ... on ProjectV2FieldCommon { id } } }
              ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2FieldCommon { id } } }
              ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2FieldCommon { id } } }
            }
          }
        }
      }
    }
  }
}`;

function iconFor(type: string, state?: string): string {
  if (type === 'Issue') { return state === 'CLOSED' ? 'issue-closed' : 'issues'; }
  if (type === 'PullRequest') { return state === 'MERGED' ? 'git-merge' : 'git-pull-request'; }
  if (type === 'DraftIssue') { return 'note'; }
  return 'circle-outline';
}

/** Legacy tree shape, derived from the same raw payload as the board model. */
export function toProjectData(project: any): ProjectData {
  const singleSelectFields: SelectField[] = ((project.fields && project.fields.nodes) || [])
    .filter((f: any) => f && f.__typename === 'ProjectV2SingleSelectField')
    .map((f: any) => ({ id: f.id, name: f.name, options: (f.options || []).map((o: any) => ({ id: o.id, name: o.name })) }));

  const statusField =
    singleSelectFields.find(f => f.name === 'Status') || singleSelectFields[0];

  const items: ProjectItem[] = ((project.items && project.items.nodes) || []).map((it: any) => {
    const c = it.content || {};
    const type = (c.__typename as ProjectItem['contentType']) || 'Unknown';
    const singleSelects: Record<string, string> = {};
    for (const v of (it.fieldValues && it.fieldValues.nodes) || []) {
      if (v && v.__typename === 'ProjectV2ItemFieldSingleSelectValue' && v.field && v.field.id) {
        singleSelects[v.field.id] = v.name;
      }
    }
    const assignees = ((c.assignees && c.assignees.nodes) || []).map((a: any) => a.login);
    return {
      id: it.id,
      contentId: c.id,
      contentType: type,
      title: c.title || '(untitled)',
      url: c.url,
      number: c.number,
      state: c.state,
      typeIcon: iconFor(type, c.state),
      assignees,
      singleSelects
    };
  });

  return {
    projectId: project.id,
    number: project.number,
    title: project.title,
    url: project.url,
    singleSelectFields,
    statusFieldId: statusField ? statusField.id : undefined,
    items
  };
}

/** Fetch all pages of a project; returns the raw `projectV2` with items concatenated. */
export async function fetchProjectRaw(
  token: string,
  login: string,
  number: number,
  ownerType: string
): Promise<any> {
  const root = ownerType === 'org' ? 'organization' : 'user';
  const query = PROJECT_QUERY.replace('OWNER_ROOT', root);
  let cursor: string | null = null;
  let project: any;
  const raw: any[] = [];
  do {
    const data = await gql(token, query, { login, number, cursor });
    project = data.owner && data.owner.projectV2;
    if (!project) {
      throw new Error(`Project "${login}" #${number} not found or no access.`);
    }
    raw.push(...project.items.nodes);
    cursor = project.items.pageInfo.hasNextPage ? project.items.pageInfo.endCursor : null;
  } while (cursor);
  return { ...project, items: { nodes: raw } };
}

export async function loadProject(
  token: string,
  login: string,
  number: number,
  ownerType: string
): Promise<ProjectData> {
  const project = await fetchProjectRaw(token, login, number, ownerType);
  return { ...toProjectData(project), model: toBoardModel(project) };
}

const SET_SELECT_MUTATION = `
mutation($project: ID!, $item: ID!, $field: ID!, $value: String!) {
  updateProjectV2ItemFieldValue(input: {
    projectId: $project, itemId: $item, fieldId: $field,
    value: { singleSelectOptionId: $value }
  }) { projectV2Item { id } }
}`;

export function buildSelectMutationVars(
  data: ProjectData,
  itemId: string,
  fieldId: string,
  optionName: string
): { project: string; item: string; field: string; value: string } {
  const field = data.singleSelectFields.find(f => f.id === fieldId);
  if (!field) { throw new Error('unknown field'); }
  const option = field.options.find(o => o.name === optionName);
  if (!option) { throw new Error(`unknown option: ${optionName}`); }
  return { project: data.projectId, item: itemId, field: fieldId, value: option.id };
}

export async function setSelect(
  token: string,
  data: ProjectData,
  itemId: string,
  fieldId: string,
  optionName: string
): Promise<void> {
  const vars = buildSelectMutationVars(data, itemId, fieldId, optionName);
  await gql(token, SET_SELECT_MUTATION, vars);
}

const ADD_DRAFT_MUTATION = `
mutation($project: ID!, $title: String!, $body: String!) {
  addProjectV2DraftIssue(input: { projectId: $project, title: $title, body: $body }) {
    projectItem { id }
  }
}`;

export async function addDraftIssue(
  token: string,
  projectId: string,
  title: string,
  body: string
): Promise<string> {
  const data = await gql(token, ADD_DRAFT_MUTATION, { project: projectId, title, body });
  return data.addProjectV2DraftIssue.projectItem.id;
}

const SET_VALUE_MUTATION = `
mutation($project: ID!, $item: ID!, $field: ID!, $value: ProjectV2FieldValue!) {
  updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: $value }) {
    projectV2Item { id }
  }
}`;

const CLEAR_MUTATION = `
mutation($project: ID!, $item: ID!, $field: ID!) {
  clearProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field }) {
    projectV2Item { id }
  }
}`;

const POSITION_MUTATION = `
mutation($project: ID!, $item: ID!, $after: ID) {
  updateProjectV2ItemPosition(input: { projectId: $project, itemId: $item, afterId: $after }) {
    clientMutationId
  }
}`;

export interface ValueVars { project: string; item: string; field: string; value: Record<string, unknown>; }

export function buildOptionVars(project: string, item: string, field: string, optionId: string): ValueVars {
  if (!optionId) { throw new Error('option id required'); }
  return { project, item, field, value: { singleSelectOptionId: optionId } };
}

export function buildNumberVars(project: string, item: string, field: string, n: number): ValueVars {
  if (typeof n !== 'number' || !isFinite(n)) { throw new Error(`invalid number: ${n}`); }
  return { project, item, field, value: { number: n } };
}

export function buildDateVars(project: string, item: string, field: string, date: string): ValueVars {
  if (!isValidDate(date)) { throw new Error(`invalid date: ${date}`); }
  return { project, item, field, value: { date } };
}

export function buildClearVars(project: string, item: string, field: string): { project: string; item: string; field: string } {
  if (!project || !item || !field) { throw new Error('project, item and field are required'); }
  return { project, item, field };
}

export function buildPositionVars(project: string, item: string, afterId: string | null): { project: string; item: string; after: string | null } {
  if (afterId === item) { throw new Error('item cannot be positioned after itself'); }
  return { project, item, after: afterId };
}

export async function setFieldValue(token: string, vars: ValueVars): Promise<void> {
  await gql(token, SET_VALUE_MUTATION, vars);
}

export async function clearFieldValue(token: string, project: string, item: string, field: string): Promise<void> {
  await gql(token, CLEAR_MUTATION, buildClearVars(project, item, field));
}

export async function setPosition(token: string, project: string, item: string, afterId: string | null): Promise<void> {
  await gql(token, POSITION_MUTATION, buildPositionVars(project, item, afterId));
}

const ITEM_DETAIL = `
query($id: ID!) {
  node(id: $id) {
    __typename
    ... on Issue {
      title url state bodyHTML author { login }
      comments(last: 30) { nodes { author { login } bodyHTML createdAt } }
    }
    ... on PullRequest {
      title url state bodyHTML author { login }
      comments(last: 30) { nodes { author { login } bodyHTML createdAt } }
    }
    ... on DraftIssue {
      title bodyHTML creator: creator { login }
    }
  }
}`;

export async function fetchItemDetail(token: string, contentId: string): Promise<ItemDetail> {
  const data = await gql(token, ITEM_DETAIL, { id: contentId });
  const n = data.node || {};
  const comments = ((n.comments && n.comments.nodes) || []).map((c: any) => ({
    author: (c.author && c.author.login) || 'unknown',
    bodyHtml: c.bodyHTML || '',
    createdAt: c.createdAt || ''
  }));
  return {
    title: n.title || '(untitled)',
    url: n.url,
    state: n.state,
    bodyHtml: n.bodyHTML || '',
    author: (n.author && n.author.login) || (n.creator && n.creator.login),
    comments
  };
}
