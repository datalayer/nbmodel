---
title: Python
sidebar_position: 3
---

# Python: `nbmodel`

```bash
pip install nbmodel
```

```python
from nbmodel import NotebookModel
```

The notebook mapping only: it installs `loro` and nothing that syncs.

## `NotebookModel`

Reads and edits a notebook held in a Loro document (see
[Schema](schema.md)): any `LoroDoc`, such as a room's document on a
`loro_sync` server or the document of a `loro_sync.RoomClient`.

```python
from nbmodel import NotebookModel

notebook = NotebookModel()                                   # or NotebookModel(doc)
notebook.from_dict(nbformat_dict)
cell_id = notebook.add_code_cell("print('hello')")           # one commit
notebook.append_output(cell_id, {"output_type": "stream", "name": "stdout", "text": "hello\n"})
notebook.as_dict()                                           # nbformat
```

On the document of a room (`NotebookModel(client.doc)`), each commit is what
the room's client sends.

The model is the sequence of the notebook's cells as nbformat dicts:
`model[0]`, `len(model)`, `model.insert(1, cell)`, `del model[2]`. A method
that takes a cell accepts its position or its id.

| | |
| --- | --- |
| `NotebookModel(doc=None, *, origin="loro-sync")` | On a new `LoroDoc`, or on the one given. `origin` is given to the model's commits. |
| `cells()`, `get_cell(ref)`, `cell_ids()`, `cell_id(index)`, `index_of(cell_id)`, `get_cell_type(ref)` | |
| `insert_cell(index, source, cell_type)`, `add_cell`, `add_code_cell`, `add_markdown_cell` | Return the new cell's id. Between two cells inserted at the same place at the same time, the cell goes beside them: see [the order of the cells](./schema.md#the-order-of-the-cells). |
| `delete_cell(ref)`, `move_cell(ref, to_index)` | A move writes the cell's place, not its content, and the place of no other cell. |
| `get_cell_source`, `cell_source_length`, `set_cell_source`, `insert_cell_source`, `delete_cell_source` | `set_cell_source` writes only what differs, so a concurrent edit elsewhere in the cell survives. `cell_source_length` does not read the text. |
| `metadata`, `set_metadata`, `delete_metadata`, `get_cell_metadata`, `set_cell_metadata`, `delete_cell_metadata` | |
| `nbformat`, `nbformat_minor` | |
| `get_execution_count`, `set_execution_count`, `get_execution_state`, `set_execution_state` | Code cells. The state is `idle` or `running`. |
| `get_outputs`, `append_output`, `set_outputs`, `clear_outputs` | Code cells. |
| `append_stream_text(ref, output_index, text, position=None)`, `get_stream_text` | A stream output grows in place; with a `position`, what follows it is replaced (a carriage return rewriting a progress line). |
| `get_state(key)`, `set_state(key, value)` | The room's `state` map. |
| `as_dict()`, `from_dict(notebook)` | nbformat, both ways. `from_dict` replaces the whole content. |
| `batch()` | `with model.batch(): ...` groups edits into one commit: one update sent. |
| `observe(callback)` | Calls back with a `NotebookChange` (`local`, `origin`, `event`) after every committed change. |

Finding a cell, by position or by id, does not read the whole notebook: the
model keeps the list of its cells and reads it again only when the document
changed without it (an import, an edit made on the document directly, another
model). An edit of a notebook of 1,000 cells costs what it costs in one of
10. Use one model from one thread at a time; imports may come from another.

`new_cell(source, cell_type)` makes an nbformat cell, `empty_notebook()` an
empty nbformat notebook, `new_cell_id()` a cell id.

## In a room

This package has no room server and no client. A `loro_sync` room server
serves notebooks with its own handler of the `notebook` kind
(`loro_sync.kinds.notebook.NotebookHandler`, built on this model): it seeds
a new room with an empty notebook and converts a room to and from nbformat.
See [loro-sync's Python page](https://github.com/datalayer/loro-sync/blob/main/docs/PYTHON.md).
