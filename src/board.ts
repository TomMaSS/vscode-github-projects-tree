// Pure board logic: grouping, filtering, badges and HTML rendering.
// No runtime dependency on the vscode module, so it is easy to test.
import type { ProjectData, ProjectItem } from './github';

export const GROUP_ASSIGNEE = '__assignee__';
const UNASSIGNED = 'Unassigned';

export function esc(s: unknown): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function nonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let t = '';
  for (let i = 0; i < 32; i++) { t += chars.charAt(Math.floor(Math.random() * chars.length)); }
  return t;
}

export type ItemState = 'open' | 'done' | 'closed' | 'draft' | 'other';

export interface ItemVM {
  id: string;
  title: string;
  number?: number;
  hasUrl: boolean;
  icon: string;
  state: ItemState;
  status?: string;
  badges: string[];
}

export interface ColumnVM {
  name: string;
  count: number;
  collapsed: boolean;
  items: ItemVM[];
}

export interface BoardVM {
  groupBy: string;
  groupLabel: string;
  columns: ColumnVM[];
  total: number;
  shown: number;
  filter: string;
  hasStatus: boolean;
}

export interface BoardOptions {
  groupBy?: string;
  filter?: string;
  collapsed?: Set<string>;
}

/** A saved grouping is only valid if the current project has that field. */
export function resolveGroupBy(data: ProjectData, saved?: string): string {
  if (saved === GROUP_ASSIGNEE) { return saved; }
  if (saved && data.singleSelectFields.some(f => f.id === saved)) { return saved; }
  return data.statusFieldId || GROUP_ASSIGNEE;
}

export function groupOptions(data: ProjectData): { id: string; label: string }[] {
  return [
    ...data.singleSelectFields.map(f => ({ id: f.id, label: f.name })),
    { id: GROUP_ASSIGNEE, label: 'Assignee' }
  ];
}

function groupLabelOf(data: ProjectData, groupBy: string): string {
  if (groupBy === GROUP_ASSIGNEE) { return 'Assignee'; }
  const f = data.singleSelectFields.find(x => x.id === groupBy);
  return f ? f.name : 'Status';
}

export function filterItems(items: ProjectItem[], filter: string): ProjectItem[] {
  const f = filter.trim().toLowerCase();
  if (!f) { return items; }
  if (/^#\d+$/.test(f)) {
    const n = Number(f.slice(1));
    return items.filter(it => it.number === n);
  }
  if (f.startsWith('@') && f.length > 1) {
    const who = f.slice(1);
    return items.filter(it => it.assignees.some(a => a.toLowerCase().includes(who)));
  }
  return items.filter(it =>
    it.title.toLowerCase().includes(f) ||
    String(it.number ?? '').includes(f) ||
    it.assignees.some(a => a.toLowerCase().includes(f))
  );
}

export function stateOf(item: ProjectItem): ItemState {
  switch (item.contentType) {
    case 'Issue': return item.state === 'CLOSED' ? 'done' : 'open';
    case 'PullRequest':
      if (item.state === 'MERGED') { return 'done'; }
      return item.state === 'CLOSED' ? 'closed' : 'open';
    case 'DraftIssue': return 'draft';
    default: return 'other';
  }
}

function valueOf(data: ProjectData, groupBy: string, item: ProjectItem): string {
  if (groupBy === GROUP_ASSIGNEE) {
    return item.assignees.length ? item.assignees[0] : UNASSIGNED;
  }
  return item.singleSelects[groupBy] || `No ${groupLabelOf(data, groupBy)}`;
}

function badgesOf(data: ProjectData, groupBy: string, item: ProjectItem): string[] {
  const out: string[] = [];
  for (const f of data.singleSelectFields) {
    if (f.id === groupBy) { continue; }
    const v = item.singleSelects[f.id];
    if (v) { out.push(v); }
  }
  if (groupBy !== GROUP_ASSIGNEE) {
    for (const a of item.assignees) { out.push('@' + a); }
  }
  return out;
}

