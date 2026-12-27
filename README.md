[![Datalayer](https://images.datalayer.io/legacy/datalayer-25.svg)](https://datalayer.ai)

[![Become a Sponsor](https://img.shields.io/static/v1?label=Become%20a%20Sponsor&message=%E2%9D%A4&logo=GitHub&style=flat&color=1ABC9C)](https://github.com/sponsors/datalayer)

# 🪐 🪩 NbModel

> The Jupyter notebook mapping on Loro: nbformat to and from a Loro document. The mapping layer of loro-sync, with no sync of its own.

NbModel maps a [Jupyter notebook](https://github.com/jupyter/nbformat) to a
[Loro](https://loro.dev) document and back. It is one schema with a Python
and a TypeScript implementation that read each other's documents.

NbModel is the notebook mapping layer, and only that. It has no sync of its
own: no room, no server, no WebSocket, no token. It reads and edits the Loro
document it is given. [loro-sync](https://github.com/datalayer/loro-sync) uses it for its `notebook` kind and
does the sync: with the two together, several people, kernels and agents
edit one notebook at the same time and their changes merge.

| Package | What it holds |
| --- | --- |
| `nbmodel` (PyPI) | `NotebookModel`: a notebook in a Loro document, to and from nbformat |
| `@datalayer/nbmodel` (npm) | `NotebookModel`, with no dependency on React, JupyterLab or CodeMirror |
| `@datalayer/nbmodel/jupyter` (npm) | `LoroNotebook`, a JupyterLab shared notebook (`ISharedNotebook`) on a Loro document, and its CodeMirror binding with the others' carets |

## How it fits with the other packages

- [loro-sync](https://github.com/datalayer/loro-sync) is the sync: rooms of Loro documents, their protocol,
  a server and clients, in Python and TypeScript. It depends on NbModel for
  what is specific to notebooks, and holds everything that knows about
  rooms: the room handler of the notebook kind
  (`loro_sync.kinds.notebook.NotebookHandler`), the provider that keeps a
  `LoroNotebook` in its room (`LoroNotebookProvider` of
  `@datalayer/loro-sync/jupyter`) and the MCP tools on notebooks. NbModel
  does not depend on loro-sync.
- [jupyter-server-nbmodel](https://github.com/datalayer/jupyter-server-nbmodel)
  is a Jupyter Server extension that serves each notebook as a room, saves
  it to its `.ipynb`, and runs cells on the server, writing the outputs into
  the room. It uses NbModel on the server and in its JupyterLab extension.
- [jupyter-nbmodel-client](https://github.com/datalayer/jupyter-nbmodel-client)
  is a Python client that reads and edits a notebook on a Jupyter server. It
  works on the same rooms, with the same schema.

## Install

```bash
pip install nbmodel
```

This installs `loro` with it.

```bash
npm install @datalayer/nbmodel loro-crdt
```

`loro-crdt` is a peer dependency: an application has one copy of it, shared
between its rooms and its notebooks.
`@datalayer/nbmodel/jupyter` also needs `@jupyter/ydoc` (for its interfaces
only: no Yjs document is created), `@jupyterlab/nbformat`,
`@lumino/coreutils`, `@lumino/signaling`, `@codemirror/state` and
`@codemirror/view`. They are optional peer dependencies, which a JupyterLab
application already has.

## Python

```python
from nbmodel import NotebookModel

notebook = NotebookModel()                                # on a new LoroDoc
notebook.from_dict(nbformat_dict)                         # nbformat in
cell = notebook.add_code_cell("print('hello')")           # one commit
notebook.append_output(cell, {"output_type": "stream", "name": "stdout", "text": "hello\n"})
notebook.set_execution_count(cell, 1)
notebook.as_dict()                                        # nbformat out
```

`NotebookModel(doc)` works on any `LoroDoc`. In a room of loro-sync, that
document is the room's or a client's, and every commit is sent:

```python
from loro_sync import RoomClient
from nbmodel import NotebookModel

async with RoomClient("ws://localhost:3002", "notebook", "analysis") as client:
    notebook = NotebookModel(client.doc)
    notebook.add_code_cell("print('hello')")               # committed, so sent
```

## TypeScript

```ts
import { LoroDoc } from 'loro-crdt';
import { NotebookModel } from '@datalayer/nbmodel';

const notebook = NotebookModel.fromJSON(new LoroDoc(), nbformatJSON);

const cell = notebook.insertCell({ cell_type: 'code', source: 'print(1)' });
cell.spliceSource(6, 1, '2');                  // one editor change, one small update
notebook.subscribe(({ origin, changes }) => {
  // origin: 'local' | 'remote'
});
notebook.toJSON();                             // nbformat
```

In a room of `@datalayer/loro-sync`, the document is the room's:
`new NotebookModel(room.doc)`.

In JupyterLab, `LoroNotebook` is the shared model. It follows the Loro
document it holds; the provider of `@datalayer/loro-sync/jupyter` keeps that
document in a room:

```ts
import { NotebookModel } from '@jupyterlab/notebook';
import { LoroNotebook } from '@datalayer/nbmodel/jupyter';
import { LoroNotebookProvider, jupyterServerRoom } from '@datalayer/loro-sync/jupyter';

const sharedModel = new LoroNotebook();
const provider = new LoroNotebookProvider({
  notebook: sharedModel,
  user: { id: 'ada', name: 'Ada', color: '#d1242f' },
  room: () => jupyterServerRoom({ baseUrl, path: 'analysis.ipynb', token }),
});
await provider.ready;                          // the notebook holds what its room holds
const model = new NotebookModel({ sharedModel });
```

## Documentation

The documentation is in [`docs/docs`](https://github.com/datalayer/nbmodel/tree/main/docs/docs), a Docusaurus site:

- [Schema](https://github.com/datalayer/nbmodel/blob/main/docs/docs/schema.md): what a notebook keeps in its Loro document,
  and how it maps to nbformat.
- [Python](https://github.com/datalayer/nbmodel/blob/main/docs/docs/python.md): `NotebookModel`.
- [Notebook model](https://github.com/datalayer/nbmodel/blob/main/docs/docs/notebook.md): `@datalayer/nbmodel`.
- [JupyterLab binding](https://github.com/datalayer/nbmodel/blob/main/docs/docs/jupyter.md): `@datalayer/nbmodel/jupyter`.
- [Release](https://github.com/datalayer/nbmodel/blob/main/docs/docs/release.md).

## Develop

```bash
pip install -e ".[test]"
python -m pytest tests

npm install
npm run build:lib       # tsc, to lib/
npm run test:js         # vitest
```

## License

[BSD 3-Clause](https://github.com/datalayer/nbmodel/blob/main/LICENSE). Copyright Datalayer, Inc.
