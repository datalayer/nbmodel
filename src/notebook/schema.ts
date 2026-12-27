/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Where a notebook keeps its content in the Loro document of its room. The
 * names are shared with the Python package: a room written by one side is
 * read by the other.
 */

/** The kind of a notebook's room. */
export const NOTEBOOK_KIND = 'notebook';

/** A LoroTree with one root node whose children are the cells, in order. */
export const NOTEBOOK_TREE = 'notebook';

/** A root LoroMap of what is about the room, not the notebook file. */
export const NOTEBOOK_STATE = 'state';
