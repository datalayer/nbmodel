# Copyright (c) 2025-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""The notebook model."""

from collections.abc import MutableSequence

import pytest
from loro import ExportMode, LoroDoc, LoroList, LoroMap, LoroText

from nbmodel import NotebookModel, empty_notebook, new_cell

NOTEBOOK = {
    "cells": [
        {"id": "md", "cell_type": "markdown", "source": "# Title", "metadata": {"tags": ["intro"]},
         "attachments": {"a.png": {"image/png": "iVBOR"}}},
        {"id": "code", "cell_type": "code", "source": "print('a')\n1+1", "metadata": {"collapsed": False},
         "execution_count": 3,
         "outputs": [
             {"output_type": "stream", "name": "stdout", "text": "a\n"},
             {"output_type": "execute_result", "data": {"text/plain": "2"}, "metadata": {}, "execution_count": 3},
             {"output_type": "error", "ename": "E", "evalue": "v", "traceback": ["l1", "l2"]},
         ]},
        {"id": "raw", "cell_type": "raw", "source": "raw", "metadata": {}},
    ],
    "metadata": {"kernelspec": {"name": "python3", "display_name": "Python 3"}, "language_info": {"name": "python"}},
    "nbformat": 4,
    "nbformat_minor": 5,
}


@pytest.fixture
def model() -> NotebookModel:
    model = NotebookModel()
    model.from_dict(empty_notebook())
    return model


def test_nbformat_round_trip(model):
    model.from_dict(NOTEBOOK)
    assert model.as_dict() == NOTEBOOK
    # Through a snapshot, as a room would send it.
    other = NotebookModel()
    other.doc.import_(model.doc.export(ExportMode.Snapshot()))
    assert other.as_dict() == NOTEBOOK


def test_source_as_lines_is_joined(model):
    model.from_dict({"cells": [
        {"cell_type": "code", "source": ["a = 1\n", "a"], "metadata": {},
         "outputs": [{"output_type": "stream", "name": "stdout", "text": ["x\n", "y\n"]}]},
    ]})
    cell = model[0]
    assert cell["source"] == "a = 1\na"
    assert cell["outputs"][0]["text"] == "x\ny\n"
    assert cell["id"] and cell["execution_count"] is None
    assert model.nbformat == 4 and model.nbformat_minor == 5 and model.metadata == {}


def test_the_stored_structure_is_the_contract(model):
    model.from_dict(NOTEBOOK)
    doc = model.doc
    tree = doc.get_tree("notebook")
    (root,) = tree.roots
    root_data = tree.get_meta(root)
    assert root_data.get("nbformat").value == 4 and root_data.get("nbformat_minor").value == 5
    assert isinstance(root_data.get("metadata").container, LoroMap)
    cells = tree.children(root)
    assert len(cells) == 3
    code = tree.get_meta(cells[1])
    assert code.get("id").value == "code" and code.get("cell_type").value == "code"
    assert isinstance(code.get("source").container, LoroText)
    assert isinstance(code.get("metadata").container, LoroMap)
    assert code.get("execution_count").value == 3
    assert code.get("execution_state").value == "idle"
    outputs = code.get("outputs").container
    assert isinstance(outputs, LoroList)
    stream = outputs.get(0).container
    assert isinstance(stream, LoroMap) and isinstance(stream.get("text").container, LoroText)
    assert outputs.get(1).container.get("data").value == {"text/plain": "2"}
    markdown = tree.get_meta(cells[0])
    assert markdown.get("execution_count") is None and markdown.get("outputs") is None


def test_cells_are_a_mutable_sequence(model):
    assert isinstance(model, MutableSequence)
    assert len(model) == 0 and list(model) == []
    model.append(new_cell("a", cell_id="a"))
    model.append(new_cell("c", cell_id="c"))
    model.insert(1, new_cell("b", "markdown", cell_id="b"))
    assert model.cell_ids() == ["a", "b", "c"]
    assert model[1] == {"id": "b", "cell_type": "markdown", "source": "b", "metadata": {}}
    assert model[-1]["id"] == "c" and [c["id"] for c in model[0:2]] == ["a", "b"]
    model[1] = new_cell("B", cell_id="b2")
    assert model.cell_ids() == ["a", "b2", "c"] and model[1]["cell_type"] == "code"
    del model[0]
    assert model.cell_ids() == ["b2", "c"]
    model.extend([new_cell("d", cell_id="d"), new_cell("e", cell_id="e")])
    assert model.pop()["id"] == "e"
    model.reverse()
    assert model.cell_ids() == ["d", "c", "b2"]
    del model[0:2]
    assert model.cell_ids() == ["b2"]
    with pytest.raises(IndexError):
        model[5]
    with pytest.raises(ValueError):
        model.append({"cell_type": "sql", "source": ""})


