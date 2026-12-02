// Board controller: validates webview messages against the current model,
// runs writes one at a time, and reports partial success honestly.
// No dependency on the vscode module so it can be unit-tested with fakes.
import type { BField, BItem, BoardModel, BView } from './model';
import { isValidDate } from './validate';

export interface ItemDetailLike {
  title: string;
  url?: string;
  state?: string;
  bodyHtml: string;
  author?: string;
  comments: { author: string; bodyHtml: string; createdAt: string }[];
}

export interface BoardApi {
  setOption(projectId: string, itemId: string, fieldId: string, optionId: string): Promise<void>;
  setNumber(projectId: string, itemId: string, fieldId: string, n: number): Promise<void>;
  setDate(projectId: string, itemId: string, fieldId: string, date: string): Promise<void>;
  clear(projectId: string, itemId: string, fieldId: string): Promise<void>;
  setPosition(projectId: string, itemId: string, afterId: string | null): Promise<void>;
  addDraft(projectId: string, title: string): Promise<string>;
  detail(contentId: string): Promise<ItemDetailLike>;
}

export interface Snapshot { model?: BoardModel; generation: number; stale: boolean; error?: string; }

export interface ReloadResult { ok: boolean; error?: string; superseded?: boolean; notYet?: boolean; }

export interface BoardHost {
  snapshot(): Snapshot;
  /**
   * Forced reload of the active project. With `accept`, data that does not
   * satisfy it is not published and `notYet` is returned (caller retries).
   */
  reload(accept?: (m: BoardModel) => boolean): Promise<ReloadResult>;
  post(msg: unknown): void;
  openUrl(url: string): void;
  pickProject(projectNumber: number): Promise<void>;
  listProjects(): Promise<{ number: number; title: string }[]>;
}

export interface Ctx { projectId: string; generation: number; }

export type FieldValueMsg = { optionId: string } | { number: number } | { date: string } | null;

export type OpStatus = 'ok' | 'partial' | 'failed';

export interface OpResult {
  type: 'opResult';
  opId: string;
  status: OpStatus;
  done: string[];
  failed?: string;
  message: string;
  createdItemId?: string;
}

class Rejected extends Error {}

interface Step {
  label: string;
  run: () => Promise<void>;
  /** What the server must show once this step's write is visible to reads. */
  check?: (m: BoardModel) => boolean;
}

export interface ControllerOptions {
  /** Waits between read-after-write retries (GitHub reads lag writes by up to ~4 s). */
  retryDelaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_RETRY_DELAYS = [0, 400, 700, 1000, 1500, 2000, 2500, 3000];

export class BoardController {
  private chain: Promise<void> = Promise.resolve();
  private detailReq = '';

  private readonly retryDelays: number[];
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly api: BoardApi, private readonly host: BoardHost, opts: ControllerOptions = {}) {
    this.retryDelays = opts.retryDelaysMs || DEFAULT_RETRY_DELAYS;
    this.sleep = opts.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  }

