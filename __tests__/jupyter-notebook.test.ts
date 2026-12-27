/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { YNotebook, type CellChange, type NotebookChange } from '@jupyter/ydoc';
import { LoroDoc, LoroList, LoroMap, LoroText } from 'loro-crdt';
import { describe, expect, it } from 'vitest';
import {
  LoroCodeCell,
  LoroMarkdownCell,
  LoroNotebook,
  ORIGIN_SILENT,
  isLoroCell,
  type LoroCell,
} from '../src/jupyter';
import { NotebookModel, type NotebookJSON } from '../src/notebook';

const NOTEBOOK: NotebookJSON = {
  cells: [
    { id: 'intro', cell_type: 'markdown', source: '# Title', metadata: { tags: ['intro'] } },
    {
      id: 'code-1',
      cell_type: 'code',
      source: 'print("hello")',
      metadata: {},
      execution_count: 3,
      outputs: [{ output_type: 'stream', name: 'stdout', text: 'hello\n' }],
    },
    { id: 'raw-1', cell_type: 'raw', source: 'raw', metadata: {} },
    { id: 'code-2', cell_type: 'code', source: '1 + 1', metadata: {}, execution_count: null, outputs: [] },
  ],
  metadata: { kernelspec: { name: 'python3', display_name: 'Python 3' } },
  nbformat: 4,
  nbformat_minor: 5,
};

/** A room without a network: what one document commits is imported by the others at once. */
function link(...docs: LoroDoc[]): void {
  for (const doc of docs) {
    doc.subscribeLocalUpdates((bytes) => {
      for (const other of docs) {
        if (other !== doc) {
          other.import(bytes);
        }
      }
    });
  }
}

/** The server's document, and two notebooks that loaded it and stay in sync with it and each other. */
function room(notebook: NotebookJSON = NOTEBOOK) {
  const server = new LoroDoc();
  const seed = NotebookModel.fromJSON(server, notebook);
  seed.setState('document_id', 'room-1');
  const snapshot = server.export({ mode: 'snapshot' });
  const docA = new LoroDoc();
  const docB = new LoroDoc();
  docA.import(snapshot);
  docB.import(snapshot);
  link(server, docA, docB);
  const a = new LoroNotebook({ doc: docA, undoMergeIntervalMs: 0 });
  const b = new LoroNotebook({ doc: docB, undoMergeIntervalMs: 0 });
  return { server, seed, a, b };
}

function record<T>(signal: { connect(slot: (sender: unknown, value: T) => void): unknown }): T[] {
  const seen: T[] = [];
  signal.connect((_sender, value) => {
    seen.push(value);
  });
  return seen;
}

const ids = (notebook: { cells: Array<{ id: string }> }) => notebook.cells.map((cell) => cell.id);

