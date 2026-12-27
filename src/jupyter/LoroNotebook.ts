/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * A JupyterLab shared notebook over a Loro document.
 *
 * `LoroNotebook` implements `@jupyter/ydoc`'s `ISharedNotebook` and its
 * cells `ISharedCodeCell`, `ISharedMarkdownCell` and `ISharedRawCell`, on
 * the notebook schema of `@datalayer/nbmodel`: JupyterLab's
 * `NotebookModel` and `CellModel` run on it as they do on a `YNotebook`.
 *
 * What it costs: a change in the room is turned into the change of the
 * cells it touches and nothing else; a text edit is a splice; a moved cell
 * is moved, not copied; nothing here reads the whole notebook after it was
 * loaded.
 */

import type {
  CellChange,
  Delta,
  IAwareness,
  IExecutionState,
  IMapChange,
  ISharedCell,
  ISharedCodeCell,
  ISharedMarkdownCell,
  ISharedNotebook,
  ISharedRawCell,
  MapChanges,
  NotebookChange,
  SharedCell,
} from '@jupyter/ydoc';
import type * as nbformat from '@jupyterlab/nbformat';
import { JSONExt, type JSONObject, type JSONValue, type PartialJSONValue } from '@lumino/coreutils';
import { type ISignal, Signal } from '@lumino/signaling';
import {
  type Cursor,
  LoroDoc,
  type LoroEventBatch,
  LoroList,
  LoroMap,
  LoroText,
  type LoroTree,
  type LoroTreeNode,
  type TreeID,
  UndoManager,
} from 'loro-crdt';
import { NOTEBOOK_STATE, NOTEBOOK_TREE } from '../notebook';
import type { NotebookPresence } from './presence';
import { type NewCell, NotebookCell, NotebookModel } from '../notebook';
import { LoroAwareness } from './awareness';
import { CellPresence } from './cellPresence';

/** The origin of an undoable change made through the shared model. */
export const ORIGIN_EDIT = 'jupyter';

/** Origins starting with this are not undone: outputs, execution state, metadata. */
export const NO_UNDO_PREFIX = 'noundo-';

/** The origin of a change that is not undoable. */
export const ORIGIN_NO_UNDO = `${NO_UNDO_PREFIX}jupyter`;

/**
 * The origin of a change the cell models made themselves and must not be
 * told again: what `@jupyter/ydoc` calls `silent-change`.
 */
export const ORIGIN_SILENT = `${NO_UNDO_PREFIX}silent`;

/** The transaction origin JupyterLab's cell models give for their own writes. */
const SILENT_CHANGE = 'silent-change';

/** Structural changes of one batch applied one by one up to this many; a larger batch is read again as a whole. */
const SEQUENTIAL_LIMIT = 16;

const DEFAULT_MERGE_INTERVAL_MS = 500;
const DEFAULT_MAX_UNDO_STEPS = 200;

export type LoroNotebookOptions = {
  /** The document to edit. A new one by default: a provider syncs it with its room. */
  doc?: LoroDoc;
  /** Edits closer than this are undone together, ms. Default 500. */
  undoMergeIntervalMs?: number;
  /** How many undo steps are kept. Default 200. */
  maxUndoSteps?: number;
};

/** An entry of the undo or redo stack: `meta` is the host's, as with a Yjs undo manager. */
export type UndoStackItem = { meta: Map<unknown, unknown> };

/** Where the caret was when an undo step was recorded, and how to put it back. */
export type UndoSelectionSource = {
  /** The cell being edited and its selection, or null when the editor is not focused. */
  capture(): { cell: string; cursors: Cursor[] } | null;
  /** Put the selection back after the step was undone or redone. */
  restore(cursors: Cursor[]): void;
};

function plain(value: unknown): any {
  if (value && typeof value === 'object' && typeof (value as { toJSON?: unknown }).toJSON === 'function') {
    return (value as { toJSON(): unknown }).toJSON();
  }
  return value;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (a === undefined || b === undefined) {
    return false;
  }
  return JSONExt.deepEqual(a as JSONValue, b as JSONValue);
}

function joinText(text: unknown): string {
  if (Array.isArray(text)) {
    return text.join('');
  }
  return typeof text === 'string' ? text : '';
}

/** Write an nbformat output at `index` of an outputs list: a stream's text is a LoroText. */
function writeOutput(list: LoroList, index: number, output: nbformat.IOutput): void {
  const map = list.insertContainer(index, new LoroMap());
  for (const key of Object.keys(output)) {
    if (key === 'text' && output.output_type === 'stream') {
      const text = map.setContainer('text', new LoroText());
      const value = joinText(output.text);
      if (value.length > 0) {
        text.insert(0, value);
      }
    } else {
      map.set(key, output[key] as never);
    }
  }
}

/**
 * Undo and redo of the local changes of one notebook, on Loro's
 * `UndoManager`: what the other peers and the server wrote is never undone.
 * It has the shape JupyterLab reads of a Yjs undo manager (`undoStack`,
 * `redoStack`, an item's `meta`).
 */
export class LoroUndoManager {
  private readonly doc: LoroDoc;
  private readonly mergeIntervalMs: number;
  private readonly maxUndoSteps: number;
  private manager: UndoManager | null = null;
  private items = new Map<number, UndoStackItem>();
  private selections = new Map<number, string>();
  private nextItem = 1;
  private sources = new Map<string, Set<UndoSelectionSource>>();

  /** @internal */
  constructor(doc: LoroDoc, options: { mergeIntervalMs: number; maxUndoSteps: number }) {
    this.doc = doc;
    this.mergeIntervalMs = options.mergeIntervalMs;
    this.maxUndoSteps = options.maxUndoSteps;
  }

  /** @internal Start recording: the notebook is in sync with its document. */
  attach(): void {
    if (this.manager) {
      return;
    }
    this.manager = new UndoManager(this.doc, {
      mergeInterval: this.mergeIntervalMs,
      maxUndoSteps: this.maxUndoSteps,
      excludeOriginPrefixes: [NO_UNDO_PREFIX, 'sync-'],
      onPush: () => {
        const item = this.nextItem++;
        this.items.set(item, { meta: new Map() });
        const cursors: Cursor[] = [];
        const selection = this.capture();
        if (selection) {
          this.selections.set(item, selection.cell);
          cursors.push(...selection.cursors);
        }
        this.trim();
        return { value: item, cursors };
      },
      onPop: (_isUndo, popped) => {
        const item = popped.value as number;
        const cell = this.selections.get(item);
        this.items.delete(item);
        this.selections.delete(item);
        if (cell !== undefined && popped.cursors.length > 0) {
          for (const source of Array.from(this.sources.get(cell) ?? [])) {
            source.restore(popped.cursors);
          }
        }
      },
    });
  }

  /** @internal Stop recording and forget the history. */
  detach(): void {
    if (this.manager) {
      this.manager.free();
      this.manager = null;
    }
    this.items.clear();
    this.selections.clear();
  }

