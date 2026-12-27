[![Datalayer](https://images.datalayer.io/legacy/datalayer-25.svg)](https://datalayer.ai)

[![Become a Sponsor](https://img.shields.io/static/v1?label=Become%20a%20Sponsor&message=%E2%9D%A4&logo=GitHub&style=flat&color=1ABC9C)](https://github.com/sponsors/datalayer)

# 🪐 🪩 NbModel

> The Jupyter notebook model on Loro, for real-time collaboration.

NbModel maps a [Jupyter notebook](https://github.com/jupyter/nbformat) to a
[Loro](https://loro.dev) document and back, so that several people, kernels
and agents can edit one notebook at the same time and their changes merge.
It is one schema with a Python and a TypeScript implementation that read
each other's documents.

| Package | What it holds |
| --- | --- |
| `nbmodel` (PyPI) | `NotebookModel`, and `NotebookHandler`: what a room server needs to serve notebooks |
| `@datalayer/nbmodel` (npm) | `NotebookModel`, with no dependency on React, JupyterLab or CodeMirror |
| `@datalayer/nbmodel/jupyter` (npm) | `LoroNotebook`, a JupyterLab shared notebook (`ISharedNotebook`); its CodeMirror binding with the others' carets; `LoroNotebookProvider`, which keeps a notebook in its room |

## How it fits with the other packages

- [loro-sync](https://github.com/datalayer/loro-sync) is the transport:
  rooms of Loro documents, their protocol, a server and clients, in Python
  and TypeScript. NbModel depends on it and adds what is specific to
  notebooks.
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

This installs `loro` and `loro-sync` with it.

```bash
npm install @datalayer/nbmodel @datalayer/loro-sync loro-crdt
```

`@datalayer/loro-sync` and `loro-crdt` are peer dependencies: an application
has one copy of each, shared between its rooms and its notebooks.
`@datalayer/nbmodel/jupyter` also needs `@jupyter/ydoc` (for its interfaces
only: no Yjs document is created), `@jupyterlab/nbformat`,
`@lumino/coreutils`, `@lumino/signaling`, `@codemirror/state` and
`@codemirror/view`. They are optional peer dependencies, which a JupyterLab
application already has.

## Python

A room server that serves notebooks, and a client that edits one:

```python
import asyncio

from loro_sync import RoomClient
from loro_sync.protocol import KIND_NOTEBOOK
from loro_sync.rooms import MemoryStore, RoomServer, serve_websockets
from nbmodel import NotebookHandler, NotebookModel


async def main():
    # A room server that knows the notebook kind.
    server = RoomServer(MemoryStore(), handlers={KIND_NOTEBOOK: NotebookHandler()})
    listener = await serve_websockets(server, "localhost", 3002)

    # A client of one notebook room.
    async with RoomClient("ws://localhost:3002", "notebook", "analysis") as client:
        notebook = NotebookModel(client.doc)
        cell = notebook.add_code_cell("print('hello')")      # committed, so sent
        notebook.append_output(cell, {"output_type": "stream", "name": "stdout", "text": "hello\n"})
        notebook.set_execution_count(cell, 1)
        print(notebook.as_dict())                            # nbformat

    listener.close()
    await listener.wait_closed()


asyncio.run(main())
```

`NotebookModel` also works on any `LoroDoc`, with no room:
`NotebookModel().from_dict(nbformat_dict)` writes a notebook into a new
document and `as_dict()` reads it back.

## TypeScript

```ts
import { joinRoom } from '@datalayer/loro-sync';
import { NotebookModel } from '@datalayer/nbmodel';

const room = joinRoom({ url, kind: 'notebook', id, token, user });
await room.whenSynced();
const notebook = new NotebookModel(room.doc);

const cell = notebook.insertCell({ cell_type: 'code', source: 'print(1)' });
cell.spliceSource(6, 1, '2');                  // one editor change, one small update
notebook.subscribe(({ origin, changes }) => {
  // origin: 'local' | 'remote'
});
notebook.toJSON();                             // nbformat
```

In JupyterLab, a notebook on a Jupyter server that runs
jupyter-server-nbmodel:

```ts
import { NotebookModel } from '@jupyterlab/notebook';
import { LoroNotebook, LoroNotebookProvider, jupyterServerRoom } from '@datalayer/nbmodel/jupyter';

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
- [Python](https://github.com/datalayer/nbmodel/blob/main/docs/docs/python.md): `NotebookModel` and `NotebookHandler`.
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
