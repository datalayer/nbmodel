/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * JupyterLab on Loro: a shared notebook for JupyterLab's models and its
 * CodeMirror binding with remote carets. No room, no connection: the
 * notebook follows the Loro document it is given, and shows the presence it
 * is given (`LoroNotebook.setPresence`). The provider that keeps it in a
 * room is `LoroNotebookProvider` of `@datalayer/loro-sync/jupyter`. It needs `@jupyter/ydoc` (for its interfaces only),
 * `@lumino/signaling`, `@lumino/coreutils`, `@codemirror/state` and
 * `@codemirror/view`: optional peers, which a JupyterLab application has.
 */

export {
  LoroBaseCell,
  LoroCodeCell,
  LoroMarkdownCell,
  LoroNotebook,
  LoroRawCell,
  LoroUndoManager,
  NO_UNDO_PREFIX,
  ORIGIN_EDIT,
  ORIGIN_NO_UNDO,
  ORIGIN_SILENT,
  isLoroCell,
  type LoroCell,
  type LoroNotebookOptions,
  type UndoSelectionSource,
  type UndoStackItem,
} from './LoroNotebook';
export {
  LoroAwareness,
  toJupyterUser,
  toPresenceUser,
  type AwarenessChange,
  type AwarenessState,
  type JupyterUser,
} from './awareness';
export { CellPresence } from './cellPresence';
export { loroBinding, loroCollaboration, loroCursors, loroSyncAnnotation } from './codemirror';
export type {
  NotebookCollaborator,
  NotebookPeer,
  NotebookPresence,
  NotebookPresenceState,
  NotebookSelection,
  PresenceEvent,
  PresenceUser,
} from './presence';