  /**
   * The undo stack as JupyterLab reads it: its last item is the step the
   * next `undo()` reverts. Steps merged into it or dropped are not listed.
   */
  get undoStack(): UndoStackItem[] {
    return this.stackOf(this.manager?.topUndoValue());
  }

  get redoStack(): UndoStackItem[] {
    return this.stackOf(this.manager?.topRedoValue());
  }

  canUndo(): boolean {
    return this.manager?.canUndo() ?? false;
  }

  canRedo(): boolean {
    return this.manager?.canRedo() ?? false;
  }

  undo(): boolean {
    return this.manager?.undo() ?? false;
  }

  redo(): boolean {
    return this.manager?.redo() ?? false;
  }

  clear(): void {
    this.manager?.clear();
    this.items.clear();
    this.selections.clear();
  }

  /**
   * Register an editor of the cell `cellId`, so that the caret is put back
   * where it was when a step is undone. Returns how to unregister it.
   */
  addSelectionSource(cellId: string, source: UndoSelectionSource): () => void {
    let sources = this.sources.get(cellId);
    if (!sources) {
      sources = new Set();
      this.sources.set(cellId, sources);
    }
    sources.add(source);
    return () => {
      const current = this.sources.get(cellId);
      if (current) {
        current.delete(source);
        if (current.size === 0) {
          this.sources.delete(cellId);
        }
      }
    };
  }

  private capture(): { cell: string; cursors: Cursor[] } | null {
    for (const sources of this.sources.values()) {
      for (const source of sources) {
        const selection = source.capture();
        if (selection) {
          return selection;
        }
      }
    }
    return null;
  }

  private stackOf(top: unknown): UndoStackItem[] {
    if (typeof top !== 'number') {
      return [];
    }
    const item = this.items.get(top);
    return item ? [item] : [];
  }

  /** Items of steps that were merged or evicted are never popped: drop the oldest. */
  private trim(): void {
    const limit = this.maxUndoSteps * 4;
    if (this.items.size <= limit) {
      return;
    }
    for (const key of this.items.keys()) {
      this.items.delete(key);
      this.selections.delete(key);
      if (this.items.size <= limit / 2) {
        break;
      }
    }
  }
}

const UNREAD = Symbol('unread');

/** A cell of a `LoroNotebook`. Valid until it is deleted or moved. */
export abstract class LoroBaseCell {
  /** The cell of the Loro notebook model this one edits. */
  readonly handle: NotebookCell;
  readonly treeId: TreeID;
  protected readonly _notebook: LoroNotebook;
  protected readonly _node: LoroTreeNode;
  private readonly _id: string;
  private _sourceCache: string | null = null;
  private _metadataCache: Record<string, any>;
  private _isDisposed = false;
  private _changed = new Signal<this, CellChange>(this);
  private _metadataChanged = new Signal<this, IMapChange>(this);
  private _disposed = new Signal<this, void>(this);

  /** @internal */
  constructor(notebook: LoroNotebook, node: LoroTreeNode) {
    this._notebook = notebook;
    this._node = node;
    this.treeId = node.id;
    this.handle = new NotebookCell(notebook.model, node);
    this._id = this.handle.id;
    this._metadataCache = this.handle.metadata;
  }

  abstract get cell_type(): string;

  /** The source as a LoroText: what the CodeMirror binding edits. */
  get sourceText(): LoroText {
    return this.handle.sourceText;
  }

  get awareness(): IAwareness {
    return this._notebook.awareness;
  }

  get changed(): ISignal<this, CellChange> {
    return this._changed;
  }

  get metadataChanged(): ISignal<this, IMapChange> {
    return this._metadataChanged;
  }

  get disposed(): ISignal<this, void> {
    return this._disposed;
  }

  get isDisposed(): boolean {
    return this._isDisposed;
  }

  get id(): string {
    return this._id;
  }

  getId(): string {
    return this._id;
  }

  /** Always false: the cell belongs to its notebook. */
  get isStandalone(): boolean {
    return false;
  }

  get notebook(): LoroNotebook {
    return this._notebook;
  }

  get dirty(): boolean {
    return this._notebook.dirty;
  }

  set dirty(value: boolean) {
    this._notebook.dirty = value;
  }

  get undoManager(): LoroUndoManager {
    return this._notebook.undoManager;
  }

  /* Source */

  get source(): string {
    return this.getSource();
  }

  set source(value: string) {
    this.setSource(value);
  }

  getSource(): string {
    if (this._sourceCache === null || this._notebook.inTransaction) {
      this._sourceCache = this.handle.source;
    }
    return this._sourceCache;
  }

  /** Set the whole source: only its difference with the current one is written. */
  setSource(value: string): void {
    this.transact(() => {
      this.sourceText.update(value);
    });
  }

  /** Replace the characters from `start` to `end` by `value`: one splice. */
  updateSource(start: number, end: number, value = ''): void {
    this.transact(() => {
      this.sourceText.splice(start, end - start, value);
    });
  }

  /* Metadata */

  get metadata(): Partial<nbformat.IBaseCellMetadata> {
    return this.getMetadata();
  }

  set metadata(value: Partial<nbformat.IBaseCellMetadata>) {
    this.setMetadata(value);
  }

  getMetadata(): Partial<nbformat.IBaseCellMetadata>;
  getMetadata(key: string): PartialJSONValue | undefined;
  getMetadata(key?: string): any {
    const metadata = this._notebook.inTransaction ? this.handle.metadata : this._metadataCache;
    if (typeof key === 'string') {
      const value = metadata[key];
      return value === undefined ? undefined : JSONExt.deepCopy(value);
    }
    return JSONExt.deepCopy(metadata as JSONObject);
  }

  setMetadata(metadata: Partial<nbformat.IBaseCellMetadata>): void;
  setMetadata(metadata: string, value: PartialJSONValue): void;
  setMetadata(metadata: string | Partial<nbformat.IBaseCellMetadata>, value?: PartialJSONValue): void {
    if (typeof metadata === 'string') {
      if (value === undefined) {
        throw new TypeError(`Metadata value for ${metadata} cannot be 'undefined'; use deleteMetadata.`);
      }
      const key = metadata;
      if (sameValue(this.getMetadata(key) ?? null, value)) {
        return;
      }
      this.transact(() => {
        this.handle.setMetadata(key, value as never);
        // `collapsed` and `jupyter.outputs_hidden` say the same thing: kept equal, as nbformat asks.
        if (key === 'collapsed') {
          const jupyter = (this.getMetadata('jupyter') ?? {}) as Record<string, any>;
          if (jupyter.outputs_hidden !== value) {
            this.setMetadata('jupyter', { ...jupyter, outputs_hidden: value });
          }
        } else if (key === 'jupyter') {
          const hidden = (value as Record<string, any>)['outputs_hidden'];
          if (hidden !== undefined) {
            if (this.getMetadata('collapsed') !== hidden) {
              this.setMetadata('collapsed', hidden);
            }
          } else {
            this.deleteMetadata('collapsed');
          }
        }
      }, false);
      return;
    }
    const clone = JSONExt.deepCopy(metadata as JSONObject) as Record<string, any>;
    if (clone.collapsed != null) {
      clone.jupyter = clone.jupyter || {};
      clone.jupyter.outputs_hidden = clone.collapsed;
    } else if (clone.jupyter?.outputs_hidden != null) {
      clone.collapsed = clone.jupyter.outputs_hidden;
    }
    const current = this.getMetadata() as Record<string, any>;
    const changed = Object.keys(clone).filter((key) => !sameValue(current[key], clone[key]));
    if (changed.length === 0) {
      return;
    }
    this.transact(() => {
      for (const key of changed) {
        this.handle.setMetadata(key, clone[key]);
      }
    }, false);
  }

