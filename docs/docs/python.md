---
title: Python
sidebar_position: 3
---

# Python: `nbmodel`

```bash
pip install nbmodel
```

```python
from nbmodel import NotebookHandler, NotebookModel
```

## `NotebookModel`

Reads and edits a notebook held in a Loro document of the `notebook` kind
(see [Schema](schema.md)): a room's document on a server, or the document of
a `loro_sync.RoomClient`.

```python
from loro_sync import RoomClient
from nbmodel import NotebookModel

async with RoomClient("ws://localhost:3002", "notebook", "nb-1", token=token) as client:
    notebook = NotebookModel(client.doc)
    cell_id = notebook.add_code_cell("print('hello')")      # committed, so sent
    notebook.append_output(cell_id, {"output_type": "stream", "name": "stdout", "text": "hello\n"})
    notebook.as_dict()                                       # nbformat
```

The model is the sequence of the notebook's cells as nbformat dicts:
`model[0]`, `len(model)`, `model.insert(1, cell)`, `del model[2]`. A method
that takes a cell accepts its position or its id.

| | |
| --- | --- |
| `NotebookModel(doc=None, *, origin="loro-sync")` | On a new `LoroDoc`, or on the one given. `origin` is given to the model's commits. |
| `cells()`, `get_cell(ref)`, `cell_ids()`, `index_of(cell_id)`, `get_cell_type(ref)` | |
| `insert_cell(index, source, cell_type)`, `add_cell`, `add_code_cell`, `add_markdown_cell` | Return the new cell's id. |
| `delete_cell(ref)`, `move_cell(ref, to_index)` | A move writes the cell's place, not its content. |
| `get_cell_source`, `set_cell_source`, `insert_cell_source`, `delete_cell_source` | `set_cell_source` writes only what differs, so a concurrent edit elsewhere in the cell survives. |
| `metadata`, `set_metadata`, `delete_metadata`, `get_cell_metadata`, `set_cell_metadata`, `delete_cell_metadata` | |
| `nbformat`, `nbformat_minor` | |
| `get_execution_count`, `set_execution_count`, `get_execution_state`, `set_execution_state` | Code cells. The state is `idle` or `running`. |
| `get_outputs`, `append_output`, `set_outputs`, `clear_outputs` | Code cells. |
| `append_stream_text(ref, output_index, text, position=None)`, `get_stream_text` | A stream output grows in place; with a `position`, what follows it is replaced (a carriage return rewriting a progress line). |
| `get_state(key)`, `set_state(key, value)` | The room's `state` map. |
| `as_dict()`, `from_dict(notebook)` | nbformat, both ways. `from_dict` replaces the whole content. |
| `batch()` | `with model.batch(): ...` groups edits into one commit: one update sent. |
| `observe(callback)` | Calls back with a `NotebookChange` (`local`, `origin`, `event`) after every committed change. |

`new_cell(source, cell_type)` makes an nbformat cell, `empty_notebook()` an
empty nbformat notebook, `new_cell_id()` a cell id.

## `NotebookHandler`

What a `loro_sync` room server needs for the `notebook` kind: it seeds a new
room with an empty notebook (or with `NotebookHandler(initial=...)`), and
converts a room to and from nbformat.

```python
from loro_sync.protocol import KIND_NOTEBOOK
from loro_sync.rooms import MemoryStore, RoomServer
from nbmodel import NotebookHandler

server = RoomServer(MemoryStore(), handlers={KIND_NOTEBOOK: NotebookHandler()})
```
