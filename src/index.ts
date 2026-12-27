/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The notebook model on Loro: the schema of a notebook's room and the model
 * that reads and edits it, to and from nbformat. It imports neither React,
 * nor JupyterLab, nor CodeMirror: the JupyterLab shared model, its editor
 * binding and the room provider are in `@datalayer/nbmodel/jupyter`.
 */

export * from './notebook';