  deleteMetadata(key: string): void {
    if (this.getMetadata(key) === undefined) {
      return;
    }
    this.transact(() => {
      this.handle.deleteMetadata(key);
      const jupyter = this.getMetadata('jupyter') as Record<string, any> | undefined;
      if (key === 'collapsed' && jupyter) {
        const { outputs_hidden: _hidden, ...others } = jupyter;
        if (Object.keys(others).length === 0) {
          this.handle.deleteMetadata('jupyter');
        } else {
          this.handle.setMetadata('jupyter', others);
        }
      } else if (key === 'jupyter' && this.getMetadata('collapsed') !== undefined) {
        this.handle.deleteMetadata('collapsed');
      }
    }, false);
  }

  /* History */

  transact(change: () => void, undoable = true, origin: unknown = null): void {
    this._notebook.transact(change, undoable, origin);
  }

  undo(): boolean {
    return this._notebook.undo();
  }

  redo(): boolean {
    return this._notebook.redo();
  }

  canUndo(): boolean {
    return this._notebook.canUndo();
  }

  canRedo(): boolean {
    return this._notebook.canRedo();
  }

  clearUndoHistory(): void {
    this._notebook.clearUndoHistory();
  }

  toJSON(): nbformat.IBaseCell {
    return {
      id: this._id,
      cell_type: this.cell_type,
      source: this.getSource(),
      metadata: this.getMetadata(),
    };
  }

  dispose(): void {
    if (this._isDisposed) {
      return;
    }
    this._isDisposed = true;
    this._disposed.emit();
    Signal.clearData(this);
  }

  /* What the notebook tells its cells */

  /** @internal A source delta was committed or imported. */
  _sourceChanged(): void {
    this._sourceCache = null;
  }

  /** @internal Metadata keys changed: returns the change JupyterLab is told, and tells `metadataChanged`. */
  _metadataUpdated(updated: Record<string, unknown>): MapChanges {
    const changes: MapChanges = new Map();
    for (const key of Object.keys(updated)) {
      const oldValue = this._metadataCache[key];
      const newValue = plain(updated[key]);
      if (newValue === undefined) {
        if (oldValue === undefined) {
          continue;
        }
        delete this._metadataCache[key];
        changes.set(key, { action: 'delete', oldValue });
        this._metadataChanged.emit({ key, oldValue, type: 'remove' });
      } else if (oldValue === undefined) {
        this._metadataCache[key] = newValue;
        changes.set(key, { action: 'add', oldValue: undefined });
        this._metadataChanged.emit({ key, newValue, type: 'add' });
      } else {
        this._metadataCache[key] = newValue;
        changes.set(key, { action: 'update', oldValue });
        if (!sameValue(oldValue, newValue)) {
          this._metadataChanged.emit({ key, type: 'change', oldValue, newValue });
        }
      }
    }
    return changes;
  }

  /** @internal Fields of the cell changed: fills `change` with what JupyterLab is told. */
  _fieldsUpdated(_updated: Record<string, unknown>, _change: CellChange): void {
    // Nothing for a cell without fields of its own.
  }

  /** @internal */
  _emit(change: CellChange): void {
    if (!this._isDisposed) {
      this._changed.emit(change);
    }
  }
}

export class LoroCodeCell extends LoroBaseCell implements ISharedCodeCell {
  private _executionCount: number | null | typeof UNREAD = UNREAD;
  private _executionState: IExecutionState | typeof UNREAD = UNREAD;

  get cell_type(): 'code' {
    return 'code';
  }

  get execution_count(): nbformat.ExecutionCount {
    if (this._executionCount === UNREAD || this._notebook.inTransaction) {
      this._executionCount = this.handle.executionCount;
    }
    return this._executionCount as number | null;
  }

  set execution_count(count: nbformat.ExecutionCount) {
    if (this.execution_count !== count) {
      this.transact(() => {
        this.handle.executionCount = count;
      }, false);
    }
  }

  get executionState(): IExecutionState {
    if (this._executionState === UNREAD || this._notebook.inTransaction) {
      this._executionState = this.handle.executionState;
    }
    return this._executionState as IExecutionState;
  }

  set executionState(state: IExecutionState) {
    if (this.executionState !== state) {
      this.transact(() => {
        this.handle.executionState = state;
      }, false);
    }
  }

  get outputs(): Array<nbformat.IOutput> {
    return this.getOutputs();
  }

  set outputs(outputs: Array<nbformat.IOutput>) {
    this.setOutputs(outputs);
  }

  getOutputs(): Array<nbformat.IOutput> {
    return this.handle.outputs as Array<nbformat.IOutput>;
  }

  setOutputs(outputs: Array<nbformat.IOutput>): void {
    this.transact(() => {
      this.handle.setOutputs(outputs as never);
    }, false);
  }

  /** Replace the outputs from `start` to `end` by `outputs`. */
  updateOutputs(start: number, end: number, outputs: Array<nbformat.IOutput> = [], origin: unknown = null): void {
    this.transact(
      () => {
        const list = this.outputList;
        const count = Math.max(0, Math.min(end, list.length) - start);
        if (count > 0) {
          list.delete(start, count);
        }
        outputs.forEach((output, index) => writeOutput(list, start + index, output));
      },
      false,
      origin,
    );
  }

  clearOutputs(origin: unknown = null): void {
    if (this.handle.outputCount === 0) {
      return;
    }
    this.transact(
      () => {
        this.handle.clearOutputs();
      },
      false,
      origin,
    );
  }

  /** Drop the text of the stream output `index` from `start` on. */
  removeStreamOutput(index: number, start: number, origin: unknown = null): void {
    this.transact(
      () => {
        const text = this.streamText(index);
        if (start < text.length) {
          text.delete(start, text.length - start);
        }
      },
      false,
      origin,
    );
  }

