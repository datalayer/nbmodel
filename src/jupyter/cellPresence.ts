/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * Who is in which cell of a notebook. An editor asks to be told when
 * someone enters, moves in or leaves its cell: a presence change redraws
 * the editors of the cells concerned, not every editor of the notebook.
 */

import type { Collaborator, NotebookSelection, Presence, PresenceEvent } from '@datalayer/loro-sync';

export class CellPresence {
  private _presence: Presence<NotebookSelection> | null = null;
  private unsubscribe: (() => void) | null = null;
  private listeners = new Map<string, Set<() => void>>();
  /** The cell each peer was last seen in. */
  private cellOfPeer = new Map<string, string>();

  get presence(): Presence<NotebookSelection> | null {
    return this._presence;
  }

  /** Follow the presence of a room; null to follow none. */
  setPresence(presence: Presence<NotebookSelection> | null): void {
    if (presence === this._presence) {
      return;
    }
    this.unsubscribe?.();
    this.unsubscribe = null;
    this._presence = presence;
    const cells = new Set(this.cellOfPeer.values());
    this.cellOfPeer.clear();
    if (presence) {
      this.unsubscribe = presence.subscribe((event) => this.onPresence(event));
      for (const [peerId, state] of presence.states()) {
        const cell = state.selection?.cell;
        if (cell && peerId !== presence.peerId) {
          this.cellOfPeer.set(peerId, cell);
          cells.add(cell);
        }
      }
    }
    cells.forEach((cell) => this.tell(cell));
  }

  /** The others whose selection is in the cell `cellId`, one entry per user. */
  collaboratorsIn(cellId: string): Collaborator<NotebookSelection>[] {
    const presence = this._presence;
    if (!presence) {
      return [];
    }
    return presence.peers().filter((peer) => peer.selection?.cell === cellId);
  }

  /** Be told when someone enters, moves in or leaves the cell `cellId`. */
  subscribe(cellId: string, listener: () => void): () => void {
    let listeners = this.listeners.get(cellId);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(cellId, listeners);
    }
    listeners.add(listener);
    return () => {
      const current = this.listeners.get(cellId);
      if (current) {
        current.delete(listener);
        if (current.size === 0) {
          this.listeners.delete(cellId);
        }
      }
    };
  }

  private onPresence(event: PresenceEvent): void {
    const presence = this._presence;
    if (!presence || event.local) {
      return;
    }
    const states = presence.states();
    const cells = new Set<string>();
    for (const peerId of [...event.added, ...event.updated, ...event.removed]) {
      if (peerId === presence.peerId) {
        continue;
      }
      const before = this.cellOfPeer.get(peerId);
      const after = states.get(peerId)?.selection?.cell;
      if (before) {
        cells.add(before);
      }
      if (after) {
        cells.add(after);
        this.cellOfPeer.set(peerId, after);
      } else {
        this.cellOfPeer.delete(peerId);
      }
    }
    cells.forEach((cell) => this.tell(cell));
  }

  private tell(cellId: string): void {
    const listeners = this.listeners.get(cellId);
    if (listeners) {
      for (const listener of Array.from(listeners)) {
        listener();
      }
    }
  }
}
