---
title: Notebook model (TypeScript)
sidebar_position: 4
---

# The notebook model: `@datalayer/nbmodel`

A notebook model over the `notebook` tree of a Loro document (see
[Schema](schema.md)). It imports neither React nor Lexical, and nothing
that syncs: a JupyterLab shared model and a React notebook bind to it, and
the document is whatever the host gives it. In a room of
`@datalayer/loro-sync`, it is the room's (`room.doc`).

```ts
import { LoroDoc } from 'loro-crdt';
import { NotebookModel } from '@datalayer/nbmodel';

const notebook = NotebookModel.fromJSON(new LoroDoc(), nbformatJSON);
// In a room of @datalayer/loro-sync: new NotebookModel(room.doc)

const cell = notebook.insertCell({ cell_type: 'code', source: 'print(1)' });
cell.spliceSource(6, 1, '2');                 // one editor change, one small update
cell.executionState = 'running';
cell.appendOutput({ output_type: 'stream', name: 'stdout', text: '2\n' });

notebook.subscribe(({ origin, changes }) => {
  // origin: 'local' | 'remote'
});
```

## `NotebookModel`

| Member | |
| --- | --- |
| `new NotebookModel(doc, {origin?})` | `origin` is given to the model's commits. Default `notebook`. |
| `NotebookModel.fromJSON(doc, nbformat)` | Write a notebook into a document. |
| `cells: NotebookCell[]` | In order. The same array until cells are inserted, deleted or moved. |
| `length`, `cellIds`, `getCell(id)`, `cellAt(index)`, `indexOf(id)` | |
| `insertCell(cell, index?)` | `cell`: `{cell_type, id?, source?, metadata?, execution_count?, outputs?, attachments?}`. At the end when `index` is omitted. Between two cells inserted at the same place at the same time, the cell goes beside them: see [the order of the cells](./schema.md#the-order-of-the-cells). |
| `deleteCell(id)`, `moveCell(id, toIndex)` | A move writes the cell's place, not its content, and the place of no other cell. |
| `metadata`, `setMetadata(key, value)`, `deleteMetadata(key)` | |
| `nbformat`, `nbformatMinor` | |
| `getState(key)`, `setState(key, value)` | The root `state` map. |
| `toJSON()` | nbformat: `{cells, metadata, nbformat, nbformat_minor}`. `execution_state` is not exported. |
| `fromJSON(nbformat)` | Replace the notebook, in one commit. |
| `transact(fn)` | Group changes into one commit: one update sent, one event told. Every method already runs in one. |
| `subscribe(listener): () => void` | See [Changes](#changes). |
| `isInitialized` | The room holds a notebook root. A new room gets one from the server. |
| `dispose()` | Stop listening. The document is left as it is. |

`initNotebook(doc, nbformat?)` writes an empty root when there is none: what
a server does for a new room.

## `NotebookCell`

| Member | |
| --- | --- |
| `id`, `treeId`, `cellType`, `isDeleted` | |
| `source: string` | |
| `sourceText: LoroText` | For a binding that applies its own operations inside `model.transact`. |
| `spliceSource(index, deleteCount, insert?)` | One editor change. |
| `applySourceDelta(delta)` | `[{retain}, {insert}, {delete}]`, as an editor transaction gives. |
| `setSource(text)` | Only the difference with the current source is written. |
| `cursorAt(offset): string \| null`, `offsetOf(cursor): number \| null` | A position that stays on its character while others edit: what a notebook presence selection carries. |
| `setCellType(type)` | |
| `metadata`, `setMetadata`, `deleteMetadata` | |
| `executionCount`, `executionState` | Read and write. |
| `outputs`, `outputCount` | |
| `setOutputs(outputs)`, `clearOutputs()`, `setOutput(index, output)` | |
| `appendOutput(output)` | A stream output that follows one of the same name grows it: only the new text is sent. |
| `toJSON()` | The nbformat cell. |

Indices are UTF-16 units, as in every JavaScript string. They never leave
the process: edits travel as Loro operations and presence as Loro cursors,
so nothing has to be converted for a Python peer, which counts code points.

## Changes

```ts
type NotebookChangeEvent = {
  origin: 'local' | 'remote';
  commitOrigin?: string;
  changes: NotebookChange[];
};

type NotebookChange =
  | { type: 'cells'; inserted: string[]; deleted: string[]; moved: string[] }
  | { type: 'source'; cellId: string; delta: TextDelta }
  | { type: 'outputs'; cellId: string }
  | { type: 'cell'; cellId: string; keys: string[] }       // cell_type, execution_count, execution_state, attachments
  | { type: 'cellMetadata'; cellId: string; keys: string[] }
  | { type: 'metadata'; keys: string[] }
  | { type: 'state'; keys: string[] };
```

One event per commit or import. A cell inserted in a commit is told once, in
`cells.inserted`: its content is not also told as changes to it. An editor
binding applies `source` deltas of `remote` origin to its editor and ignores
the `local` ones it produced itself.

## Presence

This package publishes no presence. A cell gives positions that a room's
presence can carry (`cursorAt`, `offsetOf`); with a room of
`@datalayer/loro-sync`:

```ts
room.presence.setLocal({
  selection: { cell: cell.id, anchor: cell.cursorAt(from) ?? undefined, focus: cell.cursorAt(to) ?? undefined },
  focused: true,
});
```