  /** Append `text` to the stream output `index`: only `text` is written. */
  appendStreamOutput(index: number, text: string, origin: unknown = null): void {
    this.transact(
      () => {
        const target = this.streamText(index);
        target.insert(target.length, text);
      },
      false,
      origin,
    );
  }

  toJSON(): nbformat.ICodeCell {
    return {
      ...(super.toJSON() as nbformat.ICodeCell),
      cell_type: 'code',
      outputs: this.getOutputs(),
      execution_count: this.execution_count,
    };
  }

  /** @internal */
  _fieldsUpdated(updated: Record<string, unknown>, change: CellChange): void {
    if ('execution_count' in updated) {
      const oldValue = this._executionCount === UNREAD ? undefined : this._executionCount;
      const value = updated['execution_count'];
      const newValue = typeof value === 'number' ? value : null;
      this._executionCount = newValue;
      change.executionCountChange = {
        oldValue: (oldValue ?? undefined) as number | undefined,
        newValue: (newValue ?? undefined) as number | undefined,
      };
    }
    if ('execution_state' in updated) {
      const oldValue = this._executionState === UNREAD ? undefined : this._executionState;
      const newValue: IExecutionState = updated['execution_state'] === 'running' ? 'running' : 'idle';
      this._executionState = newValue;
      change.executionStateChange = { oldValue: oldValue as IExecutionState | undefined, newValue };
    }
  }

  private get outputList(): LoroList {
    return this._node.data.get('outputs') as LoroList;
  }

  private streamText(index: number): LoroText {
    const output = this.outputList.get(index) as LoroMap | undefined;
    const text = output?.get('text');
    if (!(text instanceof LoroText)) {
      throw new Error(`nbmodel: the output ${index} of the cell "${this.id}" is not a stream`);
    }
    return text;
  }
}

abstract class LoroAttachmentsCell extends LoroBaseCell {
  private _attachments: nbformat.IAttachments | undefined | typeof UNREAD = UNREAD;

  get attachments(): nbformat.IAttachments | undefined {
    return this.getAttachments();
  }

  set attachments(attachments: nbformat.IAttachments | undefined) {
    this.setAttachments(attachments);
  }

  getAttachments(): nbformat.IAttachments | undefined {
    if (this._attachments === UNREAD || this._notebook.inTransaction) {
      this._attachments = this._node.data.get('attachments') as nbformat.IAttachments | undefined;
    }
    return this._attachments as nbformat.IAttachments | undefined;
  }

  setAttachments(attachments: nbformat.IAttachments | undefined): void {
    this.transact(() => {
      if (attachments == null) {
        this._node.data.delete('attachments');
      } else {
        this._node.data.set('attachments', attachments as never);
      }
    }, false);
  }

  /** @internal */
  _fieldsUpdated(updated: Record<string, unknown>, change: CellChange): void {
    if ('attachments' in updated) {
      const oldValue = this._attachments === UNREAD ? undefined : this._attachments;
      const newValue = plain(updated['attachments']) as nbformat.IAttachments | undefined;
      this._attachments = newValue;
      change.attachmentsChange = { oldValue: oldValue as nbformat.IAttachments | undefined, newValue };
    }
  }

  protected attachmentsJSON(): { attachments?: nbformat.IAttachments } {
    const attachments = this.getAttachments();
    return attachments === undefined ? {} : { attachments };
  }
}

export class LoroMarkdownCell extends LoroAttachmentsCell implements ISharedMarkdownCell {
  get cell_type(): 'markdown' {
    return 'markdown';
  }

  toJSON(): nbformat.IMarkdownCell {
    return {
      id: this.id,
      cell_type: 'markdown',
      source: this.getSource(),
      metadata: this.getMetadata(),
      ...this.attachmentsJSON(),
    };
  }
}

export class LoroRawCell extends LoroAttachmentsCell implements ISharedRawCell {
  get cell_type(): 'raw' {
    return 'raw';
  }

  toJSON(): nbformat.IRawCell {
    return {
      id: this.id,
      cell_type: 'raw',
      source: this.getSource(),
      metadata: this.getMetadata(),
      ...this.attachmentsJSON(),
    };
  }
}

export type LoroCell = LoroCodeCell | LoroMarkdownCell | LoroRawCell;

/** True for a cell of a `LoroNotebook`: an editor binds it with `loroBinding`, any other with the Yjs binding. */
export function isLoroCell(value: unknown): value is LoroCell {
  return value instanceof LoroBaseCell;
}

export class LoroNotebook implements ISharedNotebook {
  readonly version = '1.0.0';
  readonly doc: LoroDoc;
  /** Undo is one history for the notebook: a cell's `undo()` is the notebook's. */
  readonly disableDocumentWideUndoRedo = false;
  readonly undoManager: LoroUndoManager;
  /** The cells in order. Changed in place when cells are inserted, deleted or moved. */
  readonly cells: LoroCell[] = [];
  /** Presence as a Yjs awareness, for the code that asks for one. */
  readonly loroAwareness: LoroAwareness;
  /** Who is in which cell: what the editors' remote carets subscribe to. */
  readonly cellPresence: CellPresence;

  private readonly _tree: LoroTree;
  private readonly _stateMap: LoroMap;
  private _model: NotebookModel | null = null;
  private _unsubscribes: Array<() => void> = [];
  private _byTree = new Map<TreeID, LoroCell>();
  private _rootId: TreeID | null = null;
  private _metadataCache: Record<string, any> = {};
  private _stateCache: Record<string, any> = {};
  private _nbformat: number | undefined;
  private _nbformatMinor: number | undefined;
  private _dirty = false;
  private _depth = 0;
  /** Cells wrapped by `insertCells` before their change was told. */
  private _pending = new Set<TreeID>();
  /** Where the cells wrapped while a batch is applied are noted. */
  private _wrapped: Set<TreeID> | null = null;
  private _suspended = false;
  private _isDisposed = false;
  private _changed = new Signal<this, NotebookChange>(this);
  private _metadataChanged = new Signal<this, IMapChange>(this);
  private _disposed = new Signal<this, void>(this);

  constructor(options: LoroNotebookOptions = {}) {
    this.doc = options.doc ?? new LoroDoc();
    this._tree = this.doc.getTree(NOTEBOOK_TREE);
    this._stateMap = this.doc.getMap(NOTEBOOK_STATE);
    this.undoManager = new LoroUndoManager(this.doc, {
      mergeIntervalMs: options.undoMergeIntervalMs ?? DEFAULT_MERGE_INTERVAL_MS,
      maxUndoSteps: options.maxUndoSteps ?? DEFAULT_MAX_UNDO_STEPS,
    });
    this.loroAwareness = new LoroAwareness(this.doc.peerIdStr);
    this.cellPresence = new CellPresence();
    this.attach();
  }

  /** The notebook model of `@datalayer/nbmodel` over the same document. */
  get model(): NotebookModel {
    if (!this._model) {
      throw new Error('nbmodel: the notebook is suspended; resume it before it is read or written');
    }
    return this._model;
  }

