# Copyright (c) 2025-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""The notebook model."""

from collections.abc import MutableSequence

import pytest
from loro import ExportMode, LoroDoc, LoroList, LoroMap, LoroText

from loro_sync import protocol
from loro_sync.kinds import KindHandler

from nbmodel import NotebookHandler, NotebookModel, new_cell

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
    NotebookHandler().seed(model.doc)
    model.doc.commit()
    return model


def test_nbformat_round_trip(model):
    model.from_dict(NOTEBOOK)
    assert model.as_dict() == NOTEBOOK
    # Through a snapshot, as a room would send it.
    other = NotebookModel()
    other.doc.import_(model.doc.export(ExportMode.Snapshot()))
    assert other.as_dict() == NOTEBOOK
    assert protocol.read_kind(other.doc) == "notebook"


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
    assert doc.get_map("meta").get_deep_value() == {"kind": "notebook", "schema": 1}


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
    model.doc.import_with(other.doc.export(ExportMode.Updates(model.doc.oplog_vv)), protocol.REMOTE_ORIGIN)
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


def test_the_handler_is_the_notebook_kind():
    handler = NotebookHandler()
    assert isinstance(handler, KindHandler)
    assert handler.kind == protocol.KIND_NOTEBOOK and handler.seeds and handler.canonical
    doc = LoroDoc()
    handler.import_canonical(doc, NOTEBOOK)
    doc.commit()
    assert handler.export_canonical(doc) == NOTEBOOK
    with pytest.raises(ValueError):
        handler.import_canonical(LoroDoc(), {"cells": "no"})