def test_insert_add_delete_move(model):
    a = model.add_code_cell("a")
    b = model.add_markdown_cell("b")
    c = model.insert_cell(0, "c", "raw", metadata={"k": 1})
    d = model.insert_cell(None, "d", cell_id="dd")
    assert d == "dd" and model.cell_ids() == [c, a, b, d]
    assert model.index_of(b) == 2 and model.get_cell_type(c) == "raw"
    assert model.get_cell_metadata(c) == {"k": 1}
    model.move_cell(c, 3)
    assert model.cell_ids() == [a, b, d, c]
    model.move_cell(3, 0)
    assert model.cell_ids() == [c, a, b, d]
    model.move_cell(1, 2)
    assert model.cell_ids() == [c, b, a, d]
    model.delete_cell(b)
    model.delete_cell(0)
    assert model.cell_ids() == [a, d]
    with pytest.raises(KeyError):
        model.delete_cell("nope")
    with pytest.raises(IndexError):
        model.move_cell(a, 2)


def test_source_edits(model):
    cell = model.add_code_cell("print(1)")
    model.set_cell_source(cell, "print(2)")
    assert model.get_cell_source(0) == "print(2)"
    model.insert_cell_source(cell, 0, "# é😀\n")
    model.delete_cell_source(cell, 2, 2)
    assert model.get_cell_source(cell) == "# \nprint(2)"


def test_a_source_rewrite_keeps_a_concurrent_edit(model):
    cell = model.add_code_cell("alpha\nbeta\ngamma\n")
    other = NotebookModel()
    other.doc.import_(model.doc.export(ExportMode.Snapshot()))
    model.set_cell_source(cell, "alpha\nBETA\ngamma\n")
    other.insert_cell_source(cell, len("alpha\nbeta\ngamma\n"), "delta\n")
    model.doc.import_(other.doc.export(ExportMode.Updates(model.doc.oplog_vv)))
    other.doc.import_(model.doc.export(ExportMode.Updates(other.doc.oplog_vv)))
    assert model.get_cell_source(cell) == other.get_cell_source(cell) == "alpha\nBETA\ngamma\ndelta\n"


def test_metadata(model):
    cell = model.add_code_cell()
    model.set_cell_metadata(cell, "tags", ["a", "b"])
    model.set_cell_metadata(cell, "jupyter", {"source_hidden": True})
    assert model.get_cell_metadata(cell) == {"tags": ["a", "b"], "jupyter": {"source_hidden": True}}
    model.delete_cell_metadata(cell, "tags")
    assert model[0]["metadata"] == {"jupyter": {"source_hidden": True}}
    model.set_metadata("kernelspec", {"name": "python3"})
    model.set_metadata("x", 1)
    model.delete_metadata("x")
    assert model.metadata == {"kernelspec": {"name": "python3"}} == model.as_dict()["metadata"]