export function buildBoard(data: ProjectData, opts: BoardOptions = {}): BoardVM {
  const groupBy = resolveGroupBy(data, opts.groupBy);
  const label = groupLabelOf(data, groupBy);
  const filter = opts.filter || '';
  const collapsed = opts.collapsed || new Set<string>();
  const items = filterItems(data.items, filter);

  let names: string[];
  if (groupBy === GROUP_ASSIGNEE) {
    const set = new Set<string>();
    let unassigned = false;
    for (const it of items) {
      if (it.assignees.length) { set.add(it.assignees[0]); } else { unassigned = true; }
    }
    names = [...set].sort((a, b) => a.localeCompare(b));
    if (unassigned) { names.push(UNASSIGNED); }
  } else {
    const field = data.singleSelectFields.find(f => f.id === groupBy);
    names = field ? field.options.map(o => o.name) : [];
    if (items.some(it => !it.singleSelects[groupBy])) { names.push(`No ${label}`); }
  }

  const columns: ColumnVM[] = names.map(name => {
    const colItems = items.filter(it => valueOf(data, groupBy, it) === name);
    return {
      name,
      count: colItems.length,
      collapsed: collapsed.has(name),
      items: colItems.map(it => ({
        id: it.id,
        title: it.title,
        number: it.number,
        hasUrl: !!it.url,
        icon: it.typeIcon,
        state: stateOf(it),
        status: data.statusFieldId ? it.singleSelects[data.statusFieldId] : undefined,
        badges: badgesOf(data, groupBy, it)
      }))
    };
  });

  return {
    groupBy,
    groupLabel: label,
    columns,
    total: data.items.length,
    shown: items.length,
    filter,
    hasStatus: !!data.statusFieldId
  };
}

function renderItem(vm: BoardVM, it: ItemVM): string {
  const num = it.number !== undefined ? `<span class="num">#${it.number}</span>` : '';
  const badges = it.badges.length
    ? `<div class="badges">${it.badges.map(b => `<span class="badge">${esc(b)}</span>`).join('')}</div>`
    : '';
  const statusBtn = vm.hasStatus
    ? `<button class="act act-status" title="Set status" aria-haspopup="menu"><i class="codicon codicon-arrow-swap"></i></button>`
    : '';
  const openBtn = it.hasUrl
    ? `<button class="act act-open" title="Open on GitHub"><i class="codicon codicon-link-external"></i></button>`
    : '';
  return `<div class="item" tabindex="0" role="button" data-id="${esc(it.id)}" data-status="${esc(it.status || '')}" title="${esc(it.title)}">` +
    `<i class="codicon codicon-${esc(it.icon)} st-${it.state}"></i>` +
    `<div class="main"><div class="line1">${num}<span class="ttl">${esc(it.title)}</span></div>${badges}</div>` +
    `<div class="acts">${statusBtn}${openBtn}</div>` +
    `</div>`;
}

export function renderBoard(vm: BoardVM): string {
  if (vm.total === 0) {
    return '<div class="empty">This project has no items yet.</div>';
  }
  if (vm.shown === 0) {
    return `<div class="empty">Nothing matches “${esc(vm.filter)}”.</div>`;
  }
  return vm.columns.map(col => {
    const chev = col.collapsed ? 'chevron-right' : 'chevron-down';
    const items = col.collapsed ? '' : col.items.map(it => renderItem(vm, it)).join('');
    return `<section class="col${col.collapsed ? ' collapsed' : ''}" data-col="${esc(col.name)}">` +
      `<div class="col-head" tabindex="0" role="button" aria-expanded="${!col.collapsed}">` +
      `<i class="codicon codicon-${chev}"></i><span class="col-name">${esc(col.name)}</span><span class="count">${col.count}</span>` +
      `</div>` +
      `<div class="col-items">${items}</div>` +
      `</section>`;
  }).join('');
}
