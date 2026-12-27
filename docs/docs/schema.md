---
title: Schema
sidebar_position: 2
---

# Schema

What a notebook keeps in its Loro document. The names are the same in
TypeScript and in Python: a document written by one side is read by the
other.

In a room of `loro-sync`, the document also has a root `LoroMap` `meta` =
`{kind: "notebook", schema: 1}`, written by the room server. It is the
room's, not this schema's: the model neither reads nor writes it.

Root `LoroTree` `notebook` with one root node, and root `LoroMap` `state`
(for example `document_id`: what is about the room, not the notebook file).

Root node data:

| Key | Value |
| --- | --- |
| `nbformat`, `nbformat_minor` | numbers |
| `metadata` | `LoroMap` |

The root's children are the cells, in order. Cell node data:

| Key | Value | Cells |
| --- | --- | --- |
| `id` | The nbformat cell id | all |
| `cell_type` | `code` \| `markdown` \| `raw` | all |
| `source` | `LoroText` | all |
| `metadata` | `LoroMap` | all |
| `attachments` | A plain value | markdown, raw, when present |
| `execution_count` | number or null | code |
| `execution_state` | `idle` \| `running`; stored, not exported to nbformat | code |
| `outputs` | `LoroList` of `LoroMap`; a stream output's `text` is a `LoroText` | code |

The server seeds a new room with an empty notebook (one root, no cell).

## To and from nbformat

| | To the room | To nbformat |
| --- | --- | --- |
| A cell's `source` | A string, or a list of strings joined | One string |
| `metadata` (notebook, cell) | Key by key into the `LoroMap` | The map's value |
| `attachments` | Whole, when the cell has some | Present only when stored |
| `execution_count` | As it is | As it is |
| `execution_state` | `idle` for an imported cell | Not exported: an `.ipynb` has no such field |
| An output | Its nbformat fields, as they are | The same fields |
| A stream output's `text` | A `LoroText`, so that it grows as the kernel prints | One string |

A notebook imported and exported again is the same nbformat notebook, with
each `source` and stream `text` as one string.

Text indices: JavaScript counts UTF-16 units, Python Unicode code points. No
index crosses the two here: edits travel as Loro operations, and presence
carries Loro cursors, not offsets.
