/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { LoroDoc, LoroList, LoroMap, LoroText } from 'loro-crdt';
import { describe, expect, it, vi } from 'vitest';
import {
  NotebookModel,
  initNotebook,
  type NotebookChangeEvent,
  type NotebookJSON,
} from '../src/notebook';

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

/* Cells inserted at the same place at the same time */

const EMPTY: NotebookJSON = { cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 };

/** A notebook of code cells with these ids. */
function notebookOf(...cellIds: string[]): NotebookModel {
  return NotebookModel.fromJSON(new LoroDoc(), {
    ...EMPTY,
    cells: cellIds.map((id) => ({ id, cell_type: 'code' as const, source: id, metadata: {} })),
  });
}

/** `count` models on replicas of the notebook of `model`, itself the first. */
function replicasOf(model: NotebookModel, count: number): NotebookModel[] {
  const models = [model];
  for (let number = 1; number < count; number++) {
    const doc = new LoroDoc();
    doc.import(model.doc.export({ mode: 'snapshot' }));
    models.push(new NotebookModel(doc));
  }
  return models;
}

/** Every replica gets what the others hold and it does not. Returns the cell ids they then all have. */
async function merge(...models: NotebookModel[]): Promise<string[]> {
  for (const source of models) {
    for (const target of models) {
      if (target !== source) {
        target.doc.import(source.doc.export({ mode: 'update', from: target.doc.oplogVersion() }));
      }
    }
  }
  await flush();
  const cellIds = models[0].cellIds;
  for (const other of models.slice(1)) {
    expect(other.cellIds).toEqual(cellIds);
  }
  return cellIds;
}

/** The fractional index of every cell, by cell id, read from the document. */
function places(model: NotebookModel): Record<string, string | undefined> {
  const root = model.doc.getTree('notebook').roots()[0];
  const found: Record<string, string | undefined> = {};
  for (const node of root.children() ?? []) {
    found[node.data.get('id') as string] = node.fractionalIndex();
  }
  return found;
}

/**
 * Replicas of a notebook `first, last`: `others` that did nothing, then
 * `count` that each inserted a cell at 1 at the same time. Those cells hold
 * the same fractional index. Returns the replicas and the ids of those
 * cells, in order.
 */
async function twins(count: number, others = 0): Promise<{ models: NotebookModel[]; twinIds: string[] }> {
  const models = replicasOf(notebookOf('first', 'last'), others + count);
  const inserted = models.slice(others).map((model, number) => {
    return model.insertCell({ cell_type: 'code', id: `twin-${number}`, source: '' }, 1).id;
  });
  const cellIds = await merge(...models);
  const twinIds = cellIds.slice(1, 1 + count);
  expect([...twinIds].sort()).toEqual(inserted.sort());
  const found = places(models[0]);
  expect(new Set(twinIds.map((id) => found[id])).size).toBe(1);
  return { models, twinIds };
}

/** The same numbers on every run. */
function randomOf(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
}