  get awareness(): IAwareness {
    return this.loroAwareness as unknown as IAwareness;
  }

  get changed(): ISignal<this, NotebookChange> {
    return this._changed;
  }

  get metadataChanged(): ISignal<this, IMapChange> {
    return this._metadataChanged;
  }

  get disposed(): ISignal<this, void> {
    return this._disposed;
  }

  get isDisposed(): boolean {
    return this._isDisposed;
  }

  /** @internal True while a `transact` is open: reads then go to the document, not to what was last told. */
  get inTransaction(): boolean {
    return this._depth > 0;
  }

  /* Presence */

  /** Who is in the room, or null before a provider joined one. */
  get presence(): NotebookPresence | null {
    return this.cellPresence.presence;
  }

  /** Give the notebook the presence of its room; null when the room is left. */
  setPresence(presence: NotebookPresence | null): void {
    this.cellPresence.setPresence(presence);
    this.loroAwareness.setPresence(presence);
  }

  /* Loading */

  /**
   * Stop following the document: for the first load of a room, which is
   * then imported without being told change by change. Nothing may be read
   * or written until `resume()`.
   */
  suspend(): void {
    if (this._suspended || this._isDisposed) {
      return;
    }
    this._suspended = true;
    if (this.cells.length > 0) {
      // The cells hold the model that is let go: they are told deleted and come back at `resume()`.
      const removed = this.cells.splice(0, this.cells.length);
      removed.forEach((cell) => this.unwrap(cell));
      this._changed.emit({ cellsChange: [{ delete: removed.length }] });
    }
    this._byTree.clear();
    this._pending.clear();
    this.detach();
  }

  /** Follow the document again and tell what it holds now as one change. */
  resume(): void {
    if (!this._suspended || this._isDisposed) {
      return;
    }
    this._suspended = false;
    this.attach();
  }

  private attach(): void {
    this._model = new NotebookModel(this.doc, { origin: ORIGIN_EDIT });
    this._unsubscribes = [
      this._tree.subscribe((batch) => this.onTreeEvents(batch)),
      this._stateMap.subscribe((batch) => this.onStateEvents(batch)),
    ];
    this.undoManager.attach();
    this.readState();
    this.readRoot(true);
    this.reconcileCells();
  }

  private detach(): void {
    this._unsubscribes.forEach((unsubscribe) => unsubscribe());
    this._unsubscribes = [];
    this.undoManager.detach();
    this._model?.dispose();
    this._model = null;
  }

  /* The document */

  get state(): JSONObject {
    return { ...JSONExt.deepCopy(this._stateCache as JSONObject), dirty: this._dirty };
  }

  getState(key: string): JSONValue | undefined {
    if (key === 'dirty') {
      return this._dirty;
    }
    const value = this._depth > 0 ? plain(this._stateMap.get(key)) : this._stateCache[key];
    return value === undefined ? undefined : JSONExt.deepCopy(value);
  }

  setState(key: string, value: JSONValue): void {
    if (key === 'dirty') {
      this.dirty = value === true;
      return;
    }
    if (sameValue(this.getState(key), value)) {
      return;
    }
    this.transact(() => {
      this._stateMap.set(key, value as never);
    }, false);
  }

  /**
   * Whether the host marked the notebook as changed. It is the host's own
   * flag and is not shared: the room is saved by its server, so an edit
   * does not make the notebook dirty.
   */
  get dirty(): boolean {
    return this._dirty;
  }

  set dirty(value: boolean) {
    if (value === this._dirty) {
      return;
    }
    const oldValue = this._dirty;
    this._dirty = value;
    this._changed.emit({ stateChange: [{ name: 'dirty', oldValue, newValue: value }] });
  }

  get nbformat(): number {
    return this._nbformat ?? 4;
  }

  get nbformat_minor(): number {
    return this._nbformatMinor ?? 5;
  }


  getSource(): JSONValue {
    return this.toJSON() as unknown as JSONValue;
  }

  setSource(value: JSONValue): void {
    this.fromJSON(value as unknown as nbformat.INotebookContent);
    this.dirty = false;
  }

  /** Replace the notebook by `value`, in one change. */
  fromJSON(value: nbformat.INotebookContent): void {
    const useId = value.nbformat === 4 && value.nbformat_minor >= 5;
    const metadata = { ...(value.metadata ?? {}) } as Record<string, any>;
    delete metadata['orig_nbformat'];
    this.transact(() => {
      this.model.fromJSON({
        nbformat: value.nbformat,
        nbformat_minor: value.nbformat_minor,
        metadata,
        cells: (value.cells ?? []).map((cell) => toNewCell(cell, useId)) as never,
      });
    });
  }

  toJSON(): nbformat.INotebookContent {
    const pruneId = this.nbformat === 4 && this.nbformat_minor <= 4;
    return {
      metadata: this.getMetadata(),
      nbformat_minor: this.nbformat_minor,
      nbformat: this.nbformat,
      cells: this.cells.map((cell) => {
        const json = cell.toJSON();
        if (pruneId) {
          delete json.id;
        }
        return json as nbformat.ICell;
      }),
    };
  }

  /* Metadata */

  get metadata(): nbformat.INotebookMetadata {
    return this.getMetadata();
  }

  set metadata(value: nbformat.INotebookMetadata) {
    this.setMetadata(value);
  }

  getMetadata(): nbformat.INotebookMetadata;
  getMetadata(key: string): PartialJSONValue | undefined;
  getMetadata(key?: string): any {
    const metadata = this._depth > 0 ? this.model.metadata : this._metadataCache;
    if (typeof key === 'string') {
      const value = metadata[key];
      return value === undefined ? undefined : JSONExt.deepCopy(value);
    }
    return JSONExt.deepCopy(metadata as JSONObject);
  }

  setMetadata(metadata: nbformat.INotebookMetadata): void;
  setMetadata(metadata: string, value: PartialJSONValue): void;
  setMetadata(metadata: string | nbformat.INotebookMetadata, value?: PartialJSONValue): void {
    if (typeof metadata === 'string') {
      if (value === undefined) {
        throw new TypeError(`Metadata value for ${metadata} cannot be 'undefined'; use deleteMetadata.`);
      }
      this.updateMetadata({ [metadata]: value });
      return;
    }
    const current = this.getMetadata() as Record<string, any>;
    const next = metadata as Record<string, any>;
    const removed = Object.keys(current).filter((key) => next[key] === undefined);
    const changed = Object.keys(next).filter((key) => !sameValue(current[key], next[key]));
    if (removed.length === 0 && changed.length === 0) {
      return;
    }
    this.transact(() => {
      removed.forEach((key) => this.model.deleteMetadata(key));
      changed.forEach((key) => this.model.setMetadata(key, JSONExt.deepCopy(next[key])));
    });
  }