def test_outputs_and_execution(model):
    cell = model.add_code_cell("for i in range(3): print(i)")
    assert model.get_execution_count(cell) is None and model.get_execution_state(cell) == "idle"
    model.set_execution_state(cell, "running")
    assert model.append_output(cell, {"output_type": "stream", "name": "stdout", "text": "0\n"}) == 0
    assert model.append_stream_text(cell, 0, "1\n") == 4
    assert model.append_stream_text(cell, 0, "2\n") == 6
    assert model.get_stream_text(cell, 0) == "0\n1\n2\n"
    # A progress line rewritten from a character index.
    assert model.append_output(cell, {"output_type": "stream", "name": "stderr", "text": "10%"}) == 1
    assert model.append_stream_text(cell, 1, "50%", 0) == 3
    assert model.append_stream_text(cell, -1, " done", 3) == 8
    assert model.get_stream_text(cell, 1) == "50% done"
    model.append_output(cell, {"output_type": "display_data", "data": {"text/html": "<b>x</b>"}, "metadata": {}})
    model.set_execution_count(cell, 7)
    model.set_execution_state(cell, "idle")
    assert model.get_cell(cell) == {
        "id": cell, "cell_type": "code", "source": "for i in range(3): print(i)", "metadata": {},
        "execution_count": 7,
        "outputs": [
            {"output_type": "stream", "name": "stdout", "text": "0\n1\n2\n"},
            {"output_type": "stream", "name": "stderr", "text": "50% done"},
            {"output_type": "display_data", "data": {"text/html": "<b>x</b>"}, "metadata": {}},
        ],
    }
    with pytest.raises(ValueError):
        model.append_stream_text(cell, 2, "x")
    with pytest.raises(IndexError):
        model.append_stream_text(cell, 9, "x")
    with pytest.raises(IndexError):
        model.append_stream_text(cell, 0, "x", 99)
    with pytest.raises(ValueError):
        model.set_execution_state(cell, "busy")
    model.set_outputs(cell, [{"output_type": "stream", "name": "stdout", "text": "only"}])
    assert [o["text"] for o in model.get_outputs(cell)] == ["only"]
    model.clear_outputs(cell)
    assert model.get_outputs(cell) == []
    markdown = model.add_markdown_cell("x")
    with pytest.raises(ValueError):
        model.append_output(markdown, {"output_type": "stream", "name": "stdout", "text": ""})


def test_concurrent_stream_appends_both_land(model):
    cell = model.add_code_cell()
    model.append_output(cell, {"output_type": "stream", "name": "stdout", "text": ""})
    other = NotebookModel()
    other.doc.import_(model.doc.export(ExportMode.Snapshot()))
    model.append_stream_text(cell, 0, "one\n")
    other.append_stream_text(cell, 0, "two\n")
    model.doc.import_(other.doc.export(ExportMode.Updates(model.doc.oplog_vv)))
    other.doc.import_(model.doc.export(ExportMode.Updates(other.doc.oplog_vv)))
    text = model.get_stream_text(cell, 0)
    assert text == other.get_stream_text(cell, 0) and sorted(text.split()) == ["one", "two"]


def test_state_map(model):
    assert model.get_state("document_id") is None
    model.set_state("document_id", "doc-1")
    assert model.get_state("document_id") == "doc-1"
    assert model.doc.get_map("state").get_deep_value() == {"document_id": "doc-1"}
    assert "state" not in model.as_dict()


def test_changes_are_observed_with_their_origin(model):
    changes = []
    subscription = model.observe(lambda change: changes.append((change.local, change.origin)))
    cell = model.add_code_cell("x")
    model.set_cell_source(cell, "y")
    assert changes == [(True, "loro-sync"), (True, "loro-sync")]

    # What another peer did arrives as not local, with the remote origin.
    other = NotebookModel(origin="agent")
    other.doc.import_(model.doc.export(ExportMode.Snapshot()))
    other.append_output(cell, {"output_type": "stream", "name": "stdout", "text": "out"})
    model.doc.import_with(other.doc.export(ExportMode.Updates(model.doc.oplog_vv)), "loro-sync:remote")
    assert changes[-1] == (False, "loro-sync:remote") and len(changes) == 3

    # A batch is one commit, so one change.
    with model.batch():
        model.add_code_cell("a")
        model.add_code_cell("b")
        model.set_metadata("k", "v")
    assert len(changes) == 4

    # The room's state map is not the notebook: no change reported.
    model.set_state("document_id", "d")
    assert len(changes) == 4
    subscription.unsubscribe()
    model.add_code_cell("unseen")
    assert len(changes) == 4


def _document_cells(model):
    """The cells as the document holds them, read without the model's index."""
    roots = model.tree.roots
    if not roots:
        return []
    return [model.tree.get_meta(node).get("id").value for node in model.tree.children(roots[0]) or []]


def _assert_index_is_the_document(model):
    ids = _document_cells(model)
    assert model.cell_ids() == ids and len(model) == len(ids)
    for position, cell_id in enumerate(ids):
        assert model.cell_id(position) == cell_id
        assert model.index_of(cell_id) == position
        assert model.get_cell_source(cell_id) == model.get_cell_source(position)


