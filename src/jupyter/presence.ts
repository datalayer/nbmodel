/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * What a shared notebook asks of the presence it is given
 * (`LoroNotebook.setPresence`): who is in the notebook and in which cell.
 * These are shapes only. This package publishes nothing and holds no
 * connection: the presence of a `@datalayer/loro-sync` room has this shape,
 * and is what a host passes.
 */

/** Who a peer is. The same for every tab and device of one person. */
export type PresenceUser = {
  id: string;
  name: string;
  color: string;
  avatarUrl?: string;
};

/**
 * Where a peer is in the notebook: the cell, and a caret or a range in its
 * source as base64 encoded Loro cursors on the cell's source text.
 */
export type NotebookSelection = { cell: string; anchor?: string; focus?: string };

/** What one peer published. */
export type NotebookPresenceState = {
  user: PresenceUser;
  kind: string;
  selection: NotebookSelection | null;
  focused: boolean;
  at: number;
};

/** One connection of a collaborator: a tab, a device. */
export type NotebookPeer = {
  peerId: string;
  selection: NotebookSelection | null;
  focused: boolean;
  at: number;
};

/** A person in the notebook, however many tabs or devices they have open. */
export type NotebookCollaborator = {
  id: string;
  name: string;
  color: string;
  avatarUrl?: string;
  peerIds: string[];
  selection: NotebookSelection | null;
  focused: boolean;
  peers: NotebookPeer[];
};

export type PresenceEvent = {
  added: string[];
  updated: string[];
  removed: string[];
  /** True when the change is the local peer's own. */
  local: boolean;
};

/** The presence a shared notebook reads and writes. */
export interface NotebookPresence {
  /** The local peer id, as a decimal string. */
  readonly peerId: string;
  getUser(): PresenceUser;
  setUser(user: PresenceUser): void;
  /** The local peer's state as last set. */
  local(): NotebookPresenceState | null;
  setLocal(patch: { selection?: NotebookSelection | null; focused?: boolean }): void;
  /** Every published state by peer id, the local one included. */
  states(): Map<string, NotebookPresenceState>;
  /** The others, one entry per user id. */
  peers(): NotebookCollaborator[];
  subscribe(listener: (event: PresenceEvent) => void): () => void;
}