  /** Set the given keys and leave the others. Only the keys that differ are written. */
  updateMetadata(value: Partial<nbformat.INotebookMetadata>): void {
    const current = this.getMetadata() as Record<string, any>;
    const next = value as Record<string, any>;
    const changed = Object.keys(next).filter(
      (key) => next[key] !== undefined && !sameValue(current[key], next[key]),
    );
    if (changed.length === 0) {
      return;
    }
    this.transact(() => {
      changed.forEach((key) => this.model.setMetadata(key, JSONExt.deepCopy(next[key])));
    });
  }

  deleteMetadata(key: string): void {
    if (this.getMetadata(key) === undefined) {
      return;
    }
    this.transact(() => {
      this.model.deleteMetadata(key);
    });
  }

  /* Cells */

  getCell(index: number): LoroCell {
    return this.cells[index];
  }

  addCell(cell: SharedCell.Cell): LoroCell {
    return this.insertCell(this.cells.length, cell);
  }

  insertCell(index: number, cell: SharedCell.Cell): LoroCell {
    return this.insertCells(index, [cell])[0];
  }

  insertCells(index: number, cells: Array<SharedCell.Cell>): LoroCell[] {
    const inserted: LoroCell[] = [];
    this.transact(() => {
      cells.forEach((cell, offset) => {
        const handle = this.model.insertCell(toNewCell(cell, true), index + offset);
        const node = this._tree.getNodeByID(handle.treeId);
        if (!node) {
          throw new Error(`nbmodel: the cell "${handle.id}" has no node in the notebook's tree`);
        }
        // Wrapped now, so the cell can be used before the change is committed and told.
        this._pending.add(node.id);
        inserted.push(this.wrap(node));
      });
    });
    return inserted;
  }

  /** Move a cell: its place is written, not its content, so what is written to it meanwhile is kept. */
  moveCell(fromIndex: number, toIndex: number): void {
    this.moveCells(fromIndex, toIndex, 1);
  }

  /** Move `n` cells from `fromIndex` so they end where `@jupyter/ydoc` puts them. */
  moveCells(fromIndex: number, toIndex: number, n = 1): void {
    const moving = this.cells.slice(fromIndex, fromIndex + n);
    if (moving.length === 0 || fromIndex === toIndex) {
      return;
    }
    this.requireRoot();
    // Through the model, which never has Loro re-index another cell to make room.
    this.transact(() => {
      if (fromIndex > toIndex) {
        moving.forEach((cell, offset) => this.model.moveNode(cell.treeId, toIndex + offset));
      } else {
        const start = toIndex - moving.length + 1;
        for (let offset = moving.length - 1; offset >= 0; offset--) {
          this.model.moveNode(moving[offset].treeId, start + offset);
        }
      }
    });
  }

  deleteCell(index: number): void {
    this.deleteCellRange(index, index + 1);
  }

  deleteCellRange(from: number, to: number): void {
    const deleted = this.cells.slice(from, to);
    if (deleted.length === 0) {
      return;
    }
    this.transact(() => {
      deleted.forEach((cell) => this._tree.delete(cell.treeId));
    });
  }

  /* History */

  /**
   * Group changes into one commit: one update sent, one change told.
   * `undoable` false keeps it out of the undo history; the origin
   * `silent-change` is not told on the cells' `changed` signal.
   */
  transact(change: () => void, undoable = true, origin: unknown = null): void {
    const outer = this._depth === 0;
    const commitOrigin = undoable ? ORIGIN_EDIT : origin === SILENT_CHANGE ? ORIGIN_SILENT : ORIGIN_NO_UNDO;
    this._depth++;
    // Inside the model's own transaction, so that its methods do not commit one by one.
    this.model.transact(() => {
      try {
        change();
      } finally {
        this._depth--;
        if (outer) {
          // The outermost transaction decides the origin. Listeners are told
          // here, with the transaction closed: what they write is their own change.
          this.doc.commit({ origin: commitOrigin });
        }
      }
    });
  }

  undo(): boolean {
    return this.undoManager.undo();
  }

  redo(): boolean {
    return this.undoManager.redo();
  }

  canUndo(): boolean {
    return this.undoManager.canUndo();
  }

  canRedo(): boolean {
    return this.undoManager.canRedo();
  }

  clearUndoHistory(): void {
    this.undoManager.clear();
  }

  dispose(): void {
    if (this._isDisposed) {
      return;
    }
    this._isDisposed = true;
    this.detach();
    this.setPresence(null);
    for (const cell of this.cells) {
      cell.dispose();
    }
    this.cells.length = 0;
    this._byTree.clear();
    this._disposed.emit();
    Signal.clearData(this);
  }

  /* Reading the document */

  private requireRoot(): TreeID {
    if (!this._rootId) {
      throw new Error('nbmodel: the notebook has no root yet');
    }
    return this._rootId;
  }

  /** The root node: the one every peer picks should two exist. */
  private findRoot(): LoroTreeNode | null {
    const roots = this._tree.roots();
    if (roots.length === 0) {
      return null;
    }
    return roots.reduce((first, node) => (compareTreeIds(node.id, first.id) < 0 ? node : first));
  }

  private readState(): void {
    const next = this._stateMap.toJSON() as Record<string, any>;
    const previous = this._stateCache;
    this._stateCache = next;
    const stateChange = Object.keys({ ...previous, ...next })
      .filter((name) => !sameValue(previous[name], next[name]))
      .map((name) => ({ name, oldValue: previous[name], newValue: next[name] }));
    if (stateChange.length > 0) {
      this._changed.emit({ stateChange });
    }
  }

  /** Read the root's fields again and tell what differs from what was last told. */
  private readRoot(tell: boolean): void {
    const root = this.findRoot();
    this._rootId = root ? root.id : null;
    const data = root?.data;
    const nbformatValue = data?.get('nbformat');
    const minorValue = data?.get('nbformat_minor');
    const metadataMap = data?.get('metadata') as LoroMap | undefined;
    const metadata = metadataMap ? (metadataMap.toJSON() as Record<string, any>) : {};
    const previous = this._metadataCache;
    this._metadataCache = {};
    this.metadataUpdated(
      Object.fromEntries(
        Object.keys({ ...previous, ...metadata }).map((key) => [key, metadata[key]]),
      ),
      previous,
      tell,
    );
    this.nbformatUpdated('nbformat', typeof nbformatValue === 'number' ? nbformatValue : undefined, tell);
    this.nbformatUpdated('nbformat_minor', typeof minorValue === 'number' ? minorValue : undefined, tell);
  }

  private nbformatUpdated(key: 'nbformat' | 'nbformat_minor', newValue: number | undefined, tell: boolean): void {
    const oldValue = key === 'nbformat' ? this._nbformat : this._nbformatMinor;
    if (oldValue === newValue) {
      return;
    }
    if (key === 'nbformat') {
      this._nbformat = newValue;
    } else {
      this._nbformatMinor = newValue;
    }
    if (tell) {
      this._changed.emit({ nbformatChanged: { key, oldValue, newValue } });
    }
  }

