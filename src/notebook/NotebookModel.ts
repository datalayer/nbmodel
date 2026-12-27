/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * A notebook over a Loro document.
 *
 * The tree `notebook` has one root node (`nbformat`, `nbformat_minor`,
 * `metadata`) whose children are the cells, in order. A cell node holds
 * `id`, `cell_type`, `source` (a LoroText), `metadata` (a LoroMap) and, for
 * a code cell, `execution_count`, `execution_state` and `outputs` (a
 * LoroList of LoroMap, a stream output's `text` being a LoroText). The root
 * map `state` holds what is not nbformat, such as `document_id`.
 *
 * The place of a cell among the others is a fractional index, which Loro
 * writes with the node. Two cells inserted at the same place at the same
 * time hold the same index. Loro, asked to put a cell between two such
 * cells, gives the second one a new index: a move of a cell nobody touched,
 * which brings it back when another client deleted it meanwhile. The model
 * never asks for that: a cell aimed between cells of one index goes to the
 * nearest place beside them (see `placeAmong`).
 *
 * This is what an editor binds to: a JupyterLab shared model, a React
 * notebook. It imports neither React nor Lexical.
 */

import {
  Cursor,
  type LoroDoc,
  type LoroEventBatch,
  LoroList,
  LoroMap,
  LoroText,
  type LoroTree,
  type LoroTreeNode,
  type TreeID,
} from 'loro-crdt';
import { base64ToBytes, bytesToBase64 } from './base64';
import { NOTEBOOK_STATE, NOTEBOOK_TREE } from './schema';

export type CellType = 'code' | 'markdown' | 'raw';

export type ExecutionState = 'idle' | 'running';

export type JSONValue =
  | null
  | boolean
  | number
  | string
  | JSONValue[]
  | { [key: string]: JSONValue };

export type JSONObject = { [key: string]: JSONValue };

/** An output as nbformat writes it. */
export type NotebookOutput = JSONObject & { output_type: string };

/** A cell as nbformat writes it. */
export type NotebookCellJSON = {
  id: string;
  cell_type: CellType;
  source: string;
  metadata: JSONObject;
  execution_count?: number | null;
  outputs?: NotebookOutput[];
  attachments?: JSONObject;
};

/** A notebook as nbformat writes it. */
export type NotebookJSON = {
  cells: NotebookCellJSON[];
  metadata: JSONObject;
  nbformat: number;
  nbformat_minor: number;
};

/** What a new cell is made of: all but the type is optional. */
export type NewCell = {
  cell_type: CellType;
  id?: string;
  source?: string | string[];
  metadata?: JSONObject;
  execution_count?: number | null;
  outputs?: NotebookOutput[];
  attachments?: JSONObject;
};

/** A change to a text, as Quill and CodeMirror describe one. */
export type TextDelta = Array<{ retain?: number; insert?: string; delete?: number }>;

/** `local`: made through this document. `remote`: imported from the room. */
export type ChangeOrigin = 'local' | 'remote';

export type NotebookChange =
  /** Cells were inserted, deleted or moved: read `cells` again. */
  | { type: 'cells'; inserted: string[]; deleted: string[]; moved: string[] }
  /** A cell's source changed by `delta`. */
  | { type: 'source'; cellId: string; delta: TextDelta }
  /** A cell's outputs changed: read `outputs()` again. */
  | { type: 'outputs'; cellId: string }
  /** Fields of a cell changed: `cell_type`, `execution_count`, `execution_state`, `attachments`. */
  | { type: 'cell'; cellId: string; keys: string[] }
  | { type: 'cellMetadata'; cellId: string; keys: string[] }
  /** The notebook's metadata, `nbformat` or `nbformat_minor` changed. */
  | { type: 'metadata'; keys: string[] }
  /** The `state` map changed. */
  | { type: 'state'; keys: string[] };

export type NotebookChangeEvent = {
  origin: ChangeOrigin;
  /** The origin string of the commit, when it gave one. */
  commitOrigin?: string;
  changes: NotebookChange[];
};

export type NotebookModelOptions = {
  /** The origin given to this model's commits. Default `notebook`. */
  origin?: string;
};

const DEFAULT_NBFORMAT = 4;
const DEFAULT_NBFORMAT_MINOR = 5;

function newCellId(): string {
  const random = globalThis.crypto?.randomUUID?.();
  return random ?? `${Math.random().toString(16).slice(2, 10)}-${Date.now().toString(16)}`;
}

function joinSource(source: string | string[] | undefined): string {
  if (source === undefined) {
    return '';
  }
  return Array.isArray(source) ? source.join('') : source;
}

/**
 * The place to put a cell that is aimed at `at` among `count` others, such
 * that Loro writes the place of that cell only. `place(index)` is the
 * fractional index of the other cell at `index`, undefined when it is not
 * known; the answer is then undefined too.
 *
 * It is `at`, unless the cells on both sides hold the same fractional index
 * (they were inserted there at the same time). Nothing fits between two
 * equal indexes: Loro would re-index the second one, and the equal ones
 * after it, each with a move. A move brings back a cell that another client
 * deletes at the same time. So the cell goes beside the cells of that index
 * instead: after the last of them when `toward` is positive, before the
 * first when negative, at the nearer end (the last, when both are as near)
 * when zero.
 */
function placeAmong(
  count: number,
  place: (index: number) => string | undefined,
  at: number,
  toward: number,
): number | undefined {
  if (at <= 0 || at >= count) {
    return at;
  }
  const same = place(at - 1);
  const next = place(at);
  if (same === undefined || next === undefined) {
    return undefined;
  }
  if (next !== same) {
    return at;
  }
  let low = at - 1;
  let high = at;
  for (;;) {
    if (toward >= 0) {
      high++;
      if (high === count) {
        return high;
      }
      const found = place(high);
      if (found === undefined) {
        return undefined;
      }
      if (found !== same) {
        return high;
      }
    }
    if (toward <= 0) {
      low--;
      if (low < 0) {
        return 0;
      }
      const found = place(low);
      if (found === undefined) {
        return undefined;
      }
      if (found !== same) {
        return low + 1;
      }
    }
  }
}

function compareTreeIds(a: TreeID, b: TreeID): number {
  const [counterA, peerA] = a.split('@');
  const [counterB, peerB] = b.split('@');
  const peerOrder = BigInt(peerA) < BigInt(peerB) ? -1 : BigInt(peerA) > BigInt(peerB) ? 1 : 0;
  return peerOrder !== 0 ? peerOrder : Number(counterA) - Number(counterB);
}

/** One cell. Got from the model, valid until the cell is deleted. */
export class NotebookCell {
  readonly treeId: TreeID;
  private readonly model: NotebookModel;
  private readonly node: LoroTreeNode;

  /** @internal */
  constructor(model: NotebookModel, node: LoroTreeNode) {
    this.model = model;
    this.node = node;
    this.treeId = node.id;
  }

  /** The nbformat cell id. */
  get id(): string {
    return this.node.data.get('id') as string;
  }

  get cellType(): CellType {
    return this.node.data.get('cell_type') as CellType;
  }

  get isDeleted(): boolean {
    return this.node.isDeleted();
  }

  /**
   * @internal
   * The cell's fractional index, when the document has the cell at `index`
   * among the cells; undefined when it has it elsewhere or no longer.
   */
  placeAt(index: number): string | undefined {
    return this.node.index() === index ? this.node.fractionalIndex() : undefined;
  }

  /** The source as a LoroText, for a binding that applies its own deltas. Commit through `model.transact`. */
  get sourceText(): LoroText {
    return this.node.data.get('source') as LoroText;
  }

  get source(): string {
    return this.sourceText.toString();
  }

  /**
   * Replace `deleteCount` characters at `index` by `insert`: one editor
   * change, sent as that change and nothing more.
   */
  spliceSource(index: number, deleteCount: number, insert = ''): void {
    this.model.transact(() => {
      this.sourceText.splice(index, deleteCount, insert);
    });
  }

  /** Apply a delta, as an editor gives one for a transaction. */
  applySourceDelta(delta: TextDelta): void {
    this.model.transact(() => {
      this.sourceText.applyDelta(delta as never);
    });
  }

  /** Set the whole source: only the difference with the current one is written. */
  setSource(source: string): void {
    this.model.transact(() => {
      this.sourceText.update(source);
    });
  }

  /** A position in the source that stays on its character while others edit, for presence. */
  cursorAt(offset: number): string | null {
    const cursor = this.sourceText.getCursor(offset);
    return cursor ? bytesToBase64(cursor.encode()) : null;
  }

  /** Where a `cursorAt` position is now, or null when it cannot be resolved. */
  offsetOf(cursor: string): number | null {
    try {
      const position = this.model.doc.getCursorPos(Cursor.decode(base64ToBytes(cursor)));
      return position ? position.offset : null;
    } catch {
      return null;
    }
  }

  setCellType(cellType: CellType): void {
    if (cellType === this.cellType) {
      return;
    }
    this.model.transact(() => {
      const data = this.node.data;
      data.set('cell_type', cellType);
      if (cellType === 'code') {
        if (data.get('outputs') === undefined) {
          data.setContainer('outputs', new LoroList());
        }
        data.set('execution_count', null);
        data.set('execution_state', 'idle');
      } else {
        data.delete('outputs');
        data.delete('execution_count');
        data.delete('execution_state');
      }
    });
  }

  private get metadataMap(): LoroMap {
    return this.node.data.get('metadata') as LoroMap;
  }

  get metadata(): JSONObject {
    return this.metadataMap.toJSON() as JSONObject;
  }

  setMetadata(key: string, value: JSONValue): void {
    this.model.transact(() => {
      this.metadataMap.set(key, value as never);
    });
  }

  deleteMetadata(key: string): void {
    this.model.transact(() => {
      this.metadataMap.delete(key);
    });
  }

  get executionCount(): number | null {
    const count = this.node.data.get('execution_count');
    return typeof count === 'number' ? count : null;
  }

  set executionCount(count: number | null) {
    this.model.transact(() => {
      this.node.data.set('execution_count', count);
    });
  }

  get executionState(): ExecutionState {
    return this.node.data.get('execution_state') === 'running' ? 'running' : 'idle';
  }

  set executionState(state: ExecutionState) {
    this.model.transact(() => {
      this.node.data.set('execution_state', state);
    });
  }

  private get outputList(): LoroList | undefined {
    return this.node.data.get('outputs') as LoroList | undefined;
  }

  get outputCount(): number {
    return this.outputList?.length ?? 0;
  }

  /** The outputs as nbformat writes them. Empty for a cell that is not code. */
  get outputs(): NotebookOutput[] {
    const list = this.outputList;
    return list ? (list.toJSON() as NotebookOutput[]) : [];
  }

  setOutputs(outputs: NotebookOutput[]): void {
    this.model.transact(() => {
      const list = this.requireOutputs();
      if (list.length > 0) {
        list.delete(0, list.length);
      }
      outputs.forEach((output, index) => writeOutput(list, index, output));
    });
  }

  clearOutputs(): void {
    if (this.outputCount > 0) {
      this.setOutputs([]);
    }
  }

  /**
   * Add an output. A stream output that follows one of the same name is
   * appended to it, as Jupyter does: the text grows by what was printed.
   */
  appendOutput(output: NotebookOutput): void {
    this.model.transact(() => {
      const list = this.requireOutputs();
      if (output.output_type === 'stream' && list.length > 0) {
        const last = list.get(list.length - 1) as LoroMap;
        if (last.get('output_type') === 'stream' && last.get('name') === output.name) {
          const text = last.get('text') as LoroText;
          text.insert(text.length, joinSource(output.text as string | string[]));
          return;
        }
      }
      writeOutput(list, list.length, output);
    });
  }

  /** Replace the output at `index`, as a display update does. */
  setOutput(index: number, output: NotebookOutput): void {
    this.model.transact(() => {
      const list = this.requireOutputs();
      list.delete(index, 1);
      writeOutput(list, index, output);
    });
  }

  toJSON(): NotebookCellJSON {
    const data = this.node.data;
    const cellType = this.cellType;
    const cell: NotebookCellJSON = {
      id: this.id,
      cell_type: cellType,
      source: this.source,
      metadata: this.metadata,
    };
    if (cellType === 'code') {
      cell.execution_count = this.executionCount;
      cell.outputs = this.outputs;
    }
    const attachments = data.get('attachments');
    if (attachments !== undefined) {
      cell.attachments = attachments as JSONObject;
    }
    return cell;
  }

  private requireOutputs(): LoroList {
    const list = this.outputList;
    if (!list) {
      throw new Error(`nbmodel: the ${this.cellType} cell "${this.id}" has no outputs`);
    }
    return list;
  }
}

function writeOutput(list: LoroList, index: number, output: NotebookOutput): void {
  const map = list.insertContainer(index, new LoroMap());
  for (const key of Object.keys(output)) {
    if (key === 'text' && output.output_type === 'stream') {
      const text = map.setContainer('text', new LoroText());
      text.insert(0, joinSource(output.text as string | string[]));
    } else {
      map.set(key, output[key] as never);
    }
  }
}

export class NotebookModel {
  readonly doc: LoroDoc;
  readonly tree: LoroTree;
  private readonly state: LoroMap;
  private readonly origin: string;
  private depth = 0;
  private rootNode: LoroTreeNode | null = null;
  private cellsCache: NotebookCell[] | null = null;
  private byTreeId = new Map<TreeID, NotebookCell>();
  private byId: Map<string, NotebookCell> | null = null;
  private listeners = new Set<(event: NotebookChangeEvent) => void>();
  private unsubscribes: Array<() => void> = [];

  constructor(doc: LoroDoc, options: NotebookModelOptions = {}) {
    this.doc = doc;
    this.tree = doc.getTree(NOTEBOOK_TREE);
    this.state = doc.getMap(NOTEBOOK_STATE);
    this.origin = options.origin ?? 'notebook';
    this.unsubscribes.push(
      this.tree.subscribe((batch) => this.onTreeEvents(batch)),
      this.state.subscribe((batch) => this.onStateEvents(batch)),
    );
  }

  /** Write a notebook into a document and return its model. */
  static fromJSON(doc: LoroDoc, notebook: Partial<NotebookJSON>, options?: NotebookModelOptions): NotebookModel {
    const model = new NotebookModel(doc, options);
    model.fromJSON(notebook);
    return model;
  }

  /** Stop listening to the document. The document is left as it is. */
  dispose(): void {
    this.unsubscribes.forEach((unsubscribe) => unsubscribe());
    this.unsubscribes = [];
    this.listeners.clear();
  }

  /**
   * Group several changes into one commit: one update sent, one event told.
   * Every method of the model and of its cells already runs in one.
   */
  transact<T>(change: () => T): T {
    this.depth++;
    try {
      return change();
    } finally {
      this.depth--;
      if (this.depth === 0) {
        this.doc.commit({ origin: this.origin });
      }
    }
  }

  /** Told after each commit or import that changed the notebook. */
  subscribe(listener: (event: NotebookChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /* The notebook */

  /** True once the room holds a notebook root. A new room gets one from the server. */
  get isInitialized(): boolean {
    return this.findRoot() !== null;
  }

  get nbformat(): number {
    const value = this.findRoot()?.data.get('nbformat');
    return typeof value === 'number' ? value : DEFAULT_NBFORMAT;
  }

  get nbformatMinor(): number {
    const value = this.findRoot()?.data.get('nbformat_minor');
    return typeof value === 'number' ? value : DEFAULT_NBFORMAT_MINOR;
  }

  get metadata(): JSONObject {
    const map = this.findRoot()?.data.get('metadata') as LoroMap | undefined;
    return map ? (map.toJSON() as JSONObject) : {};
  }

  setMetadata(key: string, value: JSONValue): void {
    this.transact(() => {
      (this.root().data.get('metadata') as LoroMap).set(key, value as never);
    });
  }

  deleteMetadata(key: string): void {
    this.transact(() => {
      (this.root().data.get('metadata') as LoroMap).delete(key);
    });
  }

  getState(key: string): JSONValue | undefined {
    return this.state.get(key) as JSONValue | undefined;
  }

  setState(key: string, value: JSONValue): void {
    this.transact(() => {
      this.state.set(key, value as never);
    });
  }

  /* Cells */

  /** The cells in order. The same array until cells are inserted, deleted or moved. */
  get cells(): NotebookCell[] {
    if (this.cellsCache) {
      return this.cellsCache;
    }
    const root = this.findRoot();
    const nodes = root ? (root.children() ?? []) : [];
    const cells = nodes.map((node) => this.cellOf(node));
    this.cellsCache = cells;
    return cells;
  }

  get length(): number {
    return this.cells.length;
  }

  get cellIds(): string[] {
    return this.cells.map((cell) => cell.id);
  }

  getCell(id: string): NotebookCell | undefined {
    if (!this.byId) {
      this.byId = new Map(this.cells.map((cell) => [cell.id, cell]));
    }
    return this.byId.get(id);
  }

  cellAt(index: number): NotebookCell | undefined {
    return this.cells[index];
  }

  indexOf(id: string): number {
    return this.cells.findIndex((cell) => cell.id === id);
  }

  /**
   * Insert a cell at `index` (at the end when omitted) and return it.
   * Between two cells that were inserted at the same place at the same time
   * the cell goes beside them (see `placeAmong`).
   */
  insertCell(cell: NewCell, index?: number): NotebookCell {
    return this.transact(() => {
      const root = this.root();
      const at = index === undefined ? this.length : this.gap(Math.max(0, Math.min(index, this.length)));
      const node = this.writeCell(root, at, cell);
      this.invalidateCells();
      return this.cellOf(node);
    });
  }

  deleteCell(id: string): void {
    const cell = this.requireCell(id);
    this.transact(() => {
      this.tree.delete(cell.treeId);
      this.invalidateCells();
    });
  }

  /**
   * Move a cell so it ends up at `toIndex`. Only its place is written, not
   * its content. Between two cells that were inserted at the same place at
   * the same time the cell goes past them, in the direction it moves (see
   * `placeAmong`).
   */
  moveCell(id: string, toIndex: number): void {
    this.moveNode(this.requireCell(id).treeId, toIndex);
  }

  /**
   * @internal
   * `moveCell` for the cell of a tree node: what a binding that holds the
   * nodes, not the ids, moves its cells with.
   */
  moveNode(treeId: TreeID, toIndex: number): void {
    const from = this.tree.getNodeByID(treeId)?.index();
    if (from === undefined) {
      throw new Error(`nbmodel: no cell of the node "${treeId}" in the notebook`);
    }
    const to = Math.max(0, Math.min(toIndex, this.length - 1));
    if (from === to) {
      return;
    }
    this.transact(() => {
      this.tree.move(treeId, this.root().id, this.gap(to, from));
      this.invalidateCells();
    });
  }

  /* nbformat */

  toJSON(): NotebookJSON {
    return {
      cells: this.cells.map((cell) => cell.toJSON()),
      metadata: this.metadata,
      nbformat: this.nbformat,
      nbformat_minor: this.nbformatMinor,
    };
  }

  /** Replace the notebook by `notebook`, in one commit. */
  fromJSON(notebook: Partial<NotebookJSON>): void {
    this.transact(() => {
      const root = this.root();
      for (const child of root.children() ?? []) {
        this.tree.delete(child.id);
      }
      root.data.set('nbformat', notebook.nbformat ?? DEFAULT_NBFORMAT);
      root.data.set('nbformat_minor', notebook.nbformat_minor ?? DEFAULT_NBFORMAT_MINOR);
      const metadata = root.data.get('metadata') as LoroMap;
      for (const key of metadata.keys()) {
        metadata.delete(key);
      }
      for (const [key, value] of Object.entries(notebook.metadata ?? {})) {
        metadata.set(key, value as never);
      }
      (notebook.cells ?? []).forEach((cell, index) => this.writeCell(root, index, cell));
      this.invalidateCells();
    });
  }

  /* Internals */

  /**
   * The root node, or null when the room has none yet. Should two exist (two
   * peers wrote one into an empty room at the same moment), every peer picks
   * the same one.
   */
  private findRoot(): LoroTreeNode | null {
    if (this.rootNode && !this.rootNode.isDeleted()) {
      return this.rootNode;
    }
    const roots = this.tree.roots();
    if (roots.length === 0) {
      this.rootNode = null;
      return null;
    }
    this.rootNode = roots.reduce((first, node) =>
      compareTreeIds(node.id, first.id) < 0 ? node : first,
    );
    return this.rootNode;
  }

  /** The root node, created when the room has none. */
  private root(): LoroTreeNode {
    const existing = this.findRoot();
    if (existing) {
      return existing;
    }
    const root = this.tree.createNode();
    root.data.set('nbformat', DEFAULT_NBFORMAT);
    root.data.set('nbformat_minor', DEFAULT_NBFORMAT_MINOR);
    root.data.setContainer('metadata', new LoroMap());
    this.rootNode = root;
    return root;
  }

  private writeCell(root: LoroTreeNode, index: number, cell: NewCell): LoroTreeNode {
    const node = root.createNode(index);
    const data = node.data;
    data.set('id', cell.id ?? newCellId());
    data.set('cell_type', cell.cell_type);
    const source = data.setContainer('source', new LoroText());
    const text = joinSource(cell.source);
    if (text.length > 0) {
      source.insert(0, text);
    }
    const metadata = data.setContainer('metadata', new LoroMap());
    for (const [key, value] of Object.entries(cell.metadata ?? {})) {
      metadata.set(key, value as never);
    }
    if (cell.attachments !== undefined) {
      data.set('attachments', cell.attachments as never);
    }
    if (cell.cell_type === 'code') {
      data.set('execution_count', cell.execution_count ?? null);
      data.set('execution_state', 'idle');
      const outputs = data.setContainer('outputs', new LoroList());
      (cell.outputs ?? []).forEach((output, at) => writeOutput(outputs, at, output));
    }
    return node;
  }

  private cellOf(node: LoroTreeNode): NotebookCell {
    let cell = this.byTreeId.get(node.id);
    if (!cell) {
      cell = new NotebookCell(this, node);
      this.byTreeId.set(node.id, cell);
    }
    return cell;
  }

  private requireCell(id: string): NotebookCell {
    const cell = this.getCell(id);
    if (!cell) {
      throw new Error(`nbmodel: no cell "${id}" in the notebook`);
    }
    return cell;
  }

  private invalidateCells(): void {
    this.cellsCache = null;
    this.byId = null;
  }

  /**
   * The place to put a cell aimed at `at` among the other cells (see
   * `placeAmong`). `from` is where the cell is when it is one of the
   * notebook's, being moved: it is not one of the others.
   *
   * The neighbours are those the model knows, each one checked against the
   * document (it is at that place there): reading two cells, not listing
   * them all. When one is not where the model had it, the cells are read
   * again.
   */
  private gap(at: number, from = -1): number {
    const toward = from < 0 ? 0 : from < at ? 1 : -1;
    for (let attempt = 0; attempt < 2; attempt++) {
      const cells = this.cells;
      const count = from < 0 ? cells.length : cells.length - 1;
      const place = (index: number): string | undefined => {
        const position = from >= 0 && index >= from ? index + 1 : index;
        return cells[position].placeAt(position);
      };
      const found = placeAmong(count, place, at, toward);
      if (found !== undefined) {
        return found;
      }
      this.invalidateCells();
    }
    return at;
  }

  private onStateEvents(batch: LoroEventBatch): void {
    const keys: string[] = [];
    for (const event of batch.events) {
      if (event.diff.type === 'map') {
        keys.push(...Object.keys(event.diff.updated));
      }
    }
    if (keys.length > 0) {
      this.emit(batch, [{ type: 'state', keys }]);
    }
  }

  private onTreeEvents(batch: LoroEventBatch): void {
    const changes: NotebookChange[] = [];
    const root = this.findRoot();
    const rootId = root?.id;
    const outputsChanged = new Set<string>();
    // The cells as they were before a structural change, to name the deleted ones.
    const before = this.byTreeId;
    // A cell created in this batch is told once, as inserted: its content is not a change to it.
    const created = new Set<TreeID>();
    for (const event of batch.events) {
      if (event.diff.type === 'tree' && event.path.length === 1) {
        for (const item of event.diff.diff) {
          if (item.action === 'create') {
            created.add(item.target);
          }
        }
      }
    }

    for (const event of batch.events) {
      const path = event.path;
      if (event.diff.type === 'tree' && path.length === 1) {
        const inserted: string[] = [];
        const deleted: string[] = [];
        const moved: string[] = [];
        this.invalidateCells();
        this.rootNode = null;
        for (const item of event.diff.diff) {
          if (item.action === 'create') {
            if (item.parent !== undefined) {
              const node = this.tree.getNodeByID(item.target);
              const id = node?.data.get('id');
              if (typeof id === 'string') {
                inserted.push(id);
              }
            }
          } else if (item.action === 'delete') {
            // The id is read from the deleted node's data, which Loro keeps.
            const cell = before.get(item.target);
            const id = cell ? safeId(() => cell.id) : safeId(() => this.tree.getNodeByID(item.target)?.data.get('id'));
            before.delete(item.target);
            if (typeof id === 'string') {
              deleted.push(id);
            }
          } else if (item.action === 'move') {
            const node = this.tree.getNodeByID(item.target);
            const id = node?.data.get('id');
            if (typeof id === 'string') {
              moved.push(id);
            }
          }
        }
        if (inserted.length > 0 || deleted.length > 0 || moved.length > 0) {
          changes.push({ type: 'cells', inserted, deleted, moved });
        }
        continue;
      }
      const treeId = path[1] as TreeID | undefined;
      if (treeId === undefined || (created.has(treeId) && treeId !== rootId)) {
        continue;
      }
      const field = path[2];
      if (treeId === rootId) {
        if (event.diff.type === 'map') {
          changes.push({ type: 'metadata', keys: Object.keys(event.diff.updated) });
        }
        continue;
      }
      const node = this.tree.getNodeByID(treeId);
      const cellId = node?.data.get('id');
      if (typeof cellId !== 'string') {
        continue;
      }
      if (field === undefined) {
        if (event.diff.type === 'map') {
          const keys = Object.keys(event.diff.updated).filter(
            (key) => key !== 'source' && key !== 'metadata' && key !== 'outputs' && key !== 'id',
          );
          if (keys.length > 0) {
            changes.push({ type: 'cell', cellId, keys });
          }
          if ('outputs' in event.diff.updated) {
            outputsChanged.add(cellId);
          }
        }
      } else if (field === 'source') {
        if (event.diff.type === 'text') {
          changes.push({ type: 'source', cellId, delta: event.diff.diff as TextDelta });
        }
      } else if (field === 'metadata') {
        if (event.diff.type === 'map') {
          changes.push({ type: 'cellMetadata', cellId, keys: Object.keys(event.diff.updated) });
        }
      } else if (field === 'outputs') {
        outputsChanged.add(cellId);
      }
    }
    for (const cellId of outputsChanged) {
      changes.push({ type: 'outputs', cellId });
    }
    if (changes.length > 0) {
      this.emit(batch, changes);
    }
  }

  private emit(batch: LoroEventBatch, changes: NotebookChange[]): void {
    const event: NotebookChangeEvent = {
      origin: batch.by === 'local' ? 'local' : 'remote',
      ...(batch.origin ? { commitOrigin: batch.origin } : {}),
      changes,
    };
    for (const listener of Array.from(this.listeners)) {
      listener(event);
    }
  }
}

function safeId(read: () => unknown): unknown {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** Write an empty notebook root into a document that has none: what a server does for a new room. */
export function initNotebook(doc: LoroDoc, notebook: Partial<NotebookJSON> = {}): void {
  const model = new NotebookModel(doc);
  try {
    if (!model.isInitialized || (notebook.cells?.length ?? 0) > 0) {
      model.fromJSON(notebook);
    }
  } finally {
    model.dispose();
  }
}
