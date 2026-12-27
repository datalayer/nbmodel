# Copyright (c) 2025-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""nbmodel: the Jupyter notebook model on Loro.

- `NotebookModel`: read and edit a notebook held in a Loro document, to and
  from nbformat (`as_dict`, `from_dict`).
- `NotebookHandler`: what a `loro_sync` room server needs for the `notebook`
  kind: it seeds a new room and converts it to and from nbformat.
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
    NotebookHandler,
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
    "NotebookHandler",
    "NotebookModel",
    "Output",
    "__version__",
    "empty_notebook",
    "new_cell",
    "new_cell_id",
]
