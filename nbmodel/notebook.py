# Copyright (c) 2025-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""The `notebook` kind: a Jupyter notebook in one LoroTree.

The tree is named `notebook`. It has one root node whose data holds
`nbformat`, `nbformat_minor` and `metadata` (a LoroMap); the root's children
are the cells, in order. A cell node's data holds:

- `id`, `cell_type` (`code`, `markdown`, `raw`);
- `source`: a LoroText;
- `metadata`: a LoroMap;
- `attachments`: a plain value, only when the cell has some;
- for code cells: `execution_count` (int or null), `execution_state`
  (`idle` or `running`), `outputs`: a LoroList of LoroMap, one per output,
  with the nbformat fields of the output as values, except a stream output's
  `text`, which is a LoroText so that it can grow as the kernel prints.

A root LoroMap `state` holds what is about the room, not the notebook file
(for instance `document_id`).

The canonical format is the nbformat dict.
"""

from __future__ import annotations

import uuid
from collections.abc import MutableSequence
from dataclasses import dataclass
from typing import Any, Callable, Dict, Iterable, List, Optional, Union, overload

from loro import (
    DiffEvent,
    EventTriggerKind,
    LoroDoc,
    LoroList,
    LoroMap,
    LoroText,
    LoroTree,
    Subscription,
    TreeID,
)

from loro_sync.kinds import KindHandler
from loro_sync.protocol import KIND_NOTEBOOK, write_meta

NOTEBOOK_TREE = "notebook"
STATE_MAP = "state"

NBFORMAT = 4
NBFORMAT_MINOR = 5

EXECUTION_IDLE = "idle"
EXECUTION_RUNNING = "running"

CELL_TYPES = ("code", "markdown", "raw")

Cell = Dict[str, Any]
Output = Dict[str, Any]
CellRef = Union[int, str]


def _join(value: Any) -> str:
    """nbformat text: a string, or a list of strings to join."""
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    return "".join(value)


def _container(value: Any) -> Any:
    """The container behind a map or list entry."""
    return getattr(value, "container", None)


def _plain(value: Any) -> Any:
    """The plain value behind a map or list entry."""
    return getattr(value, "value", None)


def new_cell_id() -> str:
    return uuid.uuid4().hex[:8]


def empty_notebook() -> Dict[str, Any]:
    return {"cells": [], "metadata": {}, "nbformat": NBFORMAT, "nbformat_minor": NBFORMAT_MINOR}


def new_cell(
    source: str = "",
    cell_type: str = "code",
    *,
    cell_id: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> Cell:
    """An nbformat cell."""
    if cell_type not in CELL_TYPES:
        raise ValueError(f"Unknown cell type {cell_type!r}")
    cell: Cell = {
        "id": cell_id or new_cell_id(),
        "cell_type": cell_type,
        "source": source,
        "metadata": dict(metadata or {}),
    }
    if cell_type == "code":
        cell["execution_count"] = None
        cell["outputs"] = []
    return cell


class _Batch:
    def __init__(self, model: Any):
        self._model = model

    def __enter__(self) -> Any:
        self._model._batching += 1
        return self._model

    def __exit__(self, *exc: Any) -> None:
        self._model._batching -= 1
        self._model.commit()


@dataclass
class NotebookChange:
    """A committed change to the notebook.

    `local` is True for a commit made on this LoroDoc and False for what was
    imported (from the room, a snapshot or an update). `origin` is the commit's
    origin: the model's own for its edits, `loro-sync:remote` for what a
    `RoomClient` or a room imported.
    """

    local: bool
    origin: str
    event: DiffEvent


class NotebookModel(MutableSequence):
    """Read and edit a Jupyter notebook held in a Loro document.

    The model is the sequence of the notebook's cells as nbformat dicts:
    ``model[0]``, ``len(model)``, ``model.insert(1, cell)``, ``del model[2]``,
    ``model[3] = cell``. Methods that take a cell accept its position or its
    id.

    Works on any LoroDoc of the `notebook` kind: a room's on the server, or a
    `RoomClient`'s. Every edit is committed with the model's origin, which is
    what sends it to the room; group several in `with model.batch():` to send
    them as one update.
    """

    def __init__(self, doc: Optional[LoroDoc] = None, *, origin: str = "loro-sync"):
        self.doc = doc if doc is not None else LoroDoc()
        self.origin = origin
        self.tree: LoroTree = self.doc.get_tree(NOTEBOOK_TREE)
        if not self.tree.is_fractional_index_enabled():
            self.tree.enable_fractional_index(0)
        self._batching = 0

    # -- transactions

    def commit(self) -> None:
        if self._batching == 0:
            self.doc.set_next_commit_origin(self.origin)
            self.doc.commit()

    def batch(self) -> _Batch:
        """Group edits into one commit: ``with model.batch(): ...``."""
        return _Batch(self)

    # -- structure

    @property
    def is_empty(self) -> bool:
        """Whether the notebook was never seeded (no root node)."""
        return len(self.tree.roots) == 0

    @property
    def root_id(self) -> TreeID:
        roots = self.tree.roots
        if not roots:
            raise ValueError("The notebook has no root node")
        return roots[0]

    def _root_data(self) -> LoroMap:
        return self.tree.get_meta(self.root_id)

    def _cell_ids(self) -> List[TreeID]:
        return list(self.tree.children(self.root_id) or [])

    def _node(self, ref: CellRef) -> TreeID:
        nodes = self._cell_ids()
        if isinstance(ref, str):
            for node in nodes:
                if _plain(self.tree.get_meta(node).get("id")) == ref:
                    return node
            raise KeyError(f"No cell with id {ref!r}")
        if not -len(nodes) <= ref < len(nodes):
            raise IndexError(f"No cell at index {ref}; the notebook has {len(nodes)}")
        return nodes[ref]

    def _data(self, ref: CellRef) -> LoroMap:
        return self.tree.get_meta(self._node(ref))

    def _code_data(self, ref: CellRef) -> LoroMap:
        data = self._data(ref)
        if _plain(data.get("cell_type")) != "code":
            raise ValueError(f"Cell {ref!r} is not a code cell")
        return data

    def cell_ids(self) -> List[str]:
        """The ids of the cells, in order."""
        return [_plain(self.tree.get_meta(node).get("id")) for node in self._cell_ids()]

    def index_of(self, cell_id: str) -> int:
        """The position of the cell with an id."""
        try:
            return self.cell_ids().index(cell_id)
        except ValueError:
            raise KeyError(f"No cell with id {cell_id!r}") from None

    # -- writing cells

    def _write_cell(self, node: TreeID, cell: Cell) -> None:
        cell_type = cell.get("cell_type")
        if cell_type not in CELL_TYPES:
            raise ValueError(f"Unknown cell type {cell_type!r}")
        data = self.tree.get_meta(node)
        data.insert("id", cell.get("id") or new_cell_id())
        data.insert("cell_type", cell_type)
        source = data.insert_container("source", LoroText())
        text = _join(cell.get("source"))
        if text:
            source.insert(0, text)
        metadata = data.insert_container("metadata", LoroMap())
        for key, value in (cell.get("metadata") or {}).items():
            metadata.insert(key, value)
        if cell.get("attachments"):
            data.insert("attachments", cell["attachments"])
        if cell_type == "code":
            data.insert("execution_count", cell.get("execution_count"))
            data.insert("execution_state", EXECUTION_IDLE)
            outputs = data.insert_container("outputs", LoroList())
            for output in cell.get("outputs") or []:
                self._push_output(outputs, output)

    @staticmethod
    def _push_output(outputs: LoroList, output: Output) -> None:
        if not isinstance(output, dict) or "output_type" not in output:
            raise ValueError("An output needs an 'output_type'")
        entry = outputs.push_container(LoroMap())
        for key, value in output.items():
            if key == "text" and output["output_type"] == "stream":
                text = entry.insert_container("text", LoroText())
                joined = _join(value)
                if joined:
                    text.insert(0, joined)
            else:
                entry.insert(key, value)

    def insert_cell(
        self,
        index: Optional[int],
        source: str = "",
        cell_type: str = "code",
        *,
        cell_id: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> str:
        """Insert a new cell; `None` or an oversized index appends. Returns its id."""
        cell = new_cell(source, cell_type, cell_id=cell_id, metadata=metadata)
        self.insert(len(self) if index is None else index, cell)
        return cell["id"]

    def add_cell(
        self,
        source: str = "",
        cell_type: str = "code",
        *,
        cell_id: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> str:
        """Append a new cell. Returns its id."""
        return self.insert_cell(None, source, cell_type, cell_id=cell_id, metadata=metadata)

    def add_code_cell(self, source: str = "") -> str:
        return self.add_cell(source, "code")

    def add_markdown_cell(self, source: str = "") -> str:
        return self.add_cell(source, "markdown")

    def delete_cell(self, ref: CellRef) -> None:
        self.tree.delete(self._node(ref))
        self.commit()

    def move_cell(self, ref: CellRef, to_index: int) -> None:
        """Move a cell so that it ends at `to_index`."""
        count = len(self)
        if not 0 <= to_index < count:
            raise IndexError(f"No cell position {to_index}; the notebook has {count}")
        self.tree.mov_to(self._node(ref), to_index, self.root_id)
        self.commit()

    # -- MutableSequence

    def __len__(self) -> int:
        if self.is_empty:
            return 0
        return self.tree.children_num(self.root_id) or 0

    @overload
    def __getitem__(self, index: int) -> Cell: ...

    @overload
    def __getitem__(self, index: slice) -> List[Cell]: ...

    def __getitem__(self, index: Union[int, slice]) -> Union[Cell, List[Cell]]:
        if isinstance(index, slice):
            return self.cells()[index]
        return self.get_cell(index)

    def __setitem__(self, index: Any, cell: Any) -> None:
        if isinstance(index, slice):
            raise TypeError("Cells are replaced one at a time")
        nodes = self._cell_ids()
        if not -len(nodes) <= index < len(nodes):
            raise IndexError(f"No cell at index {index}; the notebook has {len(nodes)}")
        at = index if index >= 0 else len(nodes) + index
        self.tree.delete(nodes[at])
        self._write_cell(self.tree.create_at(at, self.root_id), cell)
        self.commit()

    def __delitem__(self, index: Any) -> None:
        if isinstance(index, slice):
            nodes = self._cell_ids()[index]
            for node in nodes:
                self.tree.delete(node)
            self.commit()
            return
        self.delete_cell(index)

    def insert(self, index: int, cell: Cell) -> None:
        """Insert an nbformat cell at a position (list semantics)."""
        count = len(self)
        at = max(0, count + index) if index < 0 else min(index, count)
        self._write_cell(self.tree.create_at(at, self.root_id), cell)
        self.commit()

    # -- reading cells

    @staticmethod
    def _cell_from_value(data: Dict[str, Any]) -> Cell:
        cell: Cell = {
            "id": data.get("id"),
            "cell_type": data.get("cell_type"),
            "source": data.get("source") or "",
            "metadata": data.get("metadata") or {},
        }
        if data.get("attachments"):
            cell["attachments"] = data["attachments"]
        if cell["cell_type"] == "code":
            cell["execution_count"] = data.get("execution_count")
            cell["outputs"] = data.get("outputs") or []
        return cell

    def cells(self) -> List[Cell]:
        """Every cell as an nbformat dict."""
        roots = self.tree.get_value_with_meta()
        if not roots:
            return []
        return [self._cell_from_value(node["meta"]) for node in roots[0].get("children") or []]

    def get_cell(self, ref: CellRef) -> Cell:
        return self._cell_from_value(self._data(ref).get_deep_value())

    def get_cell_type(self, ref: CellRef) -> str:
        return _plain(self._data(ref).get("cell_type"))

    # -- source

    def _source(self, ref: CellRef) -> LoroText:
        return _container(self._data(ref).get("source"))

    def get_cell_source(self, ref: CellRef) -> str:
        return self._source(ref).to_string()

    def set_cell_source(self, ref: CellRef, source: str) -> None:
        """Replace a cell's source. Only what differs is written, so a
        concurrent edit elsewhere in the cell survives."""
        self._source(ref).update(_join(source))
        self.commit()

    def insert_cell_source(self, ref: CellRef, position: int, text: str) -> None:
        """Insert text in a cell's source at a character index."""
        self._source(ref).insert(position, text)
        self.commit()

    def delete_cell_source(self, ref: CellRef, position: int, length: int) -> None:
        """Delete characters of a cell's source from a character index."""
        self._source(ref).delete(position, length)
        self.commit()

    # -- metadata

    def get_cell_metadata(self, ref: CellRef) -> Dict[str, Any]:
        return _container(self._data(ref).get("metadata")).get_deep_value()

    def set_cell_metadata(self, ref: CellRef, key: str, value: Any) -> None:
        _container(self._data(ref).get("metadata")).insert(key, value)
        self.commit()

    def delete_cell_metadata(self, ref: CellRef, key: str) -> None:
        _container(self._data(ref).get("metadata")).delete(key)
        self.commit()

    def _metadata(self) -> LoroMap:
        return _container(self._root_data().get("metadata"))

    @property
    def metadata(self) -> Dict[str, Any]:
        """The notebook's metadata."""
        return self._metadata().get_deep_value()

    def set_metadata(self, key: str, value: Any) -> None:
        self._metadata().insert(key, value)
        self.commit()

    def delete_metadata(self, key: str) -> None:
        self._metadata().delete(key)
        self.commit()

    @property
    def nbformat(self) -> int:
        return _plain(self._root_data().get("nbformat"))

    @property
    def nbformat_minor(self) -> int:
        return _plain(self._root_data().get("nbformat_minor"))

    # -- execution

    def get_execution_count(self, ref: CellRef) -> Optional[int]:
        return _plain(self._code_data(ref).get("execution_count"))

    def set_execution_count(self, ref: CellRef, count: Optional[int]) -> None:
        self._code_data(ref).insert("execution_count", count)
        self.commit()

    def get_execution_state(self, ref: CellRef) -> str:
        return _plain(self._code_data(ref).get("execution_state")) or EXECUTION_IDLE

    def set_execution_state(self, ref: CellRef, state: str) -> None:
        if state not in (EXECUTION_IDLE, EXECUTION_RUNNING):
            raise ValueError(f"Unknown execution state {state!r}")
        self._code_data(ref).insert("execution_state", state)
        self.commit()

    # -- outputs

    def _outputs(self, ref: CellRef) -> LoroList:
        return _container(self._code_data(ref).get("outputs"))

    def get_outputs(self, ref: CellRef) -> List[Output]:
        return self._outputs(ref).get_deep_value()

    def append_output(self, ref: CellRef, output: Output) -> int:
        """Append an output to a code cell. Returns its position."""
        outputs = self._outputs(ref)
        self._push_output(outputs, output)
        self.commit()
        return len(outputs) - 1

    def set_outputs(self, ref: CellRef, outputs: Iterable[Output]) -> None:
        """Replace a code cell's outputs."""
        target = self._outputs(ref)
        target.clear()
        for output in outputs:
            self._push_output(target, output)
        self.commit()

    def clear_outputs(self, ref: CellRef) -> None:
        self._outputs(ref).clear()
        self.commit()

    def _stream_text(self, ref: CellRef, output_index: int) -> LoroText:
        outputs = self._outputs(ref)
        if not -len(outputs) <= output_index < len(outputs):
            raise IndexError(f"No output at index {output_index}; the cell has {len(outputs)}")
        if output_index < 0:
            output_index += len(outputs)
        entry = _container(outputs.get(output_index))
        text = _container(entry.get("text")) if entry is not None else None
        if not isinstance(text, LoroText):
            raise ValueError(f"Output {output_index} is not a stream output")
        return text

    def append_stream_text(
        self, ref: CellRef, output_index: int, text: str, position: Optional[int] = None
    ) -> int:
        """Write text into a stream output.

        Without a `position` the text is appended. With one (a character
        index), what the output holds from there on is replaced by the text,
        which is how a carriage return rewrites a progress line. Returns the
        length of the output's text afterwards.
        """
        target = self._stream_text(ref, output_index)
        length = len(target)
        if position is not None:
            if not 0 <= position <= length:
                raise IndexError(f"No character index {position}; the text has {length}")
            if position < length:
                target.delete(position, length - position)
            length = position
        if text:
            target.insert(length, text)
        self.commit()
        return length + len(text)

    def get_stream_text(self, ref: CellRef, output_index: int) -> str:
        return self._stream_text(ref, output_index).to_string()

    # -- room state

    def get_state(self, key: str) -> Any:
        """A value of the room's `state` map (for instance `document_id`)."""
        return _plain(self.doc.get_map(STATE_MAP).get(key))

    def set_state(self, key: str, value: Any) -> None:
        self.doc.get_map(STATE_MAP).insert(key, value)
        self.commit()

    # -- nbformat

    def as_dict(self) -> Dict[str, Any]:
        """The notebook as an nbformat dict."""
        roots = self.tree.get_value_with_meta()
        if not roots:
            raise ValueError("The notebook has no root node")
        root = roots[0]
        data = root["meta"]
        return {
            "cells": [self._cell_from_value(node["meta"]) for node in root.get("children") or []],
            "metadata": data.get("metadata") or {},
            "nbformat": data.get("nbformat", NBFORMAT),
            "nbformat_minor": data.get("nbformat_minor", NBFORMAT_MINOR),
        }

    def from_dict(self, notebook: Dict[str, Any]) -> None:
        """Replace the whole content with an nbformat dict."""
        if not isinstance(notebook, dict) or not isinstance(notebook.get("cells", []), list):
            raise ValueError("Not an nbformat notebook")
        for root in self.tree.roots:
            self.tree.delete(root)
        root = self.tree.create()
        data = self.tree.get_meta(root)
        data.insert("nbformat", notebook.get("nbformat", NBFORMAT))
        data.insert("nbformat_minor", notebook.get("nbformat_minor", NBFORMAT_MINOR))
        metadata = data.insert_container("metadata", LoroMap())
        for key, value in (notebook.get("metadata") or {}).items():
            metadata.insert(key, value)
        for index, cell in enumerate(notebook.get("cells") or []):
            self._write_cell(self.tree.create_at(index, root), cell)
        self.commit()

    # -- observation

    def observe(self, callback: Callable[[NotebookChange], None]) -> Subscription:
        """Call back after every committed change to the notebook tree.

        The callback runs in the thread that committed or imported. Keep the
        returned subscription; call its `unsubscribe()` to stop.
        """

        def on_event(event: DiffEvent) -> None:
            callback(
                NotebookChange(
                    local=event.triggered_by == EventTriggerKind.Local,
                    origin=event.origin,
                    event=event,
                )
            )

        return self.doc.subscribe(self.tree.id, on_event)


class NotebookHandler(KindHandler):
    """Seeds a notebook room and converts it to and from nbformat."""

    kind = KIND_NOTEBOOK
    seeds = True
    canonical = True

    def __init__(self, initial: Optional[Dict[str, Any]] = None):
        self.initial = initial

    def seed(self, doc: LoroDoc) -> None:
        self.import_canonical(doc, self.initial if self.initial is not None else empty_notebook())

    def import_canonical(self, doc: LoroDoc, data: Any) -> None:
        model = NotebookModel(doc)
        with model.batch():
            model.from_dict(data)
            write_meta(doc, KIND_NOTEBOOK)

    def export_canonical(self, doc: LoroDoc) -> Dict[str, Any]:
        return NotebookModel(doc).as_dict()
