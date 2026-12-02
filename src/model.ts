// Board data contract: a pure mapping from the raw GraphQL project payload to
// the shape the board webview renders. No dependency on the vscode module.

export type FieldType = 'SINGLE_SELECT' | 'NUMBER' | 'DATE' | 'TEXT' | 'OTHER';
export type Layout = 'BOARD' | 'TABLE' | 'ROADMAP';

export interface BOption { id: string; name: string; color: string; description: string; }
export interface BField {
  id: string;
  name: string;
  type: FieldType;
  /** Raw GitHub dataType, e.g. ASSIGNEES, LINKED_PULL_REQUESTS, SUB_ISSUES_PROGRESS. */
  dataType: string;
  options?: BOption[];
}

export interface BView {
  number: number;
  name: string;
  layout: Layout;
  filter: string;
  visibleFieldIds: string[];
  colFieldId?: string;
  laneFieldId?: string;
  synthetic?: true;
}

export type BValue = { optionId: string } | { number: number } | { date: string } | { text: string };

export interface BItem {
  id: string;
  contentId?: string;
  type: 'Issue' | 'PullRequest' | 'DraftIssue';
  title: string;
  number?: number;
  repo?: string;
  state: 'open' | 'closed' | 'merged';
  stateReason?: string;
  isDraft: boolean;
  url?: string;
  assignees: { login: string; avatar: string }[];
  prs: { number: number; state: string; isDraft: boolean }[];
  sub?: { total: number; completed: number; percent: number };
  values: Record<string, BValue>;
}

export interface BoardModel {
  projectId: string;
  number: number;
  title: string;
  url: string;
  public: boolean;
  workflows: number;
  fields: BField[];
  views: BView[];
  items: BItem[];
  /** Set when no usable board can be built (no single-select field). */
  emptyReason?: string;
  /** Set when the project has no board view and a synthetic one is shown. */
  info?: string;
}

const FIELD_TYPES: FieldType[] = ['SINGLE_SELECT', 'NUMBER', 'DATE', 'TEXT'];

function fieldType(dataType: unknown): FieldType {
  return FIELD_TYPES.includes(dataType as FieldType) ? (dataType as FieldType) : 'OTHER';
}

function layoutOf(raw: unknown): Layout {
  if (raw === 'BOARD_LAYOUT') { return 'BOARD'; }
  if (raw === 'ROADMAP_LAYOUT') { return 'ROADMAP'; }
  return 'TABLE';
}

const ids = (conn: any): string[] =>
  ((conn && conn.nodes) || []).map((n: any) => n && n.id).filter((x: unknown) => typeof x === 'string');

/** Status field if present, otherwise the first single-select field. */
export function defaultColumnField(fields: BField[]): BField | undefined {
  const selects = fields.filter(f => f.type === 'SINGLE_SELECT');
  return selects.find(f => f.name === 'Status') || selects[0];
}

function mapItem(it: any, fieldIds: Set<string>): BItem | undefined {
  const c = it.content;
  if (!c || !['Issue', 'PullRequest', 'DraftIssue'].includes(c.__typename)) { return undefined; }
  const raw = String(c.state || 'OPEN').toUpperCase();
  const state: BItem['state'] = raw === 'MERGED' ? 'merged' : raw === 'CLOSED' ? 'closed' : 'open';
  const values: Record<string, BValue> = {};
  for (const v of (it.fieldValues && it.fieldValues.nodes) || []) {
    const fid = v && v.field && v.field.id;
    if (!fid || !fieldIds.has(fid)) { continue; }
    if (v.__typename === 'ProjectV2ItemFieldSingleSelectValue' && v.optionId) { values[fid] = { optionId: v.optionId }; }
    else if (v.__typename === 'ProjectV2ItemFieldNumberValue' && typeof v.number === 'number') { values[fid] = { number: v.number }; }
    else if (v.__typename === 'ProjectV2ItemFieldDateValue' && v.date) { values[fid] = { date: v.date }; }
    else if (v.__typename === 'ProjectV2ItemFieldTextValue' && typeof v.text === 'string') { values[fid] = { text: v.text }; }
  }
  const sub = c.subIssuesSummary && c.subIssuesSummary.total
    ? { total: c.subIssuesSummary.total, completed: c.subIssuesSummary.completed, percent: c.subIssuesSummary.percentCompleted }
    : undefined;
  return {
    id: it.id,
    contentId: c.id,
    type: c.__typename,
    title: c.title || '(untitled)',
    number: c.number,
    repo: c.repository && c.repository.name,
    state,
    stateReason: c.stateReason || undefined,
    isDraft: !!c.isDraft,
    url: c.url,
    assignees: ((c.assignees && c.assignees.nodes) || []).map((a: any) => ({ login: a.login, avatar: a.avatarUrl || '' })),
    prs: ((c.closedByPullRequestsReferences && c.closedByPullRequestsReferences.nodes) || [])
      .map((p: any) => ({ number: p.number, state: p.state, isDraft: !!p.isDraft })),
    sub,
    values
  };
}

/** Map a raw `projectV2` payload (items already concatenated across pages). */
export function toBoardModel(project: any): BoardModel {
  const fields: BField[] = ((project.fields && project.fields.nodes) || [])
    .filter((f: any) => f && f.id && f.name)
    .map((f: any) => {
      const type = fieldType(f.dataType);
      const out: BField = { id: f.id, name: f.name, type, dataType: String(f.dataType || '') };
      if (type === 'SINGLE_SELECT') {
        out.options = (f.options || []).map((o: any) => ({
          id: o.id, name: o.name, color: o.color || 'GRAY', description: o.description || ''
        }));
      }
      return out;
    });
  const byId = new Map(fields.map(f => [f.id, f]));
  const isSelect = (id?: string) => !!id && byId.get(id)?.type === 'SINGLE_SELECT';
  const fallback = defaultColumnField(fields);

  const views: BView[] = ((project.views && project.views.nodes) || []).map((v: any) => {
    const layout = layoutOf(v.layout);
    const view: BView = {
      number: v.number, name: v.name, layout, filter: v.filter || '',
      visibleFieldIds: ids(v.fields).filter(id => byId.has(id))
    };
    if (layout === 'BOARD') {
      const col = ids(v.verticalGroupByFields)[0];
      view.colFieldId = isSelect(col) ? col : fallback?.id;
      const lane = ids(v.groupByFields)[0];
      if (isSelect(lane) && lane !== view.colFieldId) { view.laneFieldId = lane; }
    }
    return view;
  });

  const model: BoardModel = {
    projectId: project.id,
    number: project.number,
    title: project.title,
    url: project.url,
    public: !!project.public,
    workflows: ((project.workflows && project.workflows.nodes) || []).filter((w: any) => w && w.enabled).length,
    fields,
    views,
    items: []
  };

  const fieldIds = new Set(fields.map(f => f.id));
  for (const it of (project.items && project.items.nodes) || []) {
    const m = mapItem(it, fieldIds);
    if (m) { model.items.push(m); }
  }

  if (!fallback) {
    model.emptyReason = 'This project has no single-select field to build columns from.';
  } else if (!views.some(v => v.layout === 'BOARD' && v.colFieldId)) {
    views.unshift({
      number: 0, name: 'Board', layout: 'BOARD', filter: '', synthetic: true,
      visibleFieldIds: fields.map(f => f.id), colFieldId: fallback.id
    });
    model.info = `No board view in this project — grouped by ${fallback.name}`;
  }
  return model;
}

export function boardViews(model: BoardModel): BView[] {
  return model.views.filter(v => v.layout === 'BOARD' && !!v.colFieldId);
}
