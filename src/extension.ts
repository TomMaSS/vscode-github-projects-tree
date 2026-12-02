import * as vscode from 'vscode';

const GRAPHQL_ENDPOINT = 'https://api.github.com/graphql';

interface StatusOption { id: string; name: string; }

interface ProjectItem {
  id: string;
  title: string;
  url?: string;
  number?: number;
  statusName?: string;
  typeIcon: string;
}

export interface ProjectData {
  projectId: string;
  title: string;
  url: string;
  statusFieldId?: string;
  statusOptions: StatusOption[];
  items: ProjectItem[];
}

export type TreeNode =
  | { kind: 'column'; name: string }
  | { kind: 'item'; item: ProjectItem };

const PROJECT_QUERY = `
query($login: String!, $number: Int!, $cursor: String) {
  owner: OWNER_ROOT(login: $login) {
    projectV2(number: $number) {
      id
      title
      url
      fields(first: 30) {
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
            ... on Issue { title number url state }
            ... on PullRequest { title number url state }
            ... on DraftIssue { title }
          }
          fieldValues(first: 30) {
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

const UPDATE_STATUS_MUTATION = `
mutation($project: ID!, $item: ID!, $field: ID!, $value: String!) {
  updateProjectV2ItemFieldValue(input: {
    projectId: $project, itemId: $item, fieldId: $field,
    value: { singleSelectOptionId: $value }
  }) { projectV2Item { id } }
}`;

async function getToken(): Promise<string> {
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

async function gql(token: string, query: string, variables: any): Promise<any> {
  const doFetch: any = (globalThis as any).fetch;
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
    const text = await res.text();
    throw new Error(`GitHub API ${res.status}: ${text}`);
  }
  const json: any = await res.json();
  if (json.errors) {
    throw new Error(json.errors.map((e: any) => e.message).join('; '));
  }
  return json.data;
}

async function loadProject(
  token: string,
  login: string,
  number: number,
  ownerType: string
): Promise<ProjectData> {
  const rootField = ownerType === 'org' ? 'organization' : 'user';
  const query = PROJECT_QUERY.replace('OWNER_ROOT', rootField);

  let cursor: string | null = null;
  let project: any;
  const rawItems: any[] = [];

  do {
    const data = await gql(token, query, { login, number, cursor });
    project = data.owner && data.owner.projectV2;
    if (!project) {
      throw new Error(`Project "${login}" #${number} not found or no access (check scopes/ownerType).`);
    }
    rawItems.push(...project.items.nodes);
    cursor = project.items.pageInfo.hasNextPage ? project.items.pageInfo.endCursor : null;
  } while (cursor);

  const statusField =
    project.fields.nodes.find(
      (f: any) => f.__typename === 'ProjectV2SingleSelectField' && f.name === 'Status'
    ) ||
    project.fields.nodes.find((f: any) => f.__typename === 'ProjectV2SingleSelectField');

  const items: ProjectItem[] = rawItems.map((it: any) => {
    const c = it.content || {};
    let icon = 'circle-outline';
    if (c.__typename === 'Issue') {
      icon = c.state === 'CLOSED' ? 'issue-closed' : 'issues';
    } else if (c.__typename === 'PullRequest') {
      icon = 'git-pull-request';
    } else if (c.__typename === 'DraftIssue') {
      icon = 'note';
    }
    const statusValue = it.fieldValues.nodes.find(
      (v: any) =>
        v.__typename === 'ProjectV2ItemFieldSingleSelectValue' &&
        statusField &&
        v.field &&
        v.field.id === statusField.id
    );
    return {
      id: it.id,
      title: c.title || '(untitled)',
      url: c.url,
      number: c.number,
      statusName: statusValue ? statusValue.name : undefined,
      typeIcon: icon
    };
  });

  return {
    projectId: project.id,
    title: project.title,
    url: project.url,
    statusFieldId: statusField ? statusField.id : undefined,
    statusOptions: statusField ? statusField.options : [],
    items
  };
}

export const NO_STATUS = 'No Status';

export class ProjectsProvider implements vscode.TreeDataProvider<TreeNode> {
  private _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private data?: ProjectData;
  private loading = false;
  private view?: vscode.TreeView<TreeNode>;

  setView(view: vscode.TreeView<TreeNode>): void {
    this.view = view;
  }

  getData(): ProjectData | undefined {
    return this.data;
  }