def test_the_cell_index_follows_every_edit(model):
    import random

    rng = random.Random(7)
    for step in range(400):
        count = len(model)
        kind = rng.choice(("insert", "insert", "delete", "move", "type", "replace", "by-id", "batch"))
        if count < 2 or kind == "insert":
            model.insert_cell(rng.randrange(count + 1), f"s{step}", cell_id=f"c{step}")
        elif kind == "delete":
            model.delete_cell(rng.randrange(-count, count))
        elif kind == "move":
            model.move_cell(rng.randrange(-count, count), rng.randrange(count))
        elif kind == "type":
            at = rng.randrange(count)
            model.insert_cell_source(at, 0, "x")
            assert model.cell_source_length(at) == len(model.get_cell_source(at))
        elif kind == "replace":
            model[rng.randrange(count)] = new_cell("r", cell_id=f"r{step}")
        elif kind == "by-id":
            target = model.cell_ids()[rng.randrange(count)]
            if rng.random() < 0.5:
                model.delete_cell(target)
            else:
                model.move_cell(target, rng.randrange(count))
        else:
            with model.batch():
                model.insert_cell(0, "b", cell_id=f"b{step}")
                model.append_output(0, {"output_type": "stream", "name": "stdout", "text": "o"})
                model.move_cell(0, len(model) - 1)
                _assert_index_is_the_document(model)
        _assert_index_is_the_document(model)


def test_the_cell_index_is_read_once_while_the_model_alone_edits(model):
    for index in range(5):
        model.add_code_cell(f"c{index}")
    calls = []

    class Counting:
        def __init__(self, tree):
            self._tree = tree

        def __getattr__(self, name):
            if name == "children":
                calls.append(name)
            return getattr(self._tree, name)

    model.tree = Counting(model.tree)
    model.insert_cell_source(2, 0, "a")
    model.insert_cell(1, "new")
    model.delete_cell(0)
    model.move_cell(0, 3)
    model.set_execution_state(model.cell_id(1), "running")
    with model.batch():
        for _ in range(10):
            model.append_output(1, {"output_type": "stream", "name": "stdout", "text": "o"})
    model.set_cell_source(-1, "z")
    assert calls == []


def test_the_cell_index_sees_what_the_model_did_not_do(model):
    a = model.add_code_cell("a")
    b = model.add_code_cell("b")
    # An import.
    other = NotebookModel()
    other.doc.import_(model.doc.export(ExportMode.Snapshot()))
    c = other.insert_cell(0, "c")
    other.delete_cell(b)
    model.doc.import_(other.doc.export(ExportMode.Snapshot()))
    assert model.cell_ids() == [c, a] and model.get_cell_source(0) == "c"
    _assert_index_is_the_document(model)
    # Another model on the same document, in the middle of a batch.
    twin = NotebookModel(model.doc)
    with model.batch():
        model.insert_cell_source(0, 0, "x")
        d = twin.insert_cell(0, "d")
        assert model.cell_ids() == [d, c, a]
        model.insert_cell_source(1, 0, "y")
    assert model.get_cell_source(c) == "yxc" and twin.cell_ids() == [d, c, a]
    # An edit of the tree made without any model, not committed.
    model.tree.delete(model.tree.children(model.root_id)[0])
    assert model.cell_ids() == [c, a] and len(model) == 2
    model.doc.commit()
    _assert_index_is_the_document(model)
    # An insert that fails half-way leaves its node; the index shows it.
    with pytest.raises(ValueError):
        model.insert(0, {"cell_type": "sql", "source": ""})
    assert len(model) == len(model.tree.children(model.root_id)) == 3
    # A whole new content.
    model.from_dict(NOTEBOOK)
    assert model.cell_ids() == ["md", "code", "raw"]
    # A checked-out document shows the version asked for.
    before = model.doc.oplog_frontiers
    model.delete_cell("md")
    assert model.cell_ids() == ["code", "raw"]
    model.doc.checkout(before)
    assert model.cell_ids() == ["md", "code", "raw"]
    model.doc.checkout_to_latest()
    assert model.cell_ids() == ["code", "raw"]


def test_a_cell_asked_by_id_is_the_first_of_that_id(model):
    model.insert_cell(0, "one", cell_id="same")
    model.insert_cell(1, "other", cell_id="else")
    assert model.get_cell_source("same") == "one"
    model.insert_cell(0, "two", cell_id="same")
    assert model.get_cell_source("same") == "two" and model.index_of("same") == 0
    model.delete_cell(0)
    assert model.get_cell_source("same") == "one"


