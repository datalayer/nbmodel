# Changelog

## 2.1.0

Python `NotebookModel`: an edit no longer reads the whole notebook to find
its cell.

- The model keeps the list of its cells (and, once a cell was asked for by
  its id, the ids) and checks on every use that the document is where the
  list was read: the count of its operations and of those of its open
  transaction. Its own edits keep the list; an import, an edit made on the
  document directly or by another model, a checkout, have it read again.
  Before, every method listed the children of the root (and, for an id, read
  the id of every cell): deleting a cell of a notebook of 350 cells took
  13 µs, now 5 µs.
- One commit call per edit (`commit_with(origin=...)`) in place of two.
- New: `cell_id(index)`, `cell_source_length(ref)` (the length without
  reading the text).
- Unchanged: the schema, what is written to the document, the TypeScript
  model.

## 2.0.0

NbModel is the notebook mapping layer, and only that: nbformat to and from a
Loro document, with no sync of its own. loro-sync now depends on NbModel,
not the other way round. Breaking.

- No dependency on `loro-sync` (Python) nor on `@datalayer/loro-sync`
  (npm): the packages need `loro` and `loro-crdt` only.
- Moved to loro-sync 2.0.0, with everything that knows about rooms:
  `NotebookHandler` (now `loro_sync.kinds.notebook.NotebookHandler`), and
  from `@datalayer/nbmodel/jupyter` `LoroNotebookProvider`,
  `jupyterServerRoom`, `doorRoom`, `roomOfDoor` and their types (now in
  `@datalayer/loro-sync/jupyter`).
- `LoroNotebook.setPresence` takes a `NotebookPresence`: the shape of the
  presence it reads and writes, declared here. The presence of a loro-sync
  notebook room has it. New type exports from `@datalayer/nbmodel/jupyter`:
  `NotebookPresence`, `NotebookPresenceState`, `NotebookSelection`,
  `NotebookCollaborator`, `NotebookPeer`, `PresenceEvent`, `PresenceUser`.
- Unchanged: the schema, `NotebookModel` in Python and TypeScript,
  `LoroNotebook`, its cells and the CodeMirror binding.

## 1.0.0

The notebook model on Loro, declared stable: the schema, the Python and
TypeScript models and the Jupyter binding of 0.1.1, unchanged.

## 0.1.1

The first published release (0.1.0 was tagged and not published). Requires
loro-sync 1.1.2, where presence is safe once a room is closed.

## 0.1.0

NbModel becomes the notebook model on Loro. The former JupyterLab extension
and its Yjs document are removed: nothing of 0.0.x is kept.

- Python `nbmodel`: `NotebookModel` (cells, sources, metadata, outputs,
  execution state, nbformat both ways with `as_dict` and `from_dict`,
  `observe`), `NotebookHandler` (the room handler of the notebook kind for a
  `loro_sync` room server), `new_cell`, `empty_notebook`, `new_cell_id` and
  the schema's names.
- npm `@datalayer/nbmodel`: `NotebookModel`, `NotebookCell`, `initNotebook`
  and the schema's names.
- npm `@datalayer/nbmodel/jupyter`: `LoroNotebook` (JupyterLab's
  `ISharedNotebook`) and its cells, the CodeMirror binding (`loroBinding`,
  `loroCursors`, `loroCollaboration`), `LoroNotebookProvider` and the room
  resolvers (`jupyterServerRoom`, `doorRoom`, `roomOfDoor`), `LoroAwareness`,
  `CellPresence`.
- Depends on `loro-sync>=1.1.0` and `@datalayer/loro-sync` `^1.1.0` for the
  rooms, where this code comes from.
- One version for both packages, read from `package.json`; a tag `vX.Y.Z`
  publishes them to PyPI and npm through trusted publishing.