describe('LoroNotebook as a JupyterLab shared notebook', () => {
  it('reads the notebook the room holds', () => {
    const { a } = room();
    expect(ids(a)).toEqual(['intro', 'code-1', 'raw-1', 'code-2']);
    expect(a.cells.map((cell) => cell.cell_type)).toEqual(['markdown', 'code', 'raw', 'code']);
    expect(a.cells.every(isLoroCell)).toBe(true);
    expect(a.cells[0]).toBeInstanceOf(LoroMarkdownCell);
    expect(a.cells[1]).toBeInstanceOf(LoroCodeCell);
    expect(a.toJSON()).toEqual({
      cells: [
        { id: 'intro', cell_type: 'markdown', source: '# Title', metadata: { tags: ['intro'] } },
        {
          id: 'code-1',
          cell_type: 'code',
          source: 'print("hello")',
          metadata: {},
          execution_count: 3,
          outputs: [{ output_type: 'stream', name: 'stdout', text: 'hello\n' }],
        },
        { id: 'raw-1', cell_type: 'raw', source: 'raw', metadata: {} },
        { id: 'code-2', cell_type: 'code', source: '1 + 1', metadata: {}, execution_count: null, outputs: [] },
      ],
      metadata: NOTEBOOK.metadata,
      nbformat: 4,
      nbformat_minor: 5,
    });
    expect(a.nbformat).toBe(4);
    expect(a.nbformat_minor).toBe(5);
    expect(a.getMetadata('kernelspec')).toEqual({ name: 'python3', display_name: 'Python 3' });
    // What a server-side execution names the room by.
    expect(a.getState('document_id')).toBe('room-1');
    expect(a.cells[1].notebook).toBe(a);
    expect(a.getCell(1).getId()).toBe('code-1');
  });

  it('a source edit is a splice, told as the same delta on both sides', () => {
    const { a, b } = room();
    const local = record<CellChange>(a.cells[1].changed);
    const remote = record<CellChange>(b.cells[1].changed);
    a.cells[1].updateSource(7, 12, 'world');
    expect(a.cells[1].getSource()).toBe('print("world")');
    expect(b.cells[1].getSource()).toBe('print("world")');
    const delta = [{ retain: 7 }, { delete: 5 }, { insert: 'world' }];
    expect(local).toEqual([{ sourceChange: delta }]);
    expect(remote).toEqual([{ sourceChange: delta }]);
  });

  it('setSource writes the difference only', () => {
    const { a, b } = room();
    const remote = record<CellChange>(b.cells[1].changed);
    a.cells[1].setSource('print("hello")\nprint(2)');
    expect(remote).toEqual([{ sourceChange: [{ retain: 14 }, { insert: '\nprint(2)' }] }]);
    a.cells[1].source = 'print("hello")\nprint(2)';
    expect(remote).toHaveLength(1);
    expect(b.cells[1].source).toBe('print("hello")\nprint(2)');
  });

  it('concurrent edits of one cell converge', () => {
    const server = new LoroDoc();
    NotebookModel.fromJSON(server, NOTEBOOK);
    const snapshot = server.export({ mode: 'snapshot' });
    const docA = new LoroDoc();
    const docB = new LoroDoc();
    docA.import(snapshot);
    docB.import(snapshot);
    const a = new LoroNotebook({ doc: docA });
    const b = new LoroNotebook({ doc: docB });
    a.cells[3].updateSource(0, 0, 'x = ');
    b.cells[3].updateSource(5, 5, ' + 1');
    const fromA = docA.export({ mode: 'update', from: docB.oplogVersion() });
    const fromB = docB.export({ mode: 'update', from: docA.oplogVersion() });
    docA.import(fromB);
    docB.import(fromA);
    expect(a.cells[3].getSource()).toBe('x = 1 + 1 + 1');
    expect(b.cells[3].getSource()).toBe('x = 1 + 1 + 1');
  });

  it('inserts cells: usable at once, told as one insertion', () => {
    const { a, b } = room();
    const local = record<NotebookChange>(a.changed);
    const remote = record<NotebookChange>(b.changed);
    let inside: LoroCell | undefined;
    a.transact(() => {
      inside = a.insertCell(1, { cell_type: 'code', source: 'x = 1', metadata: { tags: ['new'] } });
      // Before the change is committed and told.
      inside.updateSource(5, 5, '0');
    });
    expect(inside!.getSource()).toBe('x = 10');
    expect(a.cells[1]).toBe(inside);
    expect(ids(a)).toEqual(['intro', inside!.id, 'code-1', 'raw-1', 'code-2']);
    expect(local).toEqual([{ cellsChange: [{ retain: 1 }, { insert: [inside] }] }]);
    expect(remote).toHaveLength(1);
    expect(remote[0].cellsChange).toEqual([{ retain: 1 }, { insert: [b.cells[1]] }]);
    expect(b.cells[1].toJSON()).toEqual({
      id: inside!.id,
      cell_type: 'code',
      source: 'x = 10',
      metadata: { tags: ['new'] },
      execution_count: null,
      outputs: [],
    });
    const several = a.insertCells(0, [
      { cell_type: 'markdown', source: 'one' },
      { cell_type: 'raw', source: 'two' },
    ]);
    expect(several.map((cell) => cell.getSource())).toEqual(['one', 'two']);
    expect(b.cells.slice(0, 2).map((cell) => cell.getSource())).toEqual(['one', 'two']);
    expect(a.addCell({ cell_type: 'code', id: 'last' }).id).toBe('last');
    expect(ids(b).at(-1)).toBe('last');
  });

  it('deletes cells: the deleted ones are disposed, the others are not touched', () => {
    const { a, b } = room();
    const remote = record<NotebookChange>(b.changed);
    const [intro, deleted, raw] = b.cells;
    a.deleteCell(1);
    expect(ids(b)).toEqual(['intro', 'raw-1', 'code-2']);
    expect(remote).toEqual([{ cellsChange: [{ retain: 1 }, { delete: 1 }] }]);
    expect(deleted.isDisposed).toBe(true);
    expect(intro.isDisposed).toBe(false);
    expect(b.cells[0]).toBe(intro);
    expect(b.cells[1]).toBe(raw);
    a.deleteCellRange(0, 2);
    expect(ids(a)).toEqual(['code-2']);
    expect(ids(b)).toEqual(['code-2']);
  });

  it('moves cells where @jupyter/ydoc moves them', () => {
    const cells = Array.from({ length: 7 }, (_unused, index) => ({
      id: `c${index}`,
      cell_type: 'code' as const,
      source: `${index}`,
      metadata: {},
    }));
    const cases: Array<[number, number, number]> = [
      [0, 3, 1],
      [5, 1, 1],
      [0, 6, 1],
      [6, 0, 1],
      [1, 4, 2],
      [4, 1, 2],
      [0, 6, 3],
      [3, 0, 4],
    ];
    for (const [from, to, n] of cases) {
      const reference = YNotebook.create({ data: { cells: cells.map((cell) => ({ ...cell })) } as never });
      reference.moveCells(from, to, n);
      const { a, b } = room({ ...NOTEBOOK, cells });
      a.moveCells(from, to, n);
      const expected = reference.cells.map((cell) => cell.getId());
      expect(ids(a), `moveCells(${from}, ${to}, ${n})`).toEqual(expected);
      expect(ids(b), `moveCells(${from}, ${to}, ${n}) remotely`).toEqual(expected);
      reference.dispose();
    }
  });

  it('a cell deleted by one client stays deleted when another moves or inserts cells next to it', async () => {
    // Two clients, not connected: what each does is merged afterwards.
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const cells = ['first', 'second', 'last'].map((id) => ({ id, cell_type: 'code' as const, source: id, metadata: {} }));
    const merge = async (...notebooks: LoroNotebook[]) => {
      for (const source of notebooks) {
        for (const target of notebooks) {
          if (target !== source) {
            target.doc.import(source.doc.export({ mode: 'update', from: target.doc.oplogVersion() }));
          }
        }
      }
      await tick();
      expect(ids(notebooks[1])).toEqual(ids(notebooks[0]));
      return ids(notebooks[0]);
    };
    for (const act of ['insert', 'move one', 'move two']) {
      const seed = NotebookModel.fromJSON(new LoroDoc(), { ...NOTEBOOK, cells });
      const [a, b] = [0, 1].map(() => {
        const doc = new LoroDoc();
        doc.import(seed.doc.export({ mode: 'snapshot' }));
        return new LoroNotebook({ doc, undoMergeIntervalMs: 0 });
      });
      // Both insert a cell at the same place at the same time: the two hold the same fractional index.
      a.insertCell(1, { id: 'from-a', cell_type: 'code', source: '' });
      b.insertCell(1, { id: 'from-b', cell_type: 'code', source: '' });
      const twins = (await merge(a, b)).slice(1, 3);
      expect([...twins].sort()).toEqual(['from-a', 'from-b']);
      // One deletes the second of them while the other aims between the two.
      a.deleteCell(2);
      if (act === 'insert') {
        b.insertCell(2, { id: 'new', cell_type: 'code', source: '' });
      } else if (act === 'move one') {
        b.moveCell(0, 1);
      } else {
        b.moveCells(3, 2, 2);
      }
      const merged = await merge(a, b);
      expect(merged, act).not.toContain(twins[1]);
      expect(merged, act).toHaveLength(act === 'insert' ? 5 : 4);
      if (act === 'move two') {
        // The two cells moved together stay together, in their order.
        expect(merged.indexOf('last') - merged.indexOf('second'), act).toBe(1);
      }
    }
  });

  it('a move keeps the cell: what the server writes into it meanwhile is not lost', () => {
    const { server, a, b } = room();
    const before = a.cells[1];
    const remote = record<NotebookChange>(b.changed);
    a.moveCell(1, 3);
    expect(ids(a)).toEqual(['intro', 'raw-1', 'code-2', 'code-1']);
    expect(ids(b)).toEqual(['intro', 'raw-1', 'code-2', 'code-1']);
    // The same node of the document, wrapped again as JupyterLab expects of an inserted cell.
    expect(a.cells[3].treeId).toBe(before.treeId);
    expect(a.cells[3]).not.toBe(before);
    expect(before.isDisposed).toBe(true);
    expect(remote.map((change) => change.cellsChange)).toEqual([
      [{ retain: 1 }, { delete: 1 }],
      [{ retain: 3 }, { insert: [b.cells[3]] }],
    ]);
    // The server still holds the cell it was executing.
    const serverModel = new NotebookModel(server);
    serverModel.getCell('code-1')!.appendOutput({ output_type: 'stream', name: 'stdout', text: 'more\n' });
    expect((a.cells[3] as LoroCodeCell).getOutputs()).toEqual([
      { output_type: 'stream', name: 'stdout', text: 'hello\nmore\n' },
    ]);
  });

  it('reads the outputs the server writes, a stream growing in place', () => {
    const { server, a } = room();
    const cell = a.cells[3] as LoroCodeCell;
    const seen = record<CellChange>(cell.changed);
    // As jupyter-server-nbmodel writes them: a map per output, a stream's text a LoroText.
    const tree = server.getTree('notebook');
    const node = tree.roots()[0].children()![3];
    const outputs = node.data.get('outputs') as LoroList;
    node.data.set('execution_state', 'running');
    server.commit({ origin: 'jupyter-server-nbmodel' });
    const stream = outputs.insertContainer(0, new LoroMap());
    stream.set('output_type', 'stream');
    stream.set('name', 'stdout');
    const text = stream.setContainer('text', new LoroText());
    text.insert(0, 'one\n');
    server.commit({ origin: 'jupyter-server-nbmodel' });
    text.insert(text.length, 'two\n');
    server.commit({ origin: 'jupyter-server-nbmodel' });
    const result = outputs.insertContainer(1, new LoroMap());
    result.set('output_type', 'execute_result');
    result.set('execution_count', 4);
    result.set('data', { 'text/plain': '2' });
    result.set('metadata', {});
    node.data.set('execution_count', 4);
    node.data.set('execution_state', 'idle');
    server.commit({ origin: 'jupyter-server-nbmodel' });

    expect(seen).toEqual([
      { executionStateChange: { oldValue: undefined, newValue: 'running' } },
      { outputsChange: [{ insert: [{ output_type: 'stream', name: 'stdout', text: 'one\n' }] }] },
      // Only what was printed, appended: the outputs are not told again.
      { streamOutputChange: [{ retain: 4 }, { insert: 'two\n' }] },
      {
        executionCountChange: { oldValue: undefined, newValue: 4 },
        executionStateChange: { oldValue: 'running', newValue: 'idle' },
        outputsChange: [
          { retain: 1 },
          {
            insert: [
              { output_type: 'execute_result', execution_count: 4, data: { 'text/plain': '2' }, metadata: {} },
            ],
          },
        ],
      },
    ]);
    // What JupyterLab's cell model does with an inserted output.
    const inserted = (seen[1].outputsChange as unknown as Array<{ insert: object[] }>)[0].insert[0];
    expect('toJSON' in inserted).toBe(false);
    expect(cell.execution_count).toBe(4);
    expect(cell.executionState).toBe('idle');
    expect(cell.getOutputs()).toEqual([
      { output_type: 'stream', name: 'stdout', text: 'one\ntwo\n' },
      { output_type: 'execute_result', execution_count: 4, data: { 'text/plain': '2' }, metadata: {} },
    ]);
  });

  it('writes outputs: set, update, stream text, clear', () => {
    const { a, b } = room();
    const cell = a.cells[3] as LoroCodeCell;
    const other = b.cells[3] as LoroCodeCell;
    const local = record<CellChange>(cell.changed);
    const remote = record<CellChange>(other.changed);
    cell.setOutputs([{ output_type: 'stream', name: 'stdout', text: ['a\n', 'b\n'] }]);
    expect(other.getOutputs()).toEqual([{ output_type: 'stream', name: 'stdout', text: 'a\nb\n' }]);
    cell.updateOutputs(1, 1, [{ output_type: 'display_data', data: { 'text/plain': 'x' }, metadata: {} }]);
    expect(other.getOutputs()).toHaveLength(2);
    // What JupyterLab's cell model writes for itself: applied, not told back to it.
    const before = local.length;
    cell.appendStreamOutput(0, 'c\n', 'silent-change');
    cell.removeStreamOutput(0, 4, 'silent-change');
    cell.updateOutputs(1, 2, [], 'silent-change');
    expect(local).toHaveLength(before);
    expect(cell.getOutputs()).toEqual([{ output_type: 'stream', name: 'stdout', text: 'a\nb\n' }]);
    expect(other.getOutputs()).toEqual([{ output_type: 'stream', name: 'stdout', text: 'a\nb\n' }]);
    expect(remote.at(-3)).toEqual({ streamOutputChange: [{ retain: 4 }, { insert: 'c\n' }] });
    expect(remote.at(-2)).toEqual({ streamOutputChange: [{ retain: 4 }, { delete: 2 }] });
    expect(remote.at(-1)).toEqual({ outputsChange: [{ retain: 1 }, { delete: 1 }] });
    cell.clearOutputs();
    expect(other.outputs).toEqual([]);
    expect(remote.at(-1)).toEqual({ outputsChange: [{ delete: 1 }] });
    cell.execution_count = 7;
    cell.executionState = 'running';
    expect(other.execution_count).toBe(7);
    expect(other.executionState).toBe('running');
    expect(remote.at(-2)).toEqual({ executionCountChange: { oldValue: undefined, newValue: 7 } });
    expect(a.cells[3].toJSON()).toEqual({
      id: 'code-2',
      cell_type: 'code',
      source: '1 + 1',
      metadata: {},
      execution_count: 7,
      outputs: [],
    });
    expect(() => cell.appendStreamOutput(0, 'x')).toThrow(/not a stream/);
  });

  it('cell metadata: changes told with their old values, collapsed kept equal to jupyter.outputs_hidden', () => {
    const { a, b } = room();
    const cell = a.cells[0];
    const other = b.cells[0];
    const remote = record<CellChange>(other.changed);
    const keys = record<{ key: string; type: string }>(other.metadataChanged as never);
    cell.setMetadata('tags', ['intro', 'kept']);
    expect(other.getMetadata('tags')).toEqual(['intro', 'kept']);
    expect(remote[0].metadataChange).toEqual(new Map([['tags', { action: 'update', oldValue: ['intro'] }]]));
    cell.setMetadata('collapsed', true);
    expect(other.getMetadata()).toEqual({
      tags: ['intro', 'kept'],
      collapsed: true,
      jupyter: { outputs_hidden: true },
    });
    cell.deleteMetadata('collapsed');
    expect(other.getMetadata()).toEqual({ tags: ['intro', 'kept'] });
    cell.setMetadata({ tags: ['intro', 'kept'], editable: false });
    expect(other.metadata).toEqual({ tags: ['intro', 'kept'], editable: false });
    expect(keys.map((change) => `${change.type} ${change.key}`)).toEqual([
      'change tags',
      'add collapsed',
      'add jupyter',
      'remove collapsed',
      'remove jupyter',
      'add editable',
    ]);
    // A copy: changing it does not change the cell.
    (other.getMetadata('tags') as string[]).push('x');
    expect(other.getMetadata('tags')).toEqual(['intro', 'kept']);
    expect(() => cell.setMetadata('x', undefined as never)).toThrow(TypeError);
  });

  it('attachments', () => {
    const { a, b } = room();
    const cell = a.cells[0] as LoroMarkdownCell;
    const other = b.cells[0] as LoroMarkdownCell;
    const remote = record<CellChange>(other.changed);
    cell.setAttachments({ 'a.png': { 'image/png': 'AAAA' } });
    expect(other.getAttachments()).toEqual({ 'a.png': { 'image/png': 'AAAA' } });
    expect(remote).toEqual([
      { attachmentsChange: { oldValue: undefined, newValue: { 'a.png': { 'image/png': 'AAAA' } } } },
    ]);
    expect(other.toJSON().attachments).toEqual({ 'a.png': { 'image/png': 'AAAA' } });
    cell.attachments = undefined;
    expect(other.attachments).toBeUndefined();
    expect('attachments' in other.toJSON()).toBe(false);
  });

  it('notebook metadata and state', () => {
    const { a, b } = room();
    const remote = record<NotebookChange>(b.changed);
    const keys = record<{ key: string; type: string }>(b.metadataChanged as never);
    a.setMetadata('language_info', { name: 'python' });
    a.updateMetadata({ custom: 1 });
    a.deleteMetadata('custom');
    expect(b.metadata).toEqual({
      kernelspec: { name: 'python3', display_name: 'Python 3' },
      language_info: { name: 'python' },
    });
    a.metadata = { kernelspec: { name: 'ir', display_name: 'R' } };
    expect(b.getMetadata()).toEqual({ kernelspec: { name: 'ir', display_name: 'R' } });
    expect(keys.map((change) => `${change.type} ${change.key}`)).toEqual([
      'add language_info',
      'add custom',
      'remove custom',
      'remove language_info',
      'change kernelspec',
    ]);
    expect(remote[0].metadataChange).toEqual(new Map([['language_info', { action: 'add', oldValue: undefined }]]));
    a.setState('custom', { n: 1 });
    expect(b.getState('custom')).toEqual({ n: 1 });
    expect(remote.at(-1)).toEqual({ stateChange: [{ name: 'custom', oldValue: undefined, newValue: { n: 1 } }] });
    expect(b.state).toEqual({ document_id: 'room-1', custom: { n: 1 }, dirty: false });
  });

  it('dirty is the host’s own flag: it is not written to the room', () => {
    const { a, b } = room();
    const sent: Uint8Array[] = [];
    a.doc.subscribeLocalUpdates((bytes) => sent.push(bytes));
    const local = record<NotebookChange>(a.changed);
    a.dirty = true;
    a.cells[0].dirty = true;
    expect(a.dirty).toBe(true);
    expect(a.getState('dirty')).toBe(true);
    expect(b.dirty).toBe(false);
    expect(sent).toHaveLength(0);
    expect(local).toEqual([{ stateChange: [{ name: 'dirty', oldValue: false, newValue: true }] }]);
    // An edit does not make the notebook dirty: the room is saved by its server.
    a.dirty = false;
    a.cells[0].updateSource(0, 0, 'x');
    expect(a.dirty).toBe(false);
  });

  it('undo reverts the local edits only, never the others’ nor the server’s', () => {
    const { server, a, b } = room();
    const cellA = a.cells[3] as LoroCodeCell;
    const cellB = b.cells[3] as LoroCodeCell;
    expect(a.canUndo()).toBe(false);
    cellA.updateSource(5, 5, ' + a');
    cellB.updateSource(0, 0, 'b = ');
    new NotebookModel(server).getCell('code-2')!.appendOutput({ output_type: 'stream', name: 'stdout', text: 'out' });
    cellA.execution_count = 9;
    expect(cellA.getSource()).toBe('b = 1 + 1 + a');
    expect(a.canUndo()).toBe(true);
    expect(b.canUndo()).toBe(true);
    // A cell's undo is the notebook's: one history.
    expect(cellA.undoManager).toBe(a.undoManager);
    expect(cellA.undo()).toBe(true);
    expect(cellA.getSource()).toBe('b = 1 + 1');
    expect(cellB.getSource()).toBe('b = 1 + 1');
    // Outputs and the execution count are not edits: they stay.
    expect(cellA.getOutputs()).toEqual([{ output_type: 'stream', name: 'stdout', text: 'out' }]);
    expect(cellA.execution_count).toBe(9);
    expect(a.canUndo()).toBe(false);
    expect(a.canRedo()).toBe(true);
    expect(a.redo()).toBe(true);
    expect(cellB.getSource()).toBe('b = 1 + 1 + a');
    b.undo();
    expect(cellA.getSource()).toBe('1 + 1 + a');
    a.clearUndoHistory();
    expect(a.canUndo()).toBe(false);
  });

  it('undo restores a deleted cell and gives the host its stack item', () => {
    const { a, b } = room();
    a.deleteCell(1);
    const item = a.undoManager.undoStack[a.undoManager.undoStack.length - 1];
    item.meta.set('execution', 'kept');
    expect(ids(b)).toEqual(['intro', 'raw-1', 'code-2']);
    expect(a.undoManager.undoStack.at(-1)!.meta.get('execution')).toBe('kept');
    expect(a.undo()).toBe(true);
    expect(ids(a)).toEqual(['intro', 'code-1', 'raw-1', 'code-2']);
    expect(ids(b)).toEqual(['intro', 'code-1', 'raw-1', 'code-2']);
    expect((b.cells[1] as LoroCodeCell).getOutputs()).toEqual([
      { output_type: 'stream', name: 'stdout', text: 'hello\n' },
    ]);
    expect(a.undoManager.undoStack).toEqual([]);
    expect(a.undoManager.redoStack).toHaveLength(1);
  });

  it('what a listener writes while it is told a change is its own change', () => {
    const { a, b } = room();
    const origins: string[] = [];
    a.doc.subscribe((batch) => origins.push(batch.origin ?? ''));
    let done = false;
    a.cells[3].changed.connect((_cell, change) => {
      if (change.sourceChange && !done) {
        done = true;
        (a.cells[3] as LoroCodeCell).execution_count = null;
        a.cells[3].setMetadata('edited', true);
      }
    });
    a.cells[3].updateSource(0, 0, '# ');
    expect(b.cells[3].getSource()).toBe('# 1 + 1');
    expect(b.cells[3].getMetadata('edited')).toBe(true);
    expect(origins).toEqual(['jupyter', 'noundo-jupyter']);
    a.undo();
    expect(b.cells[3].getSource()).toBe('1 + 1');
    expect(b.cells[3].getMetadata('edited')).toBe(true);
    expect(ORIGIN_SILENT.startsWith('noundo-')).toBe(true);
  });

  it('a cell whose type is changed in place is another cell', () => {
    const { seed, a } = room();
    const before = a.cells[2];
    const seen = record<NotebookChange>(a.changed);
    seed.getCell('raw-1')!.setCellType('code');
    expect(before.isDisposed).toBe(true);
    expect(a.cells[2]).toBeInstanceOf(LoroCodeCell);
    expect(a.cells[2].id).toBe('raw-1');
    expect(seen).toEqual([{ cellsChange: [{ retain: 2 }, { delete: 1 }, { insert: [a.cells[2]] }] }]);
    expect((a.cells[2] as LoroCodeCell).getOutputs()).toEqual([]);
  });

  it('fromJSON replaces the notebook in one change', () => {
    const { a, b } = room();
    const sent: Uint8Array[] = [];
    a.doc.subscribeLocalUpdates((bytes) => sent.push(bytes));
    const remote = record<NotebookChange>(b.changed);
    const before = [...b.cells];
    a.setSource({
      nbformat: 4,
      nbformat_minor: 5,
      metadata: { orig_nbformat: 3, kernelspec: { name: 'python3', display_name: 'Python 3' } },
      cells: [
        { id: 'only', cell_type: 'code', source: ['a\n', 'b'], metadata: {}, outputs: [], execution_count: 1 },
      ],
    } as never);
    expect(sent).toHaveLength(1);
    expect(b.toJSON()).toEqual({
      nbformat: 4,
      nbformat_minor: 5,
      metadata: { kernelspec: { name: 'python3', display_name: 'Python 3' } },
      cells: [{ id: 'only', cell_type: 'code', source: 'a\nb', metadata: {}, outputs: [], execution_count: 1 }],
    });
    // Few cells: each deletion and the insertion are told as they are.
    expect(remote.filter((change) => change.cellsChange).map((change) => change.cellsChange)).toEqual([
      [{ delete: 1 }],
      [{ delete: 1 }],
      [{ delete: 1 }],
      [{ delete: 1 }],
      [{ insert: [b.cells[0]] }],
    ]);
    expect(before.every((cell) => cell.isDisposed)).toBe(true);
  });

  it('an empty document gets its notebook when the room loads', () => {
    const notebook = new LoroNotebook();
    expect(notebook.cells).toEqual([]);
    expect(notebook.nbformat).toBe(4);
    const seen = record<NotebookChange>(notebook.changed);
    const server = new LoroDoc();
    NotebookModel.fromJSON(server, NOTEBOOK).setState('document_id', 'room-2');
    notebook.suspend();
    expect(() => notebook.model).toThrow(/suspended/);
    notebook.doc.import(server.export({ mode: 'snapshot' }));
    expect(seen).toEqual([]);
    notebook.resume();
    expect(ids(notebook)).toEqual(['intro', 'code-1', 'raw-1', 'code-2']);
    // One insertion for the whole notebook, not one per cell.
    expect(seen.filter((change) => change.cellsChange)).toEqual([{ cellsChange: [{ insert: notebook.cells }] }]);
    expect(seen.some((change) => change.stateChange?.[0].name === 'document_id')).toBe(true);
    expect(seen.some((change) => change.metadataChange?.has('kernelspec'))).toBe(true);
    expect(notebook.getState('document_id')).toBe('room-2');
    notebook.dispose();
    expect(notebook.isDisposed).toBe(true);
    expect(notebook.cells).toEqual([]);
  });

  it('the same snapshot followed without suspending is told as one insertion too', () => {
    const notebook = new LoroNotebook();
    const seen = record<NotebookChange>(notebook.changed);
    const server = new LoroDoc();
    NotebookModel.fromJSON(server, NOTEBOOK);
    notebook.doc.import(server.export({ mode: 'snapshot' }));
    expect(ids(notebook)).toEqual(['intro', 'code-1', 'raw-1', 'code-2']);
    expect(seen.filter((change) => change.cellsChange)).toEqual([{ cellsChange: [{ insert: notebook.cells }] }]);
  });

  it('many structural changes in one batch are read as a whole', () => {
    const cells = Array.from({ length: 60 }, (_unused, index) => ({
      id: `c${index}`,
      cell_type: 'code' as const,
      source: `${index}`,
      metadata: {},
    }));
    const { a, b } = room({ ...NOTEBOOK, cells });
    const kept = b.cells[0];
    const seen = record<NotebookChange>(b.changed);
    a.transact(() => {
      a.deleteCellRange(10, 40);
      a.moveCells(1, 5, 2);
    });
    expect(ids(b)).toEqual(ids(a));
    expect(seen.filter((change) => change.cellsChange)).toHaveLength(1);
    expect(b.cells[0]).toBe(kept);
    expect(b.cells).toHaveLength(30);
  });
});