  /** Entry point for every message from the webview. Resolves when handled. */
  handle(msg: any): Promise<void> {
    if (!msg || typeof msg.type !== 'string') { return Promise.resolve(); }
    switch (msg.type) {
      case 'ready': this.postData(); return Promise.resolve();
      case 'refresh': return this.enqueue(async () => { await this.reloadAndCheck(); });
      case 'openUrl':
        if (typeof msg.url === 'string' && /^https:\/\/github\.com\//.test(msg.url)) { this.host.openUrl(msg.url); }
        return Promise.resolve();
      case 'projects': return this.sendProjects();
      case 'pickProject':
        if (Number.isInteger(msg.number) && msg.number > 0) { return this.host.pickProject(msg.number); }
        return Promise.resolve();
      case 'detail': return this.detail(msg);
      case 'setField': return this.enqueue(() => this.runOp(msg.opId, () => this.planSetField(msg)));
      case 'move': return this.enqueue(() => this.runOp(msg.opId, () => this.planMove(msg)));
      case 'addDraft': return this.enqueue(() => this.runOp(msg.opId, () => this.planAddDraft(msg)));
      default: return Promise.resolve();
    }
  }

  postData(): void {
    const s = this.host.snapshot();
    this.host.post({ type: 'data', model: s.model, generation: s.generation, stale: s.stale, error: s.error });
  }

  // ---------- queue ----------

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.chain.then(task, task);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /**
   * Reload after a write. With `expect`, keep re-reading until the server
   * shows the write (GitHub Projects reads lag writes); stale reads are not
   * published, so the optimistic UI stays. If the server never catches up,
   * publish what it has and say the board may be out of sync.
   */
  private async reloadAndCheck(expect?: (m: BoardModel) => boolean, label = ''): Promise<void> {
    const once = async (accept?: (m: BoardModel) => boolean): Promise<ReloadResult> => {
      try { return await this.host.reload(accept); }
      catch (e: any) { return { ok: false, error: e && e.message }; }
    };
    if (expect) {
      for (const delay of this.retryDelays) {
        if (delay) { await this.sleep(delay); }
        const r = await once(expect);
        if (r.ok || r.superseded) { return; }
        if (!r.notYet) {
          this.host.post({ type: 'unsynced', message: `Board may be out of sync — refresh failed: ${r.error || 'unknown error'}` });
          return;
        }
      }
    }
    const res = await once();
    if (!res.ok && !res.superseded) {
      this.host.post({ type: 'unsynced', message: `Board may be out of sync — refresh failed: ${res.error || 'unknown error'}` });
    } else if (expect && res.ok) {
      this.host.post({ type: 'unsynced', message: `GitHub does not show "${label}" yet — it may appear after Refresh` });
    }
  }

  /** Conjunction of the checks of the steps that succeeded. */
  private expectFrom(steps: Step[]): ((m: BoardModel) => boolean) | undefined {
    const checks = steps.map(s => s.check).filter((c): c is (m: BoardModel) => boolean => !!c);
    return checks.length ? (m => checks.every(c => c(m))) : undefined;
  }

  /** Plan steps (validation may reject), run them in order, report, then reload. */
  private async runOp(opId: unknown, plan: () => { steps: Step[]; label: string; created?: { id?: string } }): Promise<void> {
    const id = typeof opId === 'string' ? opId : '';
    let planned;
    try {
      planned = plan();
    } catch (e: any) {
      this.post({ type: 'opResult', opId: id, status: 'failed', done: [], message: e.message });
      if (!(e instanceof Rejected)) { await this.reloadAndCheck(); }
      return;
    }
    const done: string[] = [];
    const doneSteps: Step[] = [];
    for (const step of planned.steps) {
      try {
        await step.run();
        done.push(step.label);
        doneSteps.push(step);
      } catch (e: any) {
        const status: OpStatus = done.length ? 'partial' : 'failed';
        const saved = done.length ? `${done.join('; ')} — saved. ` : '';
        this.post({
          type: 'opResult', opId: id, status, done, failed: step.label,
          message: `${saved}Not saved: ${step.label}: ${e && e.message}`,
          createdItemId: planned.created && planned.created.id
        });
        await this.reloadAndCheck(this.expectFrom(doneSteps), done.join('; '));
        return;
      }
    }
    this.post({ type: 'opResult', opId: id, status: 'ok', done, message: planned.label, createdItemId: planned.created && planned.created.id });
    await this.reloadAndCheck(this.expectFrom(doneSteps), planned.label);
  }

  private post(r: OpResult): void { this.host.post(r); }

  // ---------- validation helpers ----------

  private model(ctx: any): BoardModel {
    const m = this.host.snapshot().model;
    if (!m) { throw new Rejected('Board is not loaded'); }
    if (!ctx || ctx.projectId !== m.projectId) { throw new Rejected('Project changed — action discarded'); }
    return m;
  }

  private item(m: BoardModel, id: unknown): BItem {
    const it = m.items.find(i => i.id === id);
    if (!it) { throw new Rejected('Item is no longer in this project'); }
    return it;
  }

  private field(m: BoardModel, id: unknown): BField {
    const f = m.fields.find(x => x.id === id);
    if (!f) { throw new Rejected('Unknown field'); }
    return f;
  }

  private option(f: BField, optionId: unknown): string {
    if (f.type !== 'SINGLE_SELECT') { throw new Rejected(`${f.name} is not a single-select field`); }
    const o = (f.options || []).find(x => x.id === optionId);
    if (!o) { throw new Rejected(`Unknown option for ${f.name}`); }
    return o.name;
  }

  private boardView(m: BoardModel, viewNumber: unknown): BView {
    const v = m.views.find(x => x.number === viewNumber && x.layout === 'BOARD' && !!x.colFieldId);
    if (!v) { throw new Rejected('Unknown board view'); }
    return v;
  }

  private optName(f: BField, optionId: string | null): string {
    if (optionId === null) { return 'empty'; }
    return (f.options || []).find(o => o.id === optionId)?.name || optionId;
  }

  private selectStep(m: BoardModel, itemId: string, f: BField, optionId: string | null): Step {
    const check = valueIs(itemId, f.id, optionId === null ? null : { optionId });
    return optionId === null
      ? { label: `${f.name} cleared`, run: () => this.api.clear(m.projectId, itemId, f.id), check }
      : { label: `${f.name} → ${this.optName(f, optionId)}`, run: () => this.api.setOption(m.projectId, itemId, f.id, optionId), check };
  }

  private currentOption(it: BItem, fieldId: string): string | null {
    const v = it.values[fieldId] as any;
    return v && typeof v.optionId === 'string' ? v.optionId : null;
  }

  // ---------- operations ----------

  private planSetField(msg: any) {
    const m = this.model(msg.ctx);
    const it = this.item(m, msg.itemId);
    const f = this.field(m, msg.fieldId);
    const v: FieldValueMsg = msg.value === undefined ? undefined as any : msg.value;
    if (v === undefined) { throw new Rejected('Missing value'); }
    if (f.type === 'TEXT' || f.type === 'OTHER') { throw new Rejected(`${f.name} cannot be edited here`); }
    let step: Step;
    if (v === null) {
      step = { label: `${f.name} cleared`, run: () => this.api.clear(m.projectId, it.id, f.id), check: valueIs(it.id, f.id, null) };
    } else if ('optionId' in v) {
      const name = this.option(f, v.optionId);
      step = { label: `${f.name} → ${name}`, run: () => this.api.setOption(m.projectId, it.id, f.id, v.optionId), check: valueIs(it.id, f.id, { optionId: v.optionId }) };
    } else if ('number' in v) {
      if (f.type !== 'NUMBER') { throw new Rejected(`${f.name} is not a number field`); }
      if (typeof v.number !== 'number' || !isFinite(v.number)) { throw new Rejected('Invalid number'); }
      step = { label: `${f.name} → ${v.number}`, run: () => this.api.setNumber(m.projectId, it.id, f.id, v.number), check: valueIs(it.id, f.id, { number: v.number }) };
    } else if ('date' in v) {
      if (f.type !== 'DATE') { throw new Rejected(`${f.name} is not a date field`); }
      if (!isValidDate(v.date)) { throw new Rejected('Invalid date'); }
      step = { label: `${f.name} → ${v.date}`, run: () => this.api.setDate(m.projectId, it.id, f.id, v.date), check: valueIs(it.id, f.id, { date: v.date }) };
    } else {
      throw new Rejected('Unsupported value');
    }
    return { steps: [step], label: step.label };
  }

  private planMove(msg: any) {
    const m = this.model(msg.ctx);
    const it = this.item(m, msg.itemId);
    const view = this.boardView(m, msg.viewNumber);
    if (msg.colFieldId !== view.colFieldId) { throw new Rejected('Column field does not match the view'); }
    if ((msg.laneFieldId || undefined) !== view.laneFieldId) { throw new Rejected('Swimlane field does not match the view'); }
    const colField = this.field(m, view.colFieldId);
    const colOpt = msg.colOptionId === null ? null : (this.option(colField, msg.colOptionId), msg.colOptionId as string);
    const steps: Step[] = [];
    if (this.currentOption(it, colField.id) !== colOpt) { steps.push(this.selectStep(m, it.id, colField, colOpt)); }
    if (view.laneFieldId) {
      const laneField = this.field(m, view.laneFieldId);
      const laneOpt = msg.laneOptionId === null || msg.laneOptionId === undefined
        ? null : (this.option(laneField, msg.laneOptionId), msg.laneOptionId as string);
      if (this.currentOption(it, laneField.id) !== laneOpt) { steps.push(this.selectStep(m, it.id, laneField, laneOpt)); }
    }
    if (msg.positionChange) {
      const after = msg.afterId === null || msg.afterId === undefined ? null : msg.afterId;
      if (after !== null) {
        if (after === it.id) { throw new Rejected('Item cannot be placed after itself'); }
        this.item(m, after);
      }
      steps.push({ label: 'position', run: () => this.api.setPosition(m.projectId, it.id, after), check: positionIs(it.id, after) });
    }
    if (!steps.length) { throw new Rejected('Nothing to change'); }
    return { steps, label: steps.map(s => s.label).join('; ') };
  }

  private planAddDraft(msg: any) {
    const m = this.model(msg.ctx);
    const title = typeof msg.title === 'string' ? msg.title.trim() : '';
    if (!title) { throw new Rejected('Title is required'); }
    if (title.length > 256) { throw new Rejected('Title is too long (max 256)'); }
    const view = this.boardView(m, msg.viewNumber);
    if (msg.colFieldId !== view.colFieldId) { throw new Rejected('Column field does not match the view'); }
    const colField = this.field(m, view.colFieldId);
    const colOpt = msg.colOptionId === null || msg.colOptionId === undefined ? null : (this.option(colField, msg.colOptionId), msg.colOptionId as string);
    let laneField: BField | undefined;
    let laneOpt: string | null = null;
    if (view.laneFieldId) {
      laneField = this.field(m, view.laneFieldId);
      laneOpt = msg.laneOptionId === null || msg.laneOptionId === undefined ? null : (this.option(laneField, msg.laneOptionId), msg.laneOptionId as string);
    }
    // The created id is recorded once; later steps never re-create the draft.
    const created: { id?: string } = {};
    const steps: Step[] = [{
      label: 'draft created',
      run: async () => { created.id = await this.api.addDraft(m.projectId, title); },
      check: mm => !!created.id && mm.items.some(i => i.id === created.id)
    }];
    const need = () => { if (!created.id) { throw new Error('draft id missing'); } return created.id; };
    const createdValueIs = (fieldId: string, optionId: string) => (mm: BoardModel) => !!created.id && valueIs(created.id, fieldId, { optionId })(mm);
    if (colOpt) { steps.push({ label: `${colField.name} → ${this.optName(colField, colOpt)}`, run: () => this.api.setOption(m.projectId, need(), colField.id, colOpt), check: createdValueIs(colField.id, colOpt) }); }
    if (laneField && laneOpt) { const lf = laneField; const lo = laneOpt; steps.push({ label: `${lf.name} → ${this.optName(lf, lo)}`, run: () => this.api.setOption(m.projectId, need(), lf.id, lo), check: createdValueIs(lf.id, lo) }); }
    return { steps, label: `Draft "${title}" created`, created };
  }

  private async detail(msg: any): Promise<void> {
    const reqId = typeof msg.reqId === 'string' ? msg.reqId : '';
    this.detailReq = reqId;
    let m: BoardModel, it: BItem;
    try { m = this.model(msg.ctx); it = this.item(m, msg.itemId); }
    catch (e: any) { this.host.post({ type: 'detail', reqId, itemId: msg.itemId, error: e.message }); return; }
    try {
      const d = it.contentId
        ? await this.api.detail(it.contentId)
        : { title: it.title, bodyHtml: '', comments: [] };
      if (reqId !== this.detailReq) { return; }
      this.host.post({ type: 'detail', reqId, itemId: it.id, detail: d });
    } catch (e: any) {
      if (reqId !== this.detailReq) { return; }
      this.host.post({ type: 'detail', reqId, itemId: it.id, error: e.message });
    }
  }

  private async sendProjects(): Promise<void> {
    try {
      const list = await this.host.listProjects();
      this.host.post({ type: 'projects', projects: list.map(p => ({ number: p.number, title: p.title })) });
    } catch (e: any) {
      this.host.post({ type: 'projects', projects: [], error: e.message });
    }
  }
}

// ---------- read-after-write checks ----------

type Expected = { optionId: string } | { number: number } | { date: string } | null;

/** The item's field holds exactly `expected` (null = no value). */
export function valueIs(itemId: string, fieldId: string, expected: Expected) {
  return (m: BoardModel): boolean => {
    const it = m.items.find(i => i.id === itemId);
    if (!it) { return false; }
    const v = it.values[fieldId] as any;
    if (expected === null) { return v === undefined; }
    if (!v) { return false; }
    if ('optionId' in expected) { return v.optionId === expected.optionId; }
    if ('number' in expected) { return v.number === expected.number; }
    return v.date === expected.date;
  };
}

/** The item sits directly after `afterId` (or first, for null) in project order. */
export function positionIs(itemId: string, afterId: string | null) {
  return (m: BoardModel): boolean => {
    const idx = m.items.findIndex(i => i.id === itemId);
    if (idx < 0) { return false; }
    if (afterId === null) { return idx === 0; }
    return idx > 0 && m.items[idx - 1].id === afterId;
  };
}
