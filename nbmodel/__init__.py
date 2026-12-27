# Copyright (c) 2025-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""nbmodel: the Jupyter notebook mapping on Loro.

The mapping layer only: no rooms, no sockets, no sync of its own. `loro_sync`
uses it for its `notebook` kind (its room handler, its MCP tools).

- `NotebookModel`: read and edit a notebook held in a Loro document, to and
  from nbformat (`as_dict`, `from_dict`).
- The schema: `NOTEBOOK_TREE`, `STATE_MAP` and the names in
  `nbmodel.notebook`'s docstring.
"""

from ._version import __version__
from .notebook import (
    CELL_TYPES,
    EXECUTION_IDLE,
    EXECUTION_RUNNING,
    NBFORMAT,
    NBFORMAT_MINOR,
    NOTEBOOK_TREE,
    STATE_MAP,
    Cell,
    CellRef,
    NotebookChange,
    NotebookModel,
    Output,
    empty_notebook,
    new_cell,
    new_cell_id,
)

__all__ = [
    "CELL_TYPES",
    "EXECUTION_IDLE",
    "EXECUTION_RUNNING",
    "NBFORMAT",
    "NBFORMAT_MINOR",
    "NOTEBOOK_TREE",
    "STATE_MAP",
    "Cell",
    "CellRef",
    "NotebookChange",
    "NotebookModel",
    "Output",
    "__version__",
    "empty_notebook",
    "new_cell",
    "new_cell_id",
]
