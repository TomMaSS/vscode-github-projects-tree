// "My tasks" section: open items assigned to the signed-in user, by status.
import * as vscode from 'vscode';
import type { BItem, BoardModel } from './model';
import { groupField, myTaskGroups, TaskGroup } from './myTasks';
import type { ProjectData, ProjectItem } from './github';

export type MyNode =
  | { kind: 'group'; group: TaskGroup }
  | { kind: 'item'; item: ProjectItem; b: BItem };

const COLOR: Record<string, string> = {
  BLUE: 'charts.blue', GREEN: 'charts.green', YELLOW: 'charts.yellow', ORANGE: 'charts.orange',
  RED: 'charts.red', PURPLE: 'charts.purple', PINK: 'charts.purple'
};

/** GitHub option color → theme color for tree icons (GRAY uses the default icon color). */
export function themeColor(color: string): vscode.ThemeColor | undefined {
  return COLOR[color] ? new vscode.ThemeColor(COLOR[color]) : undefined;
}

export class MyTasksProvider implements vscode.TreeDataProvider<MyNode> {
  private _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
  private groups: TaskGroup[] = [];
  private data?: ProjectData;

  constructor(private readonly viewerLogin: () => Promise<string | undefined>) {}

  /** Recompute from the latest project data. */
  async update(data: ProjectData | undefined): Promise<void> {
    this.data = data;
    const login = data && data.model ? await this.viewerLogin() : undefined;
    this.groups = data && data.model && login ? myTaskGroups(data.model, login) : [];
    this._onDidChangeTreeData.fire();
  }

  count(): number { return this.groups.reduce((n, g) => n + g.items.length, 0); }

  getTreeItem(node: MyNode): vscode.TreeItem {
    if (node.kind === 'group') {
      const ti = new vscode.TreeItem(node.group.name, vscode.TreeItemCollapsibleState.Expanded);
      ti.description = String(node.group.items.length);
      ti.iconPath = new vscode.ThemeIcon('circle-large-outline', themeColor(node.group.color));
      ti.contextValue = 'ghMyGroup';
      return ti;
    }
    const b = node.b;
    const ti = new vscode.TreeItem(b.title, vscode.TreeItemCollapsibleState.None);
    const model = this.data && this.data.model;
    ti.description = [labels(model, b), b.number ? `${b.repo ? b.repo + ' ' : ''}#${b.number}` : 'Draft']
      .filter(Boolean).join(' · ');
    ti.iconPath = new vscode.ThemeIcon(node.item.typeIcon, b.isDraft ? undefined : new vscode.ThemeColor('charts.green'));
    ti.tooltip = b.url ? `${b.title}\n${b.url}` : b.title;
    ti.contextValue = 'ghItem';
    ti.command = { command: 'ghProjects.openDetail', title: 'Open', arguments: [{ kind: 'item', item: node.item }] };
    return ti;
  }

  getChildren(node?: MyNode): MyNode[] {
    if (!node) { return this.groups.map(group => ({ kind: 'group', group } as MyNode)); }
    if (node.kind !== 'group' || !this.data) { return []; }
    const byId = new Map(this.data.items.map(i => [i.id, i]));
    return node.group.items
      .filter(b => byId.has(b.id))
      .map(b => ({ kind: 'item', item: byId.get(b.id)!, b } as MyNode));
  }
}

/** Single-select values of the item except the grouping field, e.g. "P0 · M". */
function labels(model: BoardModel | undefined, b: BItem): string {
  if (!model) { return ''; }
  const out: string[] = [];
  const grouped = groupField(model);
  for (const f of model.fields) {
    if (f.type !== 'SINGLE_SELECT' || (grouped && f.id === grouped.id)) { continue; }
    const v = b.values[f.id];
    const o = v && 'optionId' in v ? (f.options || []).find(x => x.id === v.optionId) : undefined;
    if (o) { out.push(o.name); }
  }
  return out.join(' · ');
}
