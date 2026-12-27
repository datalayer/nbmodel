/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

// @vitest-environment jsdom

import { EditorSelection, EditorState, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { LoroDoc } from 'loro-crdt';
import { afterEach, describe, expect, it } from 'vitest';
import { Presence, type NotebookSelection } from '@datalayer/loro-sync';
import { LoroNotebook, loroBinding, loroCollaboration, type LoroCell } from '../src/jupyter';
import { NotebookModel } from '../src/notebook';

const views: EditorView[] = [];
const presences: Presence<NotebookSelection>[] = [];

afterEach(() => {
  while (views.length > 0) {
    views.pop()!.destroy();
  }
  while (presences.length > 0) {
    presences.pop()!.destroy();
  }
  document.body.innerHTML = '';
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function link(a: LoroDoc, b: LoroDoc): void {
  a.subscribeLocalUpdates((bytes) => b.import(bytes));
  b.subscribeLocalUpdates((bytes) => a.import(bytes));
}

/** Two notebooks of one room, each with its presence relayed to the other. */
function room(source = 'print("hello")') {
  const server = new LoroDoc();
  NotebookModel.fromJSON(server, {
    cells: [
      { id: 'one', cell_type: 'code', source, metadata: {} },
      { id: 'two', cell_type: 'code', source: 'second', metadata: {} },
    ],
  });
  const snapshot = server.export({ mode: 'snapshot' });
  const docA = new LoroDoc();
  const docB = new LoroDoc();
  docA.import(snapshot);
  docB.import(snapshot);
  link(docA, docB);
  const a = new LoroNotebook({ doc: docA, undoMergeIntervalMs: 0 });
  const b = new LoroNotebook({ doc: docB, undoMergeIntervalMs: 0 });
  const presenceA = new Presence<NotebookSelection>({
    peerId: docA.peerIdStr,
    user: { id: 'ada', name: 'Ada Lovelace', color: '#d1242f' },
    kind: 'notebook',
    throttleMs: 0,
  });
  const presenceB = new Presence<NotebookSelection>({
    peerId: docB.peerIdStr,
    user: { id: 'bob', name: 'Bob', color: '#0969da' },
    kind: 'notebook',
    throttleMs: 0,
  });
  presenceA.onLocalUpdate((bytes) => presenceB.apply(bytes));
  presenceB.onLocalUpdate((bytes) => presenceA.apply(bytes));
  presences.push(presenceA, presenceB);
  a.setPresence(presenceA);
  b.setPresence(presenceB);
  return { a, b, presenceA, presenceB };
}

function editor(cell: LoroCell, extension = loroCollaboration(cell)): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({ doc: cell.getSource(), extensions: [extension] }),
    parent,
  });
  views.push(view);
  return view;
}

const text = (view: EditorView) => view.state.doc.toString();

