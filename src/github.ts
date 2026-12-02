import * as vscode from 'vscode';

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
}

export interface ItemDetail {
  title: string;
  url?: string;
  state?: string;
  bodyHtml: string;
  author?: string;
  comments: { author: string; bodyHtml: string; createdAt: string }[];
}

export async function getToken(): Promise<string> {
  const envTok = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (envTok) {
    return envTok;
  }
  const session = await vscode.authentication.getSession(
    'github',
    ['repo', 'project'],
    { createIfNone: true }
  );
  return session.accessToken;
}

export async function gql(token: string, query: string, variables: any): Promise<any> {
  const doFetch: any = (globalThis as any).fetch;
  if (typeof doFetch !== 'function') { throw new Error('global fetch unavailable in this runtime'); }
  const res = await doFetch(GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'vscode-gh-projects-tree'
    },
    body: JSON.stringify({ query, variables })
  });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  }
  const json: any = await res.json();
  if (json.errors) {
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

const PROJECT_QUERY = `
query($login: String!, $number: Int!, $cursor: String) {
  owner: OWNER_ROOT(login: $login) {
    projectV2(number: $number) {
      id
      number
      title
      url
      fields(first: 40) {
        nodes {
          __typename
          ... on ProjectV2SingleSelectField { id name options { id name } }
        }
      }
      items(first: 100, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          content {
            __typename
            ... on Issue { id title number url state assignees(first: 10) { nodes { login } } }
            ... on PullRequest { id title number url state assignees(first: 10) { nodes { login } } }
            ... on DraftIssue { id title assignees(first: 10) { nodes { login } } }
          }
          fieldValues(first: 40) {
            nodes {
              __typename
              ... on ProjectV2ItemFieldSingleSelectValue {
                name
                field { ... on ProjectV2SingleSelectField { id } }
              }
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

export async function loadProject(
  token: string,
  login: string,
  number: number,
  ownerType: string
): Promise<ProjectData> {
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

  const singleSelectFields: SelectField[] = project.fields.nodes
    .filter((f: any) => f.__typename === 'ProjectV2SingleSelectField')
    .map((f: any) => ({ id: f.id, name: f.name, options: f.options }));

  const statusField =
    singleSelectFields.find(f => f.name === 'Status') || singleSelectFields[0];

  const items: ProjectItem[] = raw.map((it: any) => {
    const c = it.content || {};
    const type = (c.__typename as ProjectItem['contentType']) || 'Unknown';
    const singleSelects: Record<string, string> = {};
    for (const v of it.fieldValues.nodes) {
      if (v.__typename === 'ProjectV2ItemFieldSingleSelectValue' && v.field && v.field.id) {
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
): Promise<void> {
  await gql(token, ADD_DRAFT_MUTATION, { project: projectId, title, body });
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
