// "My tasks": open items assigned to the signed-in user, grouped like the board
// (by the column field of the first board view). Pure: no vscode import.
import { BField, BItem, BoardModel, boardViews, defaultColumnField } from './model';

export interface TaskGroup {
  /** Option id, or null for items without a value ("No Status"). */
  optionId: string | null;
  name: string;
  /** GitHub option color (GRAY, BLUE, …); GRAY for the "No …" group. */
  color: string;
  items: BItem[];
}

/** The field "My tasks" groups by: the first board view's column field, else Status. */
export function groupField(model: BoardModel): BField | undefined {
  const v = boardViews(model)[0];
  const f = v && model.fields.find(x => x.id === v.colFieldId);
  return f || defaultColumnField(model.fields);
}

export function isMine(item: BItem, login: string): boolean {
  const me = login.toLowerCase();
  return item.assignees.some(a => a.login.toLowerCase() === me);
}

/** Open items assigned to `login`, grouped in the field's option order; empty groups dropped. */
export function myTaskGroups(model: BoardModel, login: string): TaskGroup[] {
  const mine = model.items.filter(i => i.state === 'open' && isMine(i, login));
  const field = groupField(model);
  if (!field || !field.options) {
    return mine.length ? [{ optionId: null, name: 'Assigned to me', color: 'GRAY', items: mine }] : [];
  }
  const valueOf = (i: BItem): string | null => {
    const v = i.values[field.id];
    return v && 'optionId' in v ? v.optionId : null;
  };
  const groups: TaskGroup[] = field.options.map(o => ({
    optionId: o.id, name: o.name, color: o.color, items: mine.filter(i => valueOf(i) === o.id)
  }));
  const known = new Set(field.options.map(o => o.id));
  groups.push({
    optionId: null, name: `No ${field.name}`, color: 'GRAY',
    items: mine.filter(i => { const v = valueOf(i); return v === null || !known.has(v); })
  });
  return groups.filter(g => g.items.length > 0);
}