describe('the CodeMirror binding of a Loro cell', () => {
  it('writes what is typed as splices and applies what the room changes, without echo', () => {
    const { a, b } = room();
    const viewA = editor(a.cells[0]);
    const viewB = editor(b.cells[0]);
    const updates: Uint8Array[] = [];
    a.doc.subscribeLocalUpdates((bytes) => updates.push(bytes));
    let transactionsB = 0;
    const countB = editor(b.cells[0], [
      loroBinding(b.cells[0]),
      EditorView.updateListener.of((update) => {
        transactionsB += update.transactions.length;
      }),
    ]);

    viewA.dispatch({ changes: { from: 7, to: 12, insert: 'world' }, userEvent: 'input.type' });
    expect(a.cells[0].getSource()).toBe('print("world")');
    expect(b.cells[0].getSource()).toBe('print("world")');
    expect(text(viewB)).toBe('print("world")');
    expect(text(countB)).toBe('print("world")');
    // One commit for the keystroke, of a few bytes: not the document.
    expect(updates).toHaveLength(1);
    expect(updates[0].length).toBeLessThan(200);
    // The remote change reached the other editor once and was not written back.
    expect(transactionsB).toBe(1);

    // Several changes in one transaction, positions shifting.
    viewB.dispatch({
      changes: [
        { from: 0, insert: '# ' },
        { from: 5, to: 6, insert: '[' },
        { from: 14, insert: '\n' },
      ],
    });
    expect(text(viewB)).toBe('# print["world")\n');
    expect(text(viewA)).toBe('# print["world")\n');
    expect(a.cells[0].getSource()).toBe('# print["world")\n');
    expect(updates).toHaveLength(1);
  });

  it('two editors typing at once converge', () => {
    const server = new LoroDoc();
    NotebookModel.fromJSON(server, { cells: [{ id: 'one', cell_type: 'code', source: 'abc', metadata: {} }] });
    const snapshot = server.export({ mode: 'snapshot' });
    const docA = new LoroDoc();
    const docB = new LoroDoc();
    docA.import(snapshot);
    docB.import(snapshot);
    const a = new LoroNotebook({ doc: docA });
    const b = new LoroNotebook({ doc: docB });
    const viewA = editor(a.cells[0], loroBinding(a.cells[0]));
    const viewB = editor(b.cells[0], loroBinding(b.cells[0]));
    // Offline from each other.
    for (const char of 'XYZ') {
      viewA.dispatch({ changes: { from: viewA.state.doc.length, insert: char } });
    }
    viewB.dispatch({ changes: { from: 0, to: 1, insert: '12' } });
    viewB.dispatch({ changes: { from: 0, insert: '0' } });
    const fromA = docA.export({ mode: 'update', from: docB.oplogVersion() });
    const fromB = docB.export({ mode: 'update', from: docA.oplogVersion() });
    docA.import(fromB);
    docB.import(fromA);
    expect(text(viewA)).toBe('012bcXYZ');
    expect(text(viewB)).toBe('012bcXYZ');
    expect(a.cells[0].getSource()).toBe('012bcXYZ');
  });

  it('a remote change leaves the caret and the composition of the local editor alone', () => {
    const { a, b } = room('hello world');
    const viewA = editor(a.cells[0]);
    const viewB = editor(b.cells[0]);
    viewA.dispatch({ selection: EditorSelection.cursor(8) });
    // A composition (IME) in progress in A: its text reaches the room as it is composed.
    viewA.dispatch({
      changes: { from: 8, insert: 'に' },
      selection: EditorSelection.cursor(9),
      userEvent: 'input.type.compose',
    });
    expect(b.cells[0].getSource()).toBe('hello woにrld');
    // B types before it meanwhile: A's caret follows its character, A's document is patched, not replaced.
    let remote: Transaction | undefined;
    const spy = editor(a.cells[0], [
      loroBinding(a.cells[0]),
      EditorView.updateListener.of((update) => {
        remote = update.transactions[0];
      }),
    ]);
    viewB.dispatch({ changes: { from: 0, insert: '>> ' } });
    expect(text(viewA)).toBe('>> hello woにrld');
    expect(viewA.state.selection.main.head).toBe(12);
    expect(text(spy)).toBe('>> hello woにrld');
    expect(remote!.annotation(Transaction.remote)).toBe(true);
    expect(remote!.annotation(Transaction.addToHistory)).toBe(false);
    let changed = 0;
    remote!.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
      changed += to - from + inserted.length;
    });
    expect(changed).toBe(3);
    viewA.dispatch({
      changes: { from: 11, to: 12, insert: '日本' },
      selection: EditorSelection.cursor(13),
      userEvent: 'input.type.compose',
    });
    expect(text(viewB)).toBe('>> hello wo日本rld');
  });

  it('applies what the model writes: setSource, an undo, the other view of the same cell', () => {
    const { a, b } = room('abc');
    const first = editor(a.cells[0]);
    const second = editor(a.cells[0]);
    const viewB = editor(b.cells[0]);
    first.dispatch({ changes: { from: 3, insert: 'def' } });
    expect(text(second)).toBe('abcdef');
    a.cells[0].setSource('abcXdef');
    expect(text(first)).toBe('abcXdef');
    expect(text(viewB)).toBe('abcXdef');
    viewB.dispatch({ changes: { from: 0, insert: 'B' } });
    // Undo in A: its own two edits go, B's stays.
    expect(a.undo()).toBe(true);
    expect(text(first)).toBe('Babcdef');
    expect(a.undo()).toBe(true);
    expect(text(first)).toBe('Babc');
    expect(text(second)).toBe('Babc');
    expect(text(viewB)).toBe('Babc');
    expect(a.redo()).toBe(true);
    expect(text(viewB)).toBe('Babcdef');
  });

  it('an editor created with another document is given the cell’s source', async () => {
    const { a } = room('abc');
    const parent = document.createElement('div');
    const view = new EditorView({
      state: EditorState.create({ doc: 'other', extensions: [loroBinding(a.cells[0])] }),
      parent,
    });
    views.push(view);
    await tick();
    expect(text(view)).toBe('abc');
    expect(a.cells[0].getSource()).toBe('abc');
    view.dispatch({ changes: { from: 3, insert: 'd' } });
    expect(a.cells[0].getSource()).toBe('abcd');
  });

  it('stops following the cell when the editor is destroyed', () => {
    const { a, b } = room('abc');
    const viewA = editor(a.cells[0]);
    views.splice(views.indexOf(viewA), 1);
    viewA.destroy();
    expect(() => b.cells[0].updateSource(0, 0, 'x')).not.toThrow();
    expect(a.cells[0].getSource()).toBe('xabc');
  });
});

