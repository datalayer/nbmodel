# Changelog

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