describe('cells inserted at the same place at the same time', () => {
  it('a deleted cell stays deleted when a cell is inserted next to it', async () => {
    // Loro alone re-indexes the second of the two to make room, which is a
    // move, and that move brings the cell back when it is the deleted one.
    for (const doomed of [0, 1]) {
      for (const inserter of [1, 2]) {
        const { models, twinIds } = await twins(2, 1);
        models[0].deleteCell(twinIds[doomed]);
        expect(models[0].cellIds).not.toContain(twinIds[doomed]);
        models[inserter].insertCell({ cell_type: 'code', id: 'new', source: 'between the two' }, 2);
        const cellIds = await merge(...models);
        expect(cellIds).not.toContain(twinIds[doomed]);
        expect(cellIds).toHaveLength(4);
        expect([cellIds[0], cellIds[3]]).toEqual(['first', 'last']);
        expect(cellIds.slice(1, 3).sort()).toEqual(['new', twinIds[1 - doomed]].sort());
      }
    }
  });

  it('a deleted cell stays deleted when a cell is moved next to it', async () => {
    for (const doomed of [0, 1]) {
      for (const moved of ['first', 'last']) {
        const { models, twinIds } = await twins(2);
        models[0].deleteCell(twinIds[doomed]);
        // Between the two: the place of the second of them, the moved cell left out.
        models[1].moveCell(moved, moved === 'first' ? 1 : 2);
        const cellIds = await merge(...models);
        expect(cellIds).not.toContain(twinIds[doomed]);
        expect([...cellIds].sort()).toEqual(['first', 'last', twinIds[1 - doomed]].sort());
      }
    }
  });

  it('an insert or a move writes the place of one cell only', async () => {
    const random = randomOf(11);
    const { models } = await twins(5);
    const writer = models[0];
    for (let step = 0; step < 120; step++) {
      const before = places(writer);
      const count = writer.length;
      let touched: string;
      if (random(2) === 0) {
        touched = writer.insertCell({ cell_type: 'code', id: `n${step}`, source: '' }, random(count + 1)).id;
      } else {
        touched = writer.cellIds[random(count)];
        writer.moveCell(touched, random(count));
      }
      const after = places(writer);
      delete after[touched];
      delete before[touched];
      expect(after).toEqual(before);
      expect(writer.cellIds).toEqual(Object.keys(places(writer)));
    }
    expect(await merge(...models)).toEqual(writer.cellIds);
  });

  it('a cell aimed between cells of one index goes beside them', async () => {
    const { models, twinIds } = await twins(4);
    const writer = models[0];
    const add = (id: string, index: number) => writer.insertCell({ cell_type: 'code', id, source: '' }, index);
    expect(writer.cellIds).toEqual(['first', ...twinIds, 'last']);
    // An insert goes to the nearer end; after the last when both are as near.
    add('near-start', 2);
    expect(writer.cellIds).toEqual(['first', 'near-start', ...twinIds, 'last']);
    add('near-end', 5);
    expect(writer.cellIds).toEqual(['first', 'near-start', ...twinIds, 'near-end', 'last']);
    add('middle', 4);
    expect(writer.cellIds).toEqual(['first', 'near-start', ...twinIds, 'middle', 'near-end', 'last']);
    // A move goes past them, in its direction: one step up or down always moves the cell.
    writer.moveCell('middle', 5);
    expect(writer.cellIds).toEqual(['first', 'near-start', 'middle', ...twinIds, 'near-end', 'last']);
    writer.moveCell('middle', 3);
    expect(writer.cellIds).toEqual(['first', 'near-start', ...twinIds, 'middle', 'near-end', 'last']);
    writer.moveCell('first', 3);
    expect(writer.cellIds).toEqual(['near-start', ...twinIds, 'first', 'middle', 'near-end', 'last']);
    expect(await merge(...models)).toEqual(writer.cellIds);
    // A cell of them that moves gets an index of its own: the place beside it is then exact.
    writer.moveCell(twinIds[2], 1);
    expect(writer.cellIds.slice(0, 5)).toEqual(['near-start', twinIds[2], twinIds[0], twinIds[1], twinIds[3]]);
    add('exact', 2);
    expect(writer.cellIds.slice(0, 4)).toEqual(['near-start', twinIds[2], 'exact', twinIds[0]]);
    expect(await merge(...models)).toEqual(writer.cellIds);
  });

  it('the cells are read again when the document has them elsewhere', async () => {
    // What an edit made on the document without the model leaves, until its
    // event is told: the model still has the cells as they were.
    const { models, twinIds } = await twins(2);
    const [writer, other] = models;
    const before = writer.cellIds;
    const tree = writer.doc.getTree('notebook');
    const root = tree.roots()[0];
    tree.delete(root.children()![0].id);
    expect(writer.cellIds).toEqual(before);
    writer.insertCell({ cell_type: 'code', id: 'new', source: '' }, 1);
    expect(writer.cellIds).toEqual([...twinIds, 'new', 'last']);
    expect(places(writer)[twinIds[1]]).toBe(places(other)[twinIds[1]]);
    expect(await merge(...models)).toEqual([...twinIds, 'new', 'last']);
  });

  it('many replicas insert, delete and move at the same places', async () => {
    // A cell is deleted by one replica and, in that round, moved by none: a
    // move of the deleted cell itself may bring it back, by design.
    for (const seed of [1, 2, 3]) {
      const random = randomOf(seed);
      const models = replicasOf(notebookOf('s0', 's1', 's2', 's3', 's4', 's5'), 12);
      const alive = new Set(models[0].cellIds);
      for (let round = 0; round < 25; round++) {
        const cellIds = models[0].cellIds;
        const hot = random(cellIds.length + 1);
        const doomed: string[] = [];
        while (doomed.length < Math.min(3, cellIds.length - 2)) {
          const id = cellIds[random(cellIds.length)];
          if (!doomed.includes(id)) {
            doomed.push(id);
          }
        }
        const movable = cellIds.filter((id) => !doomed.includes(id));
        const deleted = [...doomed];
        models.forEach((model, number) => {
          let kind = ['insert', 'insert', 'insert', 'delete', 'move'][random(5)];
          if (kind === 'delete') {
            const id = deleted.pop();
            if (id !== undefined) {
              model.deleteCell(id);
              alive.delete(id);
              return;
            }
            kind = 'insert';
          }
          const at = Math.max(0, hot + random(3) - 1);
          if (kind === 'move') {
            model.moveCell(movable[random(movable.length)], at);
          } else {
            const id = `r${round}-${number}`;
            model.insertCell({ cell_type: 'code', id, source: '' }, at);
            alive.add(id);
          }
        });
        const merged = await merge(...models);
        expect(new Set(merged).size).toBe(merged.length);
        expect([...merged].sort()).toEqual([...alive].sort());
      }
    }
  });
});
