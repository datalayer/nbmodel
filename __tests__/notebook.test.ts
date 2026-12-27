/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { LoroDoc, LoroList, LoroMap, LoroText } from 'loro-crdt';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { joinRoom } from '@datalayer/loro-sync';
import {
  NotebookModel,
  initNotebook,
  type NotebookChangeEvent,
  type NotebookJSON,
} from '../src/notebook';
import { startRelayServer, type RelayServer } from '@datalayer/loro-sync/server';

vi.mock('lexical', () => {
  throw new Error('The notebook model imported lexical.');
});
vi.mock('react', () => {
  throw new Error('The notebook model imported react.');
});

const NOTEBOOK: NotebookJSON = {
  cells: [
    {
      id: 'intro',
      cell_type: 'markdown',
      source: '# Title\n\nSome *text*.',
      metadata: { tags: ['intro'] },
    },
    {
      id: 'code-1',
      cell_type: 'code',
      source: 'print("hello")\n1 + 1',
      metadata: { collapsed: false },
      execution_count: 3,
      outputs: [
        { output_type: 'stream', name: 'stdout', text: 'hello\n' },
        {
          output_type: 'execute_result',
          execution_count: 3,
          data: { 'text/plain': '2' },
          metadata: {},
        },
      ],
    },
    {
      id: 'raw-1',
      cell_type: 'raw',
      source: 'raw',
      metadata: {},
    },
    {
      id: 'err',
      cell_type: 'code',
      source: '1/0',
      metadata: {},
      execution_count: null,
      outputs: [
        { output_type: 'error', ename: 'ZeroDivisionError', evalue: 'division by zero', traceback: ['line 1'] },
      ],
    },
  ],
  metadata: {
    kernelspec: { name: 'python3', display_name: 'Python 3', language: 'python' },
    language_info: { name: 'python' },
  },
  nbformat: 4,
  nbformat_minor: 5,
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the notebook model', () => {
  it('round-trips nbformat JSON', () => {
    const model = NotebookModel.fromJSON(new LoroDoc(), NOTEBOOK);
    expect(model.toJSON()).toEqual(NOTEBOOK);
    expect(model.cellIds).toEqual(['intro', 'code-1', 'raw-1', 'err']);
    expect(model.nbformat).toBe(4);
    expect(model.nbformatMinor).toBe(5);
    // Through bytes, as another peer or the server reads it.
    const other = new LoroDoc();
    other.import(model.doc.export({ mode: 'snapshot' }));
    expect(new NotebookModel(other).toJSON()).toEqual(NOTEBOOK);
    // A source given as lines, as files on disk have it.
    const lines = NotebookModel.fromJSON(new LoroDoc(), {
      cells: [{ id: 'a', cell_type: 'code', source: ['a = 1\n', 'a'] as never, metadata: {} }],
    });
    expect(lines.cells[0].source).toBe('a = 1\na');
    expect(lines.toJSON().cells[0]).toEqual({
      id: 'a',
      cell_type: 'code',
      source: 'a = 1\na',
      metadata: {},
      execution_count: null,
      outputs: [],
    });
  });

  it('stores the notebook in the containers the contract names', () => {
    const doc = new LoroDoc();
    const model = NotebookModel.fromJSON(doc, NOTEBOOK);
    model.setState('document_id', 'doc-1');
    const tree = doc.getTree('notebook');
    const roots = tree.roots();
    expect(roots).toHaveLength(1);
    const root = roots[0];
    expect(root.data.get('nbformat')).toBe(4);
    expect(root.data.get('nbformat_minor')).toBe(5);
    expect(root.data.get('metadata')).toBeInstanceOf(LoroMap);
    const cells = root.children()!;
    expect(cells.map((cell) => cell.data.get('id'))).toEqual(['intro', 'code-1', 'raw-1', 'err']);
    const code = cells[1].data;
    expect(code.get('cell_type')).toBe('code');
    expect(code.get('source')).toBeInstanceOf(LoroText);
    expect(code.get('metadata')).toBeInstanceOf(LoroMap);
    expect(code.get('execution_count')).toBe(3);
    expect(code.get('execution_state')).toBe('idle');
    const outputs = code.get('outputs') as LoroList;
    expect(outputs).toBeInstanceOf(LoroList);
    expect(outputs.get(0)).toBeInstanceOf(LoroMap);
    expect((outputs.get(0) as LoroMap).get('text')).toBeInstanceOf(LoroText);
    const markdown = cells[0].data;
    expect(markdown.get('outputs')).toBeUndefined();
    expect(markdown.get('execution_count')).toBeUndefined();
    expect(doc.getMap('state').get('document_id')).toBe('doc-1');
    expect(model.getState('document_id')).toBe('doc-1');
  });

  it('inserts, deletes and moves cells', () => {
    const model = NotebookModel.fromJSON(new LoroDoc(), NOTEBOOK);
    const cells = model.cells;
    expect(model.cells).toBe(cells);
    const added = model.insertCell({ cell_type: 'code', id: 'new', source: 'x = 1' }, 1);
    expect(model.cells).not.toBe(cells);
    expect(model.cellIds).toEqual(['intro', 'new', 'code-1', 'raw-1', 'err']);
    expect(added.toJSON()).toEqual({
      id: 'new',
      cell_type: 'code',
      source: 'x = 1',
      metadata: {},
      execution_count: null,
      outputs: [],
    });
    const last = model.insertCell({ cell_type: 'markdown' });
    expect(model.indexOf(last.id)).toBe(5);
    expect(last.id.length).toBeGreaterThan(0);
    model.moveCell('new', 3);
    expect(model.cellIds).toEqual(['intro', 'code-1', 'raw-1', 'new', 'err', last.id]);
    model.moveCell('err', 0);
    expect(model.cellIds).toEqual(['err', 'intro', 'code-1', 'raw-1', 'new', last.id]);
    model.deleteCell('raw-1');
    expect(model.cellIds).toEqual(['err', 'intro', 'code-1', 'new', last.id]);
    expect(model.getCell('raw-1')).toBeUndefined();
    expect(model.getCell('new')).toBe(added);
    expect(model.cellAt(0)!.id).toBe('err');
    expect(() => model.deleteCell('nope')).toThrow(/no cell/);
  });

  it('edits source, metadata, outputs and execution state', () => {
    const model = NotebookModel.fromJSON(new LoroDoc(), NOTEBOOK);
    const cell = model.getCell('code-1')!;
    cell.spliceSource(0, 5, 'show');
    expect(cell.source).toBe('show("hello")\n1 + 1');
    cell.applySourceDelta([{ retain: 4 }, { delete: 9 }, { insert: '()' }]);
    expect(cell.source).toBe('show()\n1 + 1');
    cell.setSource('show()\n2 + 2');
    expect(cell.source).toBe('show()\n2 + 2');
    cell.setMetadata('tags', ['a']);
    cell.deleteMetadata('collapsed');
    expect(cell.metadata).toEqual({ tags: ['a'] });

    expect(cell.executionState).toBe('idle');
    cell.executionState = 'running';
    cell.clearOutputs();
    expect(cell.outputs).toEqual([]);
    cell.appendOutput({ output_type: 'stream', name: 'stdout', text: 'a\n' });
    cell.appendOutput({ output_type: 'stream', name: 'stdout', text: 'b\n' });
    cell.appendOutput({ output_type: 'stream', name: 'stderr', text: 'oops\n' });
    cell.appendOutput({ output_type: 'display_data', data: { 'text/plain': 'fig' }, metadata: {} });
    // Stream text of the same name grows in place.
    expect(cell.outputs).toEqual([
      { output_type: 'stream', name: 'stdout', text: 'a\nb\n' },
      { output_type: 'stream', name: 'stderr', text: 'oops\n' },
      { output_type: 'display_data', data: { 'text/plain': 'fig' }, metadata: {} },
    ]);
    cell.setOutput(2, { output_type: 'display_data', data: { 'text/plain': 'fig 2' }, metadata: {} });
    expect(cell.outputs[2].data).toEqual({ 'text/plain': 'fig 2' });
    expect(cell.outputCount).toBe(3);
    cell.executionCount = 4;
    cell.executionState = 'idle';
    expect(cell.executionCount).toBe(4);
    expect(cell.executionState).toBe('idle');

    model.setMetadata('title', 'T');
    model.deleteMetadata('language_info');
    expect(model.metadata).toEqual({ kernelspec: NOTEBOOK.metadata.kernelspec, title: 'T' });

    const markdown = model.getCell('intro')!;
    expect(() => markdown.appendOutput({ output_type: 'stream', name: 'stdout', text: 'x' })).toThrow();
    markdown.setCellType('code');
    expect(markdown.toJSON()).toMatchObject({ cell_type: 'code', execution_count: null, outputs: [] });
    markdown.setCellType('raw');
    expect(markdown.toJSON()).toEqual({
      id: 'intro',
      cell_type: 'raw',
      source: '# Title\n\nSome *text*.',
      metadata: { tags: ['intro'] },
    });
  });

  it('tells local and remote changes apart, with what changed', async () => {
    const a = NotebookModel.fromJSON(new LoroDoc(), NOTEBOOK);
    const docB = new LoroDoc();
    docB.import(a.doc.export({ mode: 'snapshot' }));
    const b = new NotebookModel(docB);
    const eventsA: NotebookChangeEvent[] = [];
    const eventsB: NotebookChangeEvent[] = [];
    a.subscribe((event) => eventsA.push(event));
    b.subscribe((event) => eventsB.push(event));
    a.doc.subscribeLocalUpdates((update) => docB.import(update));

    a.getCell('code-1')!.spliceSource(5, 0, 'ln');
    await flush();
    expect(eventsA).toEqual([
      {
        origin: 'local',
        commitOrigin: 'notebook',
        changes: [{ type: 'source', cellId: 'code-1', delta: [{ retain: 5 }, { insert: 'ln' }] }],
      },
    ]);
    expect(eventsB).toEqual([
      {
        origin: 'remote',
        changes: [{ type: 'source', cellId: 'code-1', delta: [{ retain: 5 }, { insert: 'ln' }] }],
      },
    ]);
    expect(b.getCell('code-1')!.source).toBe('println("hello")\n1 + 1');

    eventsA.length = 0;
    eventsB.length = 0;
    a.transact(() => {
      a.insertCell({ cell_type: 'code', id: 'added', source: 'z' }, 0);
      a.deleteCell('raw-1');
      a.moveCell('err', 1);
    });
    await flush();
    expect(eventsA).toHaveLength(1);
    expect(eventsB).toHaveLength(1);
    expect(eventsB[0].origin).toBe('remote');
    expect(eventsB[0].changes).toEqual([
      { type: 'cells', inserted: ['added'], deleted: ['raw-1'], moved: ['err'] },
    ]);
    expect(b.cellIds).toEqual(a.cellIds);
    expect(b.cellIds).toEqual(['added', 'err', 'intro', 'code-1']);

    eventsB.length = 0;
    const cell = a.getCell('code-1')!;
    a.transact(() => {
      cell.executionState = 'running';
      cell.clearOutputs();
    });
    cell.appendOutput({ output_type: 'stream', name: 'stdout', text: 'x' });
    cell.appendOutput({ output_type: 'stream', name: 'stdout', text: 'y' });
    cell.setMetadata('k', 1);
    a.setMetadata('title', 'T');
    a.setState('document_id', 'd');
    await flush();
    expect(eventsB.map((event) => event.changes)).toEqual([
      [
        { type: 'cell', cellId: 'code-1', keys: ['execution_state'] },
        { type: 'outputs', cellId: 'code-1' },
      ],
      [{ type: 'outputs', cellId: 'code-1' }],
      [{ type: 'outputs', cellId: 'code-1' }],
      [{ type: 'cellMetadata', cellId: 'code-1', keys: ['k'] }],
      [{ type: 'metadata', keys: ['title'] }],
      [{ type: 'state', keys: ['document_id'] }],
    ]);
    expect(b.toJSON()).toEqual(a.toJSON());

    b.dispose();
    eventsB.length = 0;
    a.setMetadata('title', 'U');
    await flush();
    expect(eventsB).toEqual([]);
  });

  it('positions in a source follow the text they are on', () => {
    const model = NotebookModel.fromJSON(new LoroDoc(), NOTEBOOK);
    const cell = model.getCell('code-1')!;
    const cursor = cell.cursorAt(6)!;
    expect(typeof cursor).toBe('string');
    expect(cell.offsetOf(cursor)).toBe(6);
    cell.spliceSource(0, 0, '# comment\n');
    expect(cell.offsetOf(cursor)).toBe(16);
    expect(cell.offsetOf('not a cursor')).toBeNull();
  });

  it('initNotebook writes an empty root once', () => {
    const doc = new LoroDoc();
    expect(new NotebookModel(doc).isInitialized).toBe(false);
    initNotebook(doc);
    initNotebook(doc);
    doc.commit();
    expect(doc.getTree('notebook').roots()).toHaveLength(1);
    expect(new NotebookModel(doc).toJSON()).toEqual({ cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 });
  });
});