class _Slipping:
    """A document on which something else happens (as from another thread)
    right before or after the nth call of one of its methods."""

    def __init__(self, doc):
        self._doc = doc
        self._point = None
        self._calls = 0

    def arm(self, name, nth, side, action):
        self._point, self._calls = (name, nth, side, action), 0

    def _around(self, name, call):
        point = self._point
        if point is None or point[0] != name:
            return call()
        self._calls += 1
        if self._calls != point[1]:
            return call()
        self._point = None
        if point[2] == "before":
            point[3]()
            return call()
        result = call()
        point[3]()
        return result

    def __getattr__(self, name):
        if name == "len_ops":
            return self._around(name, lambda: self._doc.len_ops)
        value = getattr(self._doc, name)
        if not callable(value):
            return value
        return lambda *args, **kwargs: self._around(name, lambda: value(*args, **kwargs))


# Where an import may slip into an edit of an indexed model: after the index
# was checked, around the two reads the commit makes of the document, after
# the commit, and after the last read.
_SLIPS = [
    ("is_detached", 1, "after"),
    ("len_ops", 2, "before"),
    ("len_ops", 2, "after"),
    ("get_pending_txn_len", 1, "after"),
    ("commit_with", 1, "after"),
    ("len_ops", 3, "after"),
]


@pytest.mark.parametrize("batching", [False, True])
@pytest.mark.parametrize("edit", ["insert", "delete", "move", "type"])
@pytest.mark.parametrize("slip", _SLIPS)
def test_the_cell_index_survives_an_import_in_the_middle_of_an_edit(model, slip, edit, batching):
    for index in range(6):
        model.add_code_cell(f"c{index}")
    doc = model.doc
    remote = NotebookModel()
    remote.doc.import_(doc.export(ExportMode.Snapshot()))
    version = remote.doc.oplog_vv
    remote.insert_cell(0, "remote")
    remote.delete_cell(3)
    update = remote.doc.export(ExportMode.Updates(version))
    slipped = []

    def another_thread_imports():
        doc.import_(update)
        slipped.append(True)

    model.doc = _Slipping(doc)
    assert len(model) == 6  # the index is read, and current
    model.doc.arm(*slip, another_thread_imports)

    def run():
        if edit == "insert":
            model.insert_cell(2, "local")
        elif edit == "delete":
            model.delete_cell(4)
        elif edit == "move":
            model.move_cell(1, 4)
        else:
            model.insert_cell_source(5, 0, "x")

    if batching:
        with model.batch():
            run()
            if slipped:
                _assert_index_is_the_document(model)
    else:
        run()
    assert slipped
    _assert_index_is_the_document(model)
    model.insert_cell_source(0, 0, "y")
    model.delete_cell(1)
    _assert_index_is_the_document(model)


def test_loro_counts_the_operations_of_the_open_transaction():
    # What the cell index relies on: an edit shows in `len_ops` before it is
    # committed, and a commit does not change the count.
    doc = LoroDoc()
    doc.get_text("text").insert(0, "abc")
    assert doc.len_ops == 3 and doc.get_pending_txn_len() == 3
    doc.commit()
    assert doc.len_ops == 3 and doc.get_pending_txn_len() == 0


@pytest.mark.parametrize("batch", [False, True])
def test_the_model_is_read_from_an_observer_in_the_middle_of_an_import(model, batch):
    import threading

    first = model.add_code_cell("a")
    remote = NotebookModel()
    remote.doc.import_(model.doc.export(ExportMode.Snapshot()))
    updates = []
    for source in ("b", "c"):
        version = remote.doc.oplog_vv
        remote.insert_cell(0, source, cell_id=source)
        updates.append(remote.doc.export(ExportMode.Updates(version)))
    seen = []
    subscription = model.observe(
        lambda change: seen.append((model.cell_ids(), len(model), model.get_cell_source(first)))
    )

    def deliver():
        if batch:
            model.doc.import_batch(updates)
        else:
            for update in updates:
                model.doc.import_(update)

    # In a thread: a model that waited on the document's own lock would hang.
    thread = threading.Thread(target=deliver, daemon=True)
    thread.start()
    thread.join(10)
    assert not thread.is_alive()
    subscription.unsubscribe()
    assert seen[-1] == (["c", "b", first], 3, "a")
    _assert_index_is_the_document(model)


# -- cells inserted at the same place at the same time


