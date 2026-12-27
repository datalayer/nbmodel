/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The room's presence in the shape of a Yjs `Awareness`, for the JupyterLab
 * code that asks a shared model for one: who is here (`getStates`), who the
 * local user is (`setLocalStateField('user', …)`), and `change` events.
 *
 * Only the user is published, through the room's presence. The other
 * fields a caller sets are kept for it to read back and go nowhere: the
 * caret is published by the editor binding as Loro cursors, not from here.
 */

import type { NotebookSelection, Presence, PresenceEvent, PresenceUser } from '@datalayer/loro-sync';

/** A user as JupyterLab describes one (`User.IIdentity`). */
export type JupyterUser = {
  username: string;
  name: string;
  display_name: string;
  initials?: string;
  avatar_url?: string;
  color?: string;
};

export type AwarenessState = { user?: JupyterUser; [field: string]: unknown };

export type AwarenessChange = { added: number[]; updated: number[]; removed: number[] };

type AwarenessListener = (change: AwarenessChange, origin: unknown) => void;

const DEFAULT_COLOR = '#0969da';

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

/** A presence user as a JupyterLab identity. */
export function toJupyterUser(user: PresenceUser): JupyterUser {
  return {
    username: user.id,
    name: user.name,
    display_name: user.name,
    initials: initialsOf(user.name),
    color: user.color,
    ...(user.avatarUrl ? { avatar_url: user.avatarUrl } : {}),
  };
}

/** A JupyterLab identity as a presence user. */
export function toPresenceUser(user: Partial<JupyterUser>): PresenceUser {
  const name = user.display_name || user.name || user.username || 'Anonymous';
  return {
    id: user.username || name,
    name,
    color: user.color || DEFAULT_COLOR,
    ...(user.avatar_url ? { avatarUrl: user.avatar_url } : {}),
  };
}

export class LoroAwareness {
  /** The local client: a number, as Yjs gives one. */
  readonly clientID = 0;
  /** What the code written for Yjs reads the client id from. */
  readonly doc: { clientID: number };
  private readonly peerId: string;
  private presence: Presence<NotebookSelection> | null = null;
  private unsubscribe: (() => void) | null = null;
  private local: AwarenessState | null = {};
  private clients = new Map<string, number>();
  private nextClient = 1;
  private listeners = new Map<string, Set<AwarenessListener>>();

  constructor(peerId: string) {
    this.peerId = peerId;
    this.doc = { clientID: this.clientID };
    this.clients.set(peerId, this.clientID);
  }

  /** @internal Follow the presence of a room; null to follow none. */
  setPresence(presence: Presence<NotebookSelection> | null): void {
    if (presence === this.presence) {
      return;
    }
    this.unsubscribe?.();
    this.unsubscribe = null;
    const before = this.presence ? this.remoteClients() : [];
    this.presence = presence;
    if (presence) {
      const user = this.local?.user;
      if (user) {
        presence.setUser(toPresenceUser(user));
      } else if (this.local) {
        this.local.user = toJupyterUser(presence.getUser());
      }
      this.unsubscribe = presence.subscribe((event) => this.onPresence(event));
    }
    const after = presence ? this.remoteClients() : [];
    const removed = before.filter((client) => !after.includes(client));
    const added = after.filter((client) => !before.includes(client));
    if (removed.length > 0 || added.length > 0) {
      this.emit({ added, updated: [], removed });
    }
  }

  getLocalState(): AwarenessState | null {
    return this.local;
  }

  setLocalState(state: AwarenessState | null): void {
    this.local = state;
    if (state?.user && this.presence) {
      this.presence.setUser(toPresenceUser(state.user));
    }
    this.emit({ added: [], updated: [this.clientID], removed: [] });
  }

  setLocalStateField(field: string, value: unknown): void {
    this.setLocalState({ ...(this.local ?? {}), [field]: value });
  }

  /** Every client's state by client id, the local one included. */
  getStates(): Map<number, AwarenessState> {
    const states = new Map<number, AwarenessState>();
    if (this.local) {
      states.set(this.clientID, this.local);
    }
    if (this.presence) {
      for (const [peerId, state] of this.presence.states()) {
        if (peerId !== this.peerId) {
          states.set(this.clientOf(peerId), { user: toJupyterUser(state.user) });
        }
      }
    }
    return states;
  }

  on(event: 'change' | 'update', listener: AwarenessListener): void {
    let listeners = this.listeners.get(event);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(event, listeners);
    }
    listeners.add(listener);
  }

  off(event: 'change' | 'update', listener: AwarenessListener): void {
    this.listeners.get(event)?.delete(listener);
  }

  destroy(): void {
    this.setPresence(null);
    this.listeners.clear();
  }

  private clientOf(peerId: string): number {
    let client = this.clients.get(peerId);
    if (client === undefined) {
      client = this.nextClient++;
      this.clients.set(peerId, client);
    }
    return client;
  }

  private remoteClients(): number[] {
    const clients: number[] = [];
    if (this.presence) {
      for (const peerId of this.presence.states().keys()) {
        if (peerId !== this.peerId) {
          clients.push(this.clientOf(peerId));
        }
      }
    }
    return clients;
  }

  private onPresence(event: PresenceEvent): void {
    if (event.local) {
      return;
    }
    const clients = (peerIds: string[]) =>
      peerIds.filter((peerId) => peerId !== this.peerId).map((peerId) => this.clientOf(peerId));
    const change = {
      added: clients(event.added),
      updated: clients(event.updated),
      removed: clients(event.removed),
    };
    if (change.added.length > 0 || change.updated.length > 0 || change.removed.length > 0) {
      this.emit(change);
    }
  }

  private emit(change: AwarenessChange): void {
    for (const event of ['change', 'update']) {
      for (const listener of Array.from(this.listeners.get(event) ?? [])) {
        listener(change, 'local');
      }
    }
  }
}
