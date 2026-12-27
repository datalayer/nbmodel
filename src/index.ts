/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The notebook mapping on Loro: where a notebook is kept in a Loro document
 * and the model that reads and edits it, to and from nbformat. The mapping
 * only: no room, no connection, no sync (that is `@datalayer/loro-sync`,
 * which uses this package). It imports neither React, nor JupyterLab, nor
 * CodeMirror: the JupyterLab shared model and its editor binding are in
 * `@datalayer/nbmodel/jupyter`.
 */

export * from './notebook';