describe('remote carets and selections', () => {
  const carets = (view: EditorView) =>
    Array.from(view.dom.querySelectorAll('.cm-loroCaret')).map((caret) => ({
      name: caret.querySelector('.cm-loroCaretLabel')!.textContent,
      color: (caret as HTMLElement).style.borderLeftColor,
      before: view.state.sliceDoc(0, view.posAtDOM(caret)),
    }));
  const selections = (view: EditorView) =>
    Array.from(view.dom.querySelectorAll('.cm-loroSelection')).map((mark) => mark.textContent);

  it('shows the other’s caret with its name and color, and its selection', async () => {
    const { a, b, presenceA } = room('print("hello")');
    const viewA = editor(a.cells[0]);
    const viewB = editor(b.cells[0]);
    const other = editor(b.cells[1]);
    viewA.focus();
    viewA.dispatch({ selection: EditorSelection.cursor(5) });
    await tick();
    expect(presenceA.local()!.selection!.cell).toBe('one');
    expect(carets(viewB)).toEqual([{ name: 'Ada Lovelace', color: 'rgb(209, 36, 47)', before: 'print' }]);
    expect(selections(viewB)).toEqual([]);
    // Not in the other cells' editors, nor in its own.
    expect(carets(other)).toEqual([]);
    expect(carets(viewA)).toEqual([]);

    viewA.dispatch({ selection: EditorSelection.range(7, 12) });
    await tick();
    expect(selections(viewB)).toEqual(['hello']);
    expect(carets(viewB)).toHaveLength(1);

    // The caret stays on its character while B types before it.
    viewB.dispatch({ changes: { from: 0, insert: '# ' } });
    expect(selections(viewB)).toEqual(['hello']);
    viewA.dispatch({ selection: EditorSelection.cursor(viewA.state.doc.length) });
    await tick();
    expect(carets(viewB)).toEqual([{ name: 'Ada Lovelace', color: 'rgb(209, 36, 47)', before: '# print("hello")' }]);
  });

  it('follows the other to another cell and away', async () => {
    const { a, b, presenceA } = room();
    const oneA = editor(a.cells[0]);
    const twoA = editor(a.cells[1]);
    const oneB = editor(b.cells[0]);
    const twoB = editor(b.cells[1]);
    let redraws = 0;
    b.cellPresence.subscribe('two', () => redraws++);
    oneA.focus();
    oneA.dispatch({ selection: EditorSelection.cursor(2) });
    await tick();
    expect(carets(oneB)).toHaveLength(1);
    // Only the editors of the cell concerned are told.
    expect(redraws).toBe(0);
    twoA.focus();
    twoA.dispatch({ selection: EditorSelection.cursor(3) });
    await tick();
    expect(carets(oneB)).toEqual([]);
    expect(carets(twoB)).toEqual([{ name: 'Ada Lovelace', color: 'rgb(209, 36, 47)', before: 'sec' }]);
    // Leaving the editor: still in the cell for the others, without a caret.
    twoA.contentDOM.blur();
    // CodeMirror tells a focus change a moment after the DOM event.
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(presenceA.local()).toMatchObject({ selection: { cell: 'two' }, focused: false });
    expect(carets(twoB)).toEqual([]);
    expect(b.cellPresence.collaboratorsIn('two').map((peer) => peer.name)).toEqual(['Ada Lovelace']);
    // Leaving the room.
    presenceA.leave();
    await tick();
    expect(b.cellPresence.collaboratorsIn('two')).toEqual([]);
  });

  it('the awareness adapter says who is here', async () => {
    const { a, b } = room();
    const changes: unknown[] = [];
    b.awareness.on('change', (change: unknown) => changes.push(change));
    const view = editor(a.cells[0]);
    view.focus();
    view.dispatch({ selection: EditorSelection.cursor(1) });
    await tick();
    const states = Array.from(b.awareness.getStates().values()) as Array<{ user: { display_name: string } }>;
    expect(states.map((state) => state.user.display_name).sort()).toEqual(['Ada Lovelace', 'Bob']);
    expect(changes.length).toBeGreaterThan(0);
    // JupyterLab names the local user through the awareness: it is what the others see.
    b.awareness.setLocalStateField('user', {
      username: 'bob',
      name: 'Robert',
      display_name: 'Robert',
      initials: 'R',
      color: '#1a7f37',
    });
    const viewB = editor(b.cells[0]);
    viewB.focus();
    viewB.dispatch({ selection: EditorSelection.cursor(0) });
    await tick();
    expect(carets(view)).toEqual([{ name: 'Robert', color: 'rgb(26, 127, 55)', before: '' }]);
  });
});