def _replicas(model, count):
    """`count` models on replicas of the notebook of `model`, itself the first."""
    others = [NotebookModel() for _ in range(count - 1)]
    for other in others:
        other.doc.import_(model.doc.export(ExportMode.Snapshot()))
    return [model, *others]


def _sync(*models):
    """Every replica gets what the others hold and it does not."""
    for source in models:
        for target in models:
            if target is not source:
                target.doc.import_(source.doc.export(ExportMode.Updates(target.doc.oplog_vv)))
    ids = models[0].cell_ids()
    for other in models[1:]:
        assert other.cell_ids() == ids
        assert other.as_dict() == models[0].as_dict()
    return ids


def _places(model):
    """The fractional index of every cell, by cell id."""
    root = model.tree.roots[0]
    return {
        model.tree.get_meta(node).get("id").value: model.tree.fractional_index(node)
        for node in model.tree.children(root)
    }


def _twins(model, count=2, at=1):
    """Replicas of a notebook `first, last`, each of which inserted a cell at
    `at` at the same time: the cells hold the same fractional index. Returns
    the replicas and the ids of those cells, in order."""
    model.add_code_cell("first")
    model.add_code_cell("last")
    models = _replicas(model, count)
    for number, replica in enumerate(models):
        replica.insert_cell(at, f"twin {number}", cell_id=f"twin-{number}")
    ids = _sync(*models)
    twins = ids[at : at + count]
    assert sorted(twins) == sorted(f"twin-{number}" for number in range(count))
    places = _places(model)
    assert len({places[twin] for twin in twins}) == 1
    return models, twins


def _three(model):
    """Three replicas; two of them inserted a cell at the same place at the
    same time. Returns the replicas and the ids of the two cells, in order."""
    model.add_cell("first", cell_id="first")
    model.add_cell("last", cell_id="last")
    deleter, other, third = _replicas(model, 3)
    other.insert_cell(1, "twin a", cell_id="twin-a")
    third.insert_cell(1, "twin b", cell_id="twin-b")
    ids = _sync(deleter, other, third)
    twins = ids[1:3]
    assert sorted(twins) == ["twin-a", "twin-b"]
    places = _places(deleter)
    assert places[twins[0]] == places[twins[1]]
    return (deleter, other, third), twins


@pytest.mark.parametrize("doomed", [0, 1])
@pytest.mark.parametrize("inserter", [1, 2])
def test_a_deleted_cell_stays_deleted_when_a_cell_is_inserted_next_to_it(model, doomed, inserter):
    """Two cells inserted at the same place at the same time; then one client
    deletes one of them while another inserts a cell between the two. Loro
    alone re-indexes the second of the two to make room, which is a move, and
    that move brings the cell back when it is the deleted one."""
    replicas, twins = _three(model)
    replicas[0].delete_cell(twins[doomed])
    assert twins[doomed] not in replicas[0].cell_ids()
    replicas[inserter].insert_cell(2, "between the two", cell_id="new")
    ids = _sync(*replicas)
    assert twins[doomed] not in ids
    assert ids[0] == "first" and ids[-1] == "last" and len(ids) == 4
    assert sorted(ids[1:3]) == sorted(["new", twins[1 - doomed]])


@pytest.mark.parametrize("doomed", [0, 1])
@pytest.mark.parametrize("moved", ["first", "last"])
def test_a_deleted_cell_stays_deleted_when_a_cell_is_moved_next_to_it(model, doomed, moved):
    replicas, twins = _three(model)
    replicas[0].delete_cell(twins[doomed])
    # Between the two: the place of the second of them, the moved cell left out.
    replicas[1].move_cell(moved, 1 if moved == "first" else 2)
    ids = _sync(*replicas)
    assert twins[doomed] not in ids
    assert sorted(ids) == sorted(["first", "last", twins[1 - doomed]])


def test_an_insert_or_a_move_writes_the_place_of_one_cell_only(model):
    """With cells of one fractional index in the notebook, whatever is
    inserted or moved, no other cell gets a new index."""
    import random

    rng = random.Random(11)
    models, _ = _twins(model, 5)
    writer = models[0]
    for step in range(120):
        before = _places(writer)
        count = len(writer)
        kind = rng.choice(("insert", "move", "replace"))
        if kind == "insert":
            touched = writer.insert_cell(rng.randrange(count + 1), "", cell_id=f"n{step}")
        elif kind == "move":
            touched = writer.cell_ids()[rng.randrange(count)]
            writer.move_cell(touched, rng.randrange(count))
        else:
            at = rng.randrange(count)
            before.pop(writer.cell_id(at))
            touched = f"r{step}"
            writer[at] = new_cell("", cell_id=touched)
        after = _places(writer)
        after.pop(touched)
        before.pop(touched, None)
        assert after == before
        _assert_index_is_the_document(writer)
    assert _sync(*models) == writer.cell_ids()