describe('two peers on a notebook room', () => {
  let server: RelayServer;

  beforeAll(async () => {
    server = await startRelayServer({
      port: 0,
      host: '127.0.0.1',
      seed: (doc, kind) => {
        if (kind === 'notebook') {
          initNotebook(doc, NOTEBOOK);
        }
      },
    });
  });

  afterAll(async () => {
    await server.close();
  });

  it('merge concurrent edits: typing in one cell, cells inserted and moved, outputs streamed', async () => {
    const roomA = joinRoom({ url: server.url, kind: 'notebook', id: 'nb', user: { id: 'a', name: 'A', color: '#111' } });
    const roomB = joinRoom({ url: server.url, kind: 'notebook', id: 'nb', user: { id: 'b', name: 'B', color: '#222' } });
    try {
      await Promise.all([roomA.whenSynced(), roomB.whenSynced()]);
      const a = new NotebookModel(roomA.doc);
      const b = new NotebookModel(roomB.doc);
      expect(a.toJSON()).toEqual(NOTEBOOK);
      expect(b.toJSON()).toEqual(NOTEBOOK);
      // The server seeded one root: neither client wrote another.
      expect(roomA.doc.getTree('notebook').roots()).toHaveLength(1);

      // Both go offline and edit the same things.
      roomA.disconnect();
      roomB.disconnect();
      a.getCell('code-1')!.spliceSource(0, 0, '# from A\n');
      b.getCell('code-1')!.spliceSource(b.getCell('code-1')!.source.length, 0, '\n# from B');
      a.insertCell({ cell_type: 'markdown', id: 'a-cell', source: 'A' }, 0);
      b.insertCell({ cell_type: 'code', id: 'b-cell', source: 'B' });
      a.moveCell('err', 1);
      b.getCell('raw-1')!.setSource('raw, edited by B');
      a.getCell('err')!.appendOutput({ output_type: 'stream', name: 'stdout', text: 'ran on A\n' });
      b.setMetadata('title', 'From B');

      const remoteOnA: NotebookChangeEvent[] = [];
      a.subscribe((event) => {
        if (event.origin === 'remote') {
          remoteOnA.push(event);
        }
      });
      roomA.connect();
      roomB.connect();
      await Promise.all([roomA.whenSynced(), roomB.whenSynced()]);
      await vi.waitFor(() => expect(a.toJSON()).toEqual(b.toJSON()));

      const merged = a.toJSON();
      expect(merged.cells.map((cell) => cell.id)).toEqual([
        'a-cell',
        'err',
        'intro',
        'code-1',
        'raw-1',
        'b-cell',
      ]);
      expect(a.getCell('code-1')!.source).toBe('# from A\nprint("hello")\n1 + 1\n# from B');
      expect(a.getCell('raw-1')!.source).toBe('raw, edited by B');
      expect(b.getCell('err')!.outputs).toEqual([
        NOTEBOOK.cells[3].outputs![0],
        { output_type: 'stream', name: 'stdout', text: 'ran on A\n' },
      ]);
      expect(merged.metadata.title).toBe('From B');
      expect(remoteOnA.length).toBeGreaterThan(0);
      expect(server.relay.getRoom('notebook', 'nb')!.doc.getTree('notebook').roots()).toHaveLength(1);

      // Live: an output streamed on A arrives on B as it grows.
      const cellA = a.getCell('code-1')!;
      cellA.clearOutputs();
      for (const chunk of ['1\n', '2\n', '3\n']) {
        cellA.appendOutput({ output_type: 'stream', name: 'stdout', text: chunk });
      }
      await vi.waitFor(() =>
        expect(b.getCell('code-1')!.outputs).toEqual([
          { output_type: 'stream', name: 'stdout', text: '1\n2\n3\n' },
        ]),
      );
    } finally {
      roomA.close();
      roomB.close();
    }
  });
});