  async load(): Promise<void> {
    if (this.loading) { return; }
    this.loading = true;
    if (this.view) { this.view.message = 'Loading...'; }
    try {
      const cfg = vscode.workspace.getConfiguration('ghProjects');
      const owner = cfg.get<string>('owner', 'TomMaSS');
      const number = cfg.get<number>('projectNumber', 1);
      const ownerType = cfg.get<string>('ownerType', 'user');
      const token = await getToken();
      this.data = await loadProject(token, owner, number, ownerType);
      if (this.view) {
        this.view.title = this.data.title || 'Issue Tracker';
        this.view.message = undefined;
      }
    } catch (e: any) {
      this.data = undefined;
      if (this.view) { this.view.message = `Error: ${e.message}`; }
      vscode.window.showErrorMessage(`GH Projects: ${e.message}`);
    } finally {
      this.loading = false;
      this._onDidChangeTreeData.fire();
    }
  }

  getTreeItem(node: TreeNode): vscode.TreeItem {
    if (node.kind === 'column') {
      const count = this.data
        ? this.data.items.filter(i => (i.statusName || NO_STATUS) === node.name).length
        : 0;
      const ti = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
      ti.description = String(count);
      ti.iconPath = new vscode.ThemeIcon('list-unordered');
      ti.contextValue = 'ghColumn';
      return ti;
    }
    const it = node.item;
    const label = it.number ? `#${it.number} ${it.title}` : it.title;
    const ti = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
    ti.iconPath = new vscode.ThemeIcon(it.typeIcon);
    ti.contextValue = 'ghItem';
    ti.tooltip = it.title;
    if (it.url) {
      ti.command = {
        command: 'ghProjects.open',
        title: 'Open in Browser',
        arguments: [node]
      };
    }
    return ti;
  }

  getChildren(node?: TreeNode): TreeNode[] {
    if (!this.data) { return []; }
    if (!node) {
      const names = this.data.statusOptions.map(o => o.name);
      if (this.data.items.some(i => !i.statusName)) {
        names.push(NO_STATUS);
      }
      return names.map(name => ({ kind: 'column', name } as TreeNode));
    }
    if (node.kind === 'column') {
      return this.data.items
        .filter(i => (i.statusName || NO_STATUS) === node.name)
        .map(item => ({ kind: 'item', item } as TreeNode));
    }
    return [];
  }
}

export function buildStatusMutationVars(
  data: ProjectData,
  itemId: string,
  optionName: string
): { project: string; item: string; field: string; value: string } {
  if (!data.statusFieldId) {
    throw new Error('project has no Status field');
  }
  const option = data.statusOptions.find(o => o.name === optionName);
  if (!option) {
    throw new Error(`unknown status option: ${optionName}`);
  }
  return {
    project: data.projectId,
    item: itemId,
    field: data.statusFieldId,
    value: option.id
  };
}

async function setStatus(provider: ProjectsProvider, node?: TreeNode): Promise<void> {
  if (!node || node.kind !== 'item') { return; }
  const data = provider.getData();
  if (!data || !data.statusFieldId || data.statusOptions.length === 0) {
    vscode.window.showErrorMessage('GH Projects: no Status field in this project.');
    return;
  }
  const pick = await vscode.window.showQuickPick(
    data.statusOptions.map(o => o.name),
    { placeHolder: `Set status for "${node.item.title}"` }
  );
  if (!pick) { return; }
  try {
    const token = await getToken();
    const vars = buildStatusMutationVars(data, node.item.id, pick);
    await gql(token, UPDATE_STATUS_MUTATION, vars);
    await provider.load();
    vscode.window.setStatusBarMessage(`GH Projects: moved to "${pick}"`, 3000);
  } catch (e: any) {
    vscode.window.showErrorMessage(`GH Projects: ${e.message}`);
  }
}

export function activate(context: vscode.ExtensionContext): any {
  const provider = new ProjectsProvider();
  const view = vscode.window.createTreeView<TreeNode>('ghProjectsTree', {
    treeDataProvider: provider,
    showCollapseAll: true
  });
  provider.setView(view);

  context.subscriptions.push(
    view,
    vscode.commands.registerCommand('ghProjects.refresh', () => provider.load()),
    vscode.commands.registerCommand('ghProjects.open', (node?: TreeNode) => {
      if (node && node.kind === 'item' && node.item.url) {
        vscode.env.openExternal(vscode.Uri.parse(node.item.url));
      }
    }),
    vscode.commands.registerCommand('ghProjects.setStatus', (node?: TreeNode) =>
      setStatus(provider, node)
    ),
    vscode.commands.registerCommand('ghProjects.openSettings', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', 'ghProjects')
    ),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('ghProjects')) {
        provider.load();
      }
    })
  );

  provider.load();

  return { provider, buildStatusMutationVars, NO_STATUS };
}

export function deactivate(): void {}