def test_a_cell_aimed_between_cells_of_one_index_goes_beside_them(model):
    models, twins = _twins(model, 4)
    writer = models[0]
    first, last = writer.cell_ids()[0], writer.cell_ids()[-1]
    assert writer.cell_ids() == [first, *twins, last]
    # An insert goes to the nearer end; after the last when both are as near.
    writer.insert_cell(2, "", cell_id="near-start")
    assert writer.cell_ids() == [first, "near-start", *twins, last]
    writer.insert_cell(5, "", cell_id="near-end")
    assert writer.cell_ids() == [first, "near-start", *twins, "near-end", last]
    writer.insert_cell(4, "", cell_id="middle")
    assert writer.cell_ids() == [first, "near-start", *twins, "middle", "near-end", last]
    # A replaced cell is deleted and inserted: the same rule.
    writer[3] = new_cell("", cell_id="replaced")
    rest = [twins[0], twins[2], twins[3]]
    assert writer.cell_ids() == [first, "near-start", "replaced", *rest, "middle", "near-end", last]
    # A move goes past them, in its direction: one step up or down always moves the cell.
    writer.move_cell("middle", 5)
    assert writer.cell_ids() == [first, "near-start", "replaced", "middle", *rest, "near-end", last]
    writer.move_cell("middle", 4)
    assert writer.cell_ids() == [first, "near-start", "replaced", *rest, "middle", "near-end", last]
    writer.move_cell(0, 3)
    assert writer.cell_ids() == ["near-start", "replaced", *rest, first, "middle", "near-end", last]
    _assert_index_is_the_document(writer)
    assert _sync(*models) == writer.cell_ids()
    # A cell of them that moves gets an index of its own: the place beside it is then exact.
    writer.move_cell(twins[2], 2)
    assert writer.cell_ids()[:5] == ["near-start", "replaced", twins[2], twins[0], twins[3]]
    writer.insert_cell(3, "", cell_id="exact")
    assert writer.cell_ids()[:6] == ["near-start", "replaced", twins[2], "exact", twins[0], twins[3]]
    _assert_index_is_the_document(writer)
    assert _sync(*models) == writer.cell_ids()


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_many_replicas_insert_delete_and_move_at_the_same_places(model, seed):
    """Rounds of edits made at the same time on many replicas, aimed at the
    same places. After every round the replicas hold the same notebook: every
    cell inserted and not deleted once, no deleted cell.

    A cell is deleted by one replica and, in that round, moved by none: a
    move of the deleted cell itself may bring it back, by design."""
    import random

    rng = random.Random(seed)
    for number in range(6):
        model.add_cell(f"cell {number}", cell_id=f"start-{number}")
    models = _replicas(model, 12)
    alive = set(model.cell_ids())
    for round_number in range(25):
        ids = models[0].cell_ids()
        hot = rng.randrange(len(ids) + 1)
        doomed = set(rng.sample(ids, max(0, min(len(ids) - 2, 3))))
        movable = [cell for cell in ids if cell not in doomed]
        deleters = iter(doomed)
        for number, replica in enumerate(models):
            kind = rng.choice(("insert", "insert", "insert", "delete", "move"))
            if kind == "delete":
                cell = next(deleters, None)
                if cell is not None:
                    replica.delete_cell(cell)
                    alive.discard(cell)
                    continue
                kind = "insert"
            if kind == "move":
                replica.move_cell(rng.choice(movable), min(len(replica) - 1, max(0, hot + rng.randrange(-1, 2))))
            else:
                at = min(len(replica), max(0, hot + rng.randrange(-1, 2)))
                alive.add(replica.insert_cell(at, "", cell_id=f"r{round_number}-{number}"))
        ids = _sync(*models)
        assert len(ids) == len(set(ids))
        assert set(ids) == alive, (round_number, sorted(set(ids) - alive), sorted(alive - set(ids)))