describe('speed', () => {
  const CELLS = 1000;
  const big: NotebookJSON = {
    ...NOTEBOOK,
    cells: Array.from({ length: CELLS }, (_unused, index) =>
      index % 4 === 0
        ? { id: `m${index}`, cell_type: 'markdown' as const, source: `## Section ${index}\n\nSome text.`, metadata: {} }
        : {
            id: `c${index}`,
            cell_type: 'code' as const,
            source: `import numpy as np\nx_${index} = np.arange(${index})\nprint(x_${index}.sum())\n`,
            metadata: { tags: ['bench'] },
            execution_count: index,
            outputs: [{ output_type: 'stream', name: 'stdout', text: `${(index * (index - 1)) / 2}\n` }],
          },
    ),
  };

  it(`opens a ${CELLS}-cell notebook and edits it`, () => {
    const server = new LoroDoc();
    NotebookModel.fromJSON(server, big);
    const snapshot = server.export({ mode: 'snapshot' });

    // As the provider loads a room: suspended, one snapshot, read once.
    let start = performance.now();
    const notebook = new LoroNotebook();
    let told = 0;
    notebook.changed.connect(() => {
      told++;
    });
    notebook.suspend();
    notebook.doc.import(snapshot);
    notebook.resume();
    const open = performance.now() - start;
    expect(notebook.cells).toHaveLength(CELLS);
    expect(told).toBeLessThanOrEqual(4);

    // The same load told change by change, for comparison.
    start = performance.now();
    const followed = new LoroNotebook();
    followed.doc.import(snapshot);
    const openFollowed = performance.now() - start;
    expect(followed.cells).toHaveLength(CELLS);

    const peer = new LoroDoc();
    peer.import(snapshot);
    const other = new LoroNotebook({ doc: peer });
    link(notebook.doc, peer);

    // Typing in a cell in the middle: the splice, its commit, what it tells, and the peer's import.
    const cell = notebook.cells[501];
    const mirror = other.cells[501];
    let cellsTold = 0;
    notebook.cells.forEach((each) => each.changed.connect(() => cellsTold++));
    const keys = 500;
    let bytes = 0;
    notebook.doc.subscribeLocalUpdates((update) => {
      bytes += update.length;
    });
    start = performance.now();
    for (let key = 0; key < keys; key++) {
      cell.updateSource(key, key, 'a');
    }
    const edit = (performance.now() - start) / keys;
    expect(mirror.getSource()).toBe(cell.getSource());
    // Only the edited cell was told anything.
    expect(cellsTold).toBe(keys);

    start = performance.now();
    notebook.insertCell(500, { cell_type: 'code', source: 'new' });
    const insert = performance.now() - start;
    start = performance.now();
    notebook.moveCell(0, 999);
    const move = performance.now() - start;
    start = performance.now();
    notebook.deleteCell(10);
    const remove = performance.now() - start;
    expect(other.cells.map((each) => each.id)).toEqual(notebook.cells.map((each) => each.id));

    console.log(
      `[bench] ${CELLS} cells, snapshot ${(snapshot.length / 1024).toFixed(0)} KiB: ` +
        `open ${open.toFixed(1)} ms (followed change by change: ${openFollowed.toFixed(1)} ms); ` +
        `keystroke ${edit.toFixed(3)} ms with its peer's import, ${(bytes / keys).toFixed(0)} bytes each; ` +
        `insert ${insert.toFixed(2)} ms, move ${move.toFixed(2)} ms, delete ${remove.toFixed(2)} ms`,
    );
    expect(open).toBeLessThan(500);
    expect(edit).toBeLessThan(5);
  });
});