  private metadataUpdated(updated: Record<string, unknown>, previous: Record<string, any>, tell: boolean): void {
    const changes: MapChanges = new Map();
    const told: IMapChange[] = [];
    for (const key of Object.keys(updated)) {
      const oldValue = previous[key];
      const newValue = plain(updated[key]);
      if (newValue === undefined) {
        if (oldValue === undefined) {
          continue;
        }
        delete this._metadataCache[key];
        changes.set(key, { action: 'delete', oldValue });
        told.push({ key, oldValue, type: 'remove' });
      } else {
        this._metadataCache[key] = newValue;
        if (oldValue === undefined) {
          changes.set(key, { action: 'add', oldValue: undefined });
          told.push({ key, newValue, type: 'add' });
        } else if (!sameValue(oldValue, newValue)) {
          changes.set(key, { action: 'update', oldValue });
          told.push({ key, type: 'change', oldValue, newValue });
        }
      }
    }
    if (tell && changes.size > 0) {
      told.forEach((change) => this._metadataChanged.emit(change));
      this._changed.emit({ metadataChange: changes });
    }
  }

  private wrap(node: LoroTreeNode): LoroCell {
    const existing = this._byTree.get(node.id);
    if (existing) {
      return existing;
    }
    const cellType = node.data.get('cell_type');
    let cell: LoroCell;
    switch (cellType) {
      case 'code':
        cell = new LoroCodeCell(this, node);
        break;
      case 'markdown':
        cell = new LoroMarkdownCell(this, node);
        break;
      case 'raw':
        cell = new LoroRawCell(this, node);
        break;
      default:
        throw new Error(`nbmodel: unknown cell type "${String(cellType)}"`);
    }
    this._byTree.set(node.id, cell);
    this._wrapped?.add(node.id);
    return cell;
  }

  private unwrap(cell: LoroCell): void {
    if (this._byTree.get(cell.treeId) === cell) {
      this._byTree.delete(cell.treeId);
    }
    cell.dispose();
  }

  /**
   * Make `cells` what the document holds, telling one change: what is
   * common at both ends is kept, what is between is replaced.
   */
  private reconcileCells(rewrapped?: Set<TreeID>): void {
    const root = this._rootId ? this._tree.getNodeByID(this._rootId) : undefined;
    const nodes = root ? (root.children() ?? []) : [];
    const old = this.cells;
    let start = 0;
    const limit = Math.min(old.length, nodes.length);
    while (start < limit && old[start].treeId === nodes[start].id && !rewrapped?.has(nodes[start].id)) {
      start++;
    }
    let endOld = old.length;
    let endNew = nodes.length;
    while (
      endOld > start &&
      endNew > start &&
      old[endOld - 1].treeId === nodes[endNew - 1].id &&
      !rewrapped?.has(nodes[endNew - 1].id)
    ) {
      endOld--;
      endNew--;
    }
    if (endOld === start && endNew === start) {
      return;
    }
    const removed = old.slice(start, endOld);
    // A cell that stays in the notebook at another place is wrapped again:
    // JupyterLab makes a new cell model for every cell it is told inserted.
    removed.forEach((cell) => this.unwrap(cell));
    const inserted = nodes.slice(start, endNew).map((node) => this.wrap(node));
    old.splice(start, endOld - start, ...inserted);
    const cellsChange: Delta<ISharedCell[]> = [];
    if (start > 0) {
      cellsChange.push({ retain: start });
    }
    if (removed.length > 0) {
      cellsChange.push({ delete: removed.length });
    }
    if (inserted.length > 0) {
      cellsChange.push({ insert: inserted });
    }
    this._changed.emit({ cellsChange });
  }

  /* Changes */

  private onStateEvents(batch: LoroEventBatch): void {
    const stateChange: Array<{ name: string; oldValue: unknown; newValue: unknown }> = [];
    for (const event of batch.events) {
      if (event.diff.type !== 'map' || event.path.length !== 1) {
        continue;
      }
      for (const name of Object.keys(event.diff.updated)) {
        const oldValue = this._stateCache[name];
        const newValue = plain(event.diff.updated[name]);
        if (newValue === undefined) {
          delete this._stateCache[name];
        } else {
          this._stateCache[name] = newValue;
        }
        if (!sameValue(oldValue, newValue)) {
          stateChange.push({ name, oldValue, newValue });
        }
      }
    }
    if (stateChange.length > 0) {
      this._changed.emit({ stateChange });
    }
  }

  private onTreeEvents(batch: LoroEventBatch): void {
    // What the cell models wrote themselves is kept up to date here and not told back to them.
    const silent = batch.by === 'local' && batch.origin === ORIGIN_SILENT;
    // Cells wrapped in this batch read what they hold: their content is not also told as changes.
    const fresh = new Set<TreeID>();
    this.applyStructure(batch, fresh);

    const rootId = this._rootId;
    const changes = new Map<LoroCell, CellChange>();
    const retyped: LoroCell[] = [];
    const changeOf = (cell: LoroCell): CellChange => {
      let change = changes.get(cell);
      if (!change) {
        change = {};
        changes.set(cell, change);
      }
      return change;
    };
    let insertedOutputs: Map<LoroCell, Set<number>> | null = null;

    for (const event of batch.events) {
      const path = event.path;
      const treeId = path[1] as TreeID | undefined;
      if (treeId === undefined) {
        continue;
      }
      const diff = event.diff;
      if (treeId === rootId) {
        if (fresh.has(treeId)) {
          continue;
        }
        if (path.length === 2 && diff.type === 'map') {
          if ('nbformat' in diff.updated) {
            const value = diff.updated['nbformat'];
            this.nbformatUpdated('nbformat', typeof value === 'number' ? value : undefined, true);
          }
          if ('nbformat_minor' in diff.updated) {
            const value = diff.updated['nbformat_minor'];
            this.nbformatUpdated('nbformat_minor', typeof value === 'number' ? value : undefined, true);
          }
          if ('metadata' in diff.updated) {
            this.readRoot(true);
          }
        } else if (path.length === 3 && path[2] === 'metadata' && diff.type === 'map') {
          this.metadataUpdated(diff.updated, this._metadataCache, true);
        }
        continue;
      }
      if (fresh.has(treeId)) {
        continue;
      }
      const cell = this._byTree.get(treeId);
      if (!cell) {
        continue;
      }
      const field = path[2];
      if (field === undefined) {
        if (diff.type !== 'map') {
          continue;
        }
        if ('cell_type' in diff.updated && diff.updated['cell_type'] !== cell.cell_type) {
          retyped.push(cell);
          continue;
        }
        cell._fieldsUpdated(diff.updated, changeOf(cell));
      } else if (field === 'source') {
        if (diff.type === 'text' && path.length === 3) {
          cell._sourceChanged();
          changeOf(cell).sourceChange = diff.diff as Delta<string>;
        }
      } else if (field === 'metadata') {
        if (diff.type === 'map' && path.length === 3) {
          const metadataChange = cell._metadataUpdated(diff.updated);
          if (metadataChange.size > 0) {
            changeOf(cell).metadataChange = metadataChange;
          }
        }
      } else if (field === 'outputs') {
        if (path.length === 3 && diff.type === 'list') {
          const inserted = new Set<number>();
          let position = 0;
          const outputsChange = diff.diff.map((item) => {
            if (item.insert) {
              for (let offset = 0; offset < item.insert.length; offset++) {
                inserted.add(position + offset);
              }
              position += item.insert.length;
              return { insert: item.insert.map((output) => plain(output)) };
            }
            position += item.retain ?? 0;
            return item;
          });
          (insertedOutputs ??= new Map()).set(cell, inserted);
          changeOf(cell).outputsChange = outputsChange as never;
        } else if (path.length === 5 && path[4] === 'text' && diff.type === 'text') {
          // An output inserted in this batch already carries its text.
          if (!insertedOutputs?.get(cell)?.has(path[3] as number)) {
            changeOf(cell).streamOutputChange = diff.diff as never;
          }
        }
      }
    }

    for (const cell of retyped) {
      this.rewrap(cell);
    }
    if (silent) {
      return;
    }
    for (const [cell, change] of changes) {
      if (Object.keys(change).length > 0) {
        cell._emit(change);
      }
    }
  }

