---
title: JupyterLab binding
sidebar_position: 5
---

# JupyterLab: `@datalayer/nbmodel/jupyter`

A JupyterLab notebook on a Loro room: a shared model JupyterLab's
`NotebookModel` and `CellModel` run on unchanged, the CodeMirror binding of a
cell with the others' carets, and the provider that keeps the notebook in its
room. It is built on the [notebook model](notebook.md) and the
[rooms](https://github.com/datalayer/loro-sync/blob/main/docs/ROOMS.md) of
`@datalayer/loro-sync`.

It needs `@jupyter/ydoc` (for its interfaces only: no Yjs document is
created), `@jupyterlab/nbformat`, `@lumino/signaling`, `@lumino/coreutils`,
`@codemirror/state` and `@codemirror/view`. They are optional peer
dependencies: a JupyterLab application already has them.

```ts
import { NotebookModel } from '@jupyterlab/notebook';
import {
  LoroNotebook,
  LoroNotebookProvider,
  jupyterServerRoom,
} from '@datalayer/nbmodel/jupyter';

const sharedModel = new LoroNotebook();
const provider = new LoroNotebookProvider({
  notebook: sharedModel,
  user: { id: 'ada', name: 'Ada', color: '#d1242f' },
  room: () => jupyterServerRoom({ baseUrl, path: 'analysis.ipynb', token }),
});
await provider.ready;                       // the notebook holds what its room holds
const model = new NotebookModel({ sharedModel });
model.readOnly = provider.readOnly;         // a viewer does not edit
```

## `LoroNotebook`

Implements `ISharedNotebook` of `@jupyter/ydoc`. Its cells are `LoroCodeCell`,
`LoroMarkdownCell` and `LoroRawCell` (`ISharedCodeCell`, `ISharedMarkdownCell`,
`ISharedRawCell`); `isLoroCell(sharedModel)` tells them from Yjs cells.

| Member | |
| --- | --- |
| `new LoroNotebook({doc?})` | On a new `LoroDoc`, or on the one given. |
| `doc`, `model` | The Loro document and the `NotebookModel` over it. |
| `cells`, `getCell`, `addCell`, `insertCell(s)`, `moveCell(s)`, `deleteCell`, `deleteCellRange` | A move writes the cell's place, not its content. A moved cell is told as a delete and an insert of a new wrapper, as JupyterLab expects. |
| `metadata`, `getMetadata`, `setMetadata`, `updateMetadata`, `deleteMetadata` | Only the keys that differ are written. |
| `nbformat`, `nbformat_minor`, `getState`, `setState` | `document_id` is in the state: what a server-side execution names the room by. |
| `getSource`, `setSource`, `toJSON`, `fromJSON` | nbformat. |
| `changed`, `metadataChanged`, `disposed` | The same change shapes as `YNotebook`: `cellsChange`, `metadataChange`, `nbformatChanged`, `stateChange`. |
| `transact(fn, undoable = true, origin?)` | One commit: one update sent, one change told. |
| `undo()`, `redo()`, `canUndo()`, `canRedo()`, `clearUndoHistory()`, `undoManager` | Local changes only: what others and the server write is never undone. |
| `awareness` | A Yjs-awareness-shaped view of the room's presence, for JupyterLab code that reads `awareness.getStates()`. |
| `presence`, `cellPresence`, `setPresence(presence)` | The room's presence; `cellPresence.collaboratorsIn(cellId)` and `subscribe(cellId, fn)` tell one cell's collaborators. The provider sets it. |
| `suspend()`, `resume()` | Stop following the document, then read it once: the provider does it around the first load. |

A cell has what `YCodeCell`, `YMarkdownCell` and `YRawCell` have: `getSource`,
`setSource`, `updateSource(start, end, text)`, metadata, `execution_count`,
`executionState`, `getOutputs`, `setOutputs`, `updateOutputs`, `clearOutputs`,
`appendStreamOutput`, `removeStreamOutput`, attachments, and a `changed`
signal with `sourceChange` (a text delta), `outputsChange`,
`streamOutputChange`, `executionCountChange`, `executionStateChange`,
`metadataChange` and `attachmentsChange`.

What differs from the Yjs models:

- Undo is the notebook's: `disableDocumentWideUndoRedo` is `false` and a
  cell's `undo()` is the notebook's. A Loro undo manager is scoped to a
  document, not to one text.
- `dirty` is local. The server saves the room; an edit does not set it.
- There is no `ydoc`, `ysource` or `ymodel`: an extension that reads them
  must check `isLoroCell` first.

## The CodeMirror binding

```ts
import { loroBinding, loroCursors, loroCollaboration } from '@datalayer/nbmodel/jupyter';
```

| Extension | |
| --- | --- |
| `loroBinding(cell)` | What is typed is written to the cell's text as splices, in one commit per editor transaction. What the room changes is dispatched to the editor as CodeMirror changes, marked `Transaction.remote` and kept out of the editor's history. Nothing is echoed. An undo restores the selection it was made with. |
| `loroCursors(cell)` | Publishes the local selection as Loro cursors (they stay on their character while others edit), throttled by the room's presence. Draws the others' carets with their name and color, and their selections. Only the editors of the cell a collaborator is in are redrawn. |
| `loroCollaboration(cell)` | Both. |

A change made while composing (IME) is written like any other; a remote change
never moves the local caret or the composition.

### In place of the Y binding

JupyterLab binds an editor to its shared model with one editor extension,
named `shared-model-binding`, that the plugin
`@jupyterlab/codemirror-extension:binding` registers with
`ybinding({ytext: sharedModel.ysource, undoManager})`. A Loro cell has no
`ysource`. An application registers the same name with a factory that
chooses by the cell:

```ts
import { ybinding } from '@jupyterlab/codemirror';
import { isLoroCell, loroBinding, loroCursors } from '@datalayer/nbmodel/jupyter';

extensions.addExtension({
  name: 'shared-model-binding',
  factory: ({ model }) => {
    const sharedModel = model.sharedModel;
    return EditorExtensionRegistry.createImmutableExtension(
      isLoroCell(sharedModel)
        ? loroBinding(sharedModel)
        : ybinding({ ytext: sharedModel.ysource, undoManager: sharedModel.undoManager ?? undefined }),
    );
  },
});
extensions.addExtension({
  name: 'loro-remote-cursors',
  factory: ({ model }) =>
    isLoroCell(model.sharedModel)
      ? EditorExtensionRegistry.createImmutableExtension(loroCursors(model.sharedModel))
      : null,
});
```

A registry refuses a name twice: in JupyterLab the labextension of
`jupyter-server-nbmodel` disables `@jupyterlab/codemirror-extension:binding`
and registers this factory; `@datalayer/jupyter-react` owns its registry and
registers it directly. The Yjs cursors extension (`remote-user-cursors` of
`@jupyter/collaboration-extension`) reads `ysource` and must not run on a Loro
cell.

## `LoroNotebookProvider`

| Member | |
| --- | --- |
| `new LoroNotebookProvider({notebook, room, user, connect?, join?})` | `room`: a `NotebookRoomAddress` (`{url, id, token?, readOnly?}`: the room is at `<url>/notebook/<id>`) or a resolver that returns one. `join`: the room's options (flush, presence throttle, reconnection delays). |
| `ready: Promise<void>` | Resolves when the notebook holds what the room holds; rejects when the room cannot be found or joined. |
| `status`, `synced`, `readOnly`, `error`, `room` | `readOnly` is what the server's welcome says: `view` access. |
| `on('status' \| 'synced' \| 'readOnly' \| 'error', fn): () => void` | |
| `connect()`, `dispose()` | The room reconnects by itself. `dispose()` withdraws the presence and closes; the notebook keeps what it holds. |

The first load is one snapshot, imported while the notebook is suspended and
read once: the notebook tells one change for all its cells.

Where the room is:

| | |
| --- | --- |
| `jupyterServerRoom({baseUrl, path, token?, wsUrl?, fetch?})` | A Jupyter server with `jupyter-server-nbmodel` and its Loro backend: `PUT /api/loro/session/{path}` answers the room, at `/api/loro/ws/notebook/{roomId}`. |
| `roomOfDoor(answer, {id, origin, token?})` | The room a door answered: `{endpoint, kind, token, access}`. `access: 'view'` makes it read-only. |
| `doorRoom({doorUrl, id, fetchDoor})` | A resolver that asks a door when the provider connects, and again for a token at each reconnection. |

## Speed

Measured by `__tests__/jupyter-notebook.test.ts` and
`jupyter-provider.test.ts` on a 1,000-cell notebook (272 KiB snapshot):

| | |
| --- | --- |
| Open, from the snapshot | 24 ms (160 ms when the document is followed change by change, hence `suspend()`) |
| Open through the provider and a local relay | 26 ms, 3 frames sent, 4 received: nothing per cell |
| A keystroke, with its import by a peer | 0.2 ms, 95 bytes, one frame |
| Insert, move, delete a cell | 5 ms, 3 ms, 2 ms |

A remote change patches the cells it names: the `cells` array is the same
array, the other cells' wrappers are the same objects, and a stream output
grows in place (`streamOutputChange`).