  /** Apply the insertions, deletions and moves of a batch to `cells`, cell by cell when they are few. */
  private applyStructure(batch: LoroEventBatch, fresh: Set<TreeID>): void {
    const items: Array<{ action: string; target: TreeID; parent?: TreeID; index?: number }> = [];
    for (const event of batch.events) {
      if (event.diff.type === 'tree' && event.path.length === 1) {
        items.push(...(event.diff.diff as never[]));
      }
    }
    if (items.length === 0) {
      return;
    }
    // Wrapped by `insertCells` before this batch: their content is not a change to them either.
    this._pending.forEach((treeId) => fresh.add(treeId));
    this._pending.clear();
    this._wrapped = fresh;
    try {
      const oldRoot = this._rootId;
      const root = this.findRoot();
      const rootId = root ? root.id : null;
      if (rootId !== oldRoot) {
        // The notebook got its root, or another one: read everything under it.
        this.readRoot(true);
        if (rootId) {
          fresh.add(rootId);
        }
        this.reconcileCells();
        return;
      }
      if (!rootId) {
        return;
      }
      if (items.length > SEQUENTIAL_LIMIT) {
        const moved = new Set<TreeID>();
        for (const item of items) {
          if (item.action === 'move' && item.parent === rootId) {
            moved.add(item.target);
          }
        }
        this.reconcileCells(moved);
      } else if (!this.applyItems(items, rootId)) {
        this.reconcileCells();
      }
    } finally {
      this._wrapped = null;
    }
  }

  /**
   * Apply a few structural changes one by one, telling each. Returns false
   * when the result is not what the document holds, which is then read again.
   */
  private applyItems(
    items: Array<{ action: string; target: TreeID; parent?: TreeID; index?: number }>,
    rootId: TreeID,
  ): boolean {
    const cells = this.cells;
    const remove = (target: TreeID): boolean => {
      const index = cells.findIndex((cell) => cell.treeId === target);
      if (index < 0) {
        return false;
      }
      const [cell] = cells.splice(index, 1);
      this.unwrap(cell);
      this._changed.emit({
        cellsChange: index > 0 ? [{ retain: index }, { delete: 1 }] : [{ delete: 1 }],
      });
      return true;
    };
    const insert = (target: TreeID, index: number): boolean => {
      const node = this._tree.getNodeByID(target);
      if (!node || index < 0 || index > cells.length) {
        return false;
      }
      const cell = this.wrap(node);
      cells.splice(index, 0, cell);
      this._changed.emit({
        cellsChange: index > 0 ? [{ retain: index }, { insert: [cell] }] : [{ insert: [cell] }],
      });
      return true;
    };
    for (const item of items) {
      if (item.action === 'delete') {
        remove(item.target);
      } else if (item.action === 'create') {
        if (item.parent === rootId && !insert(item.target, item.index ?? -1)) {
          return false;
        }
      } else if (item.action === 'move') {
        remove(item.target);
        if (item.parent === rootId && !insert(item.target, item.index ?? -1)) {
          return false;
        }
      }
    }
    const root = this._tree.getNodeByID(rootId);
    const nodes = root ? (root.children() ?? []) : [];
    if (nodes.length !== cells.length) {
      return false;
    }
    for (let index = 0; index < nodes.length; index++) {
      if (nodes[index].id !== cells[index].treeId) {
        return false;
      }
    }
    return true;
  }

  /** A cell whose type changed in place is another cell to JupyterLab: replaced where it is. */
  private rewrap(cell: LoroCell): void {
    const index = this.cells.indexOf(cell);
    if (index < 0) {
      return;
    }
    const node = this._tree.getNodeByID(cell.treeId);
    if (!node) {
      return;
    }
    this.unwrap(cell);
    const replacement = this.wrap(node);
    this.cells[index] = replacement;
    const cellsChange: Delta<ISharedCell[]> = [];
    if (index > 0) {
      cellsChange.push({ retain: index });
    }
    cellsChange.push({ delete: 1 }, { insert: [replacement] });
    this._changed.emit({ cellsChange });
  }
}

function compareTreeIds(a: TreeID, b: TreeID): number {
  const [counterA, peerA] = a.split('@');
  const [counterB, peerB] = b.split('@');
  const peerOrder = BigInt(peerA) < BigInt(peerB) ? -1 : BigInt(peerA) > BigInt(peerB) ? 1 : 0;
  return peerOrder !== 0 ? peerOrder : Number(counterA) - Number(counterB);
}

function toNewCell(cell: SharedCell.Cell, useId: boolean): NewCell {
  const cellType = cell.cell_type === 'code' || cell.cell_type === 'markdown' ? cell.cell_type : 'raw';
  const next: NewCell = {
    cell_type: cellType,
    source: cell.source as string | string[] | undefined,
    metadata: JSONExt.deepCopy((cell.metadata ?? {}) as JSONObject) as never,
  };
  if (useId && typeof cell.id === 'string') {
    next.id = cell.id;
  }
  if (cellType === 'code') {
    const code = cell as Partial<nbformat.ICodeCell>;
    next.execution_count = code.execution_count ?? null;
    next.outputs = (code.outputs ?? []) as never;
  } else if (cell.attachments != null) {
    next.attachments = cell.attachments as never;
  }
  return next;
}
