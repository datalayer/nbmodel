/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * A `LoroNotebook` in its room: the provider finds where the room is, joins
 * it over one WebSocket, and says when the notebook is loaded, whether it
 * may be edited, and when the connection drops and comes back.
 *
 * The first load is one snapshot frame, imported while the notebook is not
 * following the document and read once: opening a large notebook sends and
 * receives nothing per cell.
 */

import type { PresenceUser } from '@datalayer/loro-sync';
import {
  type JoinRoomOptions,
  type Room,
  type RoomError,
  type RoomStatus,
  type TokenSource,
  joinRoom,
} from '@datalayer/loro-sync';
import type { LoroNotebook } from './LoroNotebook';

const KIND = 'notebook';

/** Where a notebook's room is. */
export type NotebookRoomAddress = {
  /** The base URL of the rooms: the room is at `<url>/notebook/<id>`. */
  url: string;
  id: string;
  /** Sent as `?token=`. A function is called at every connection, so an expired token is renewed. */
  token?: TokenSource;
  /** What the host already knows of its access. The server has the last word. */
  readOnly?: boolean;
};

/** Finds where a notebook's room is: asked once, when the provider connects. */
export type NotebookRoomResolver = () => NotebookRoomAddress | Promise<NotebookRoomAddress>;

export type LoroNotebookProviderOptions = {
  notebook: LoroNotebook;
  /** The room, or what finds it (a session route, a door). */
  room: NotebookRoomAddress | NotebookRoomResolver;
  /** Who the local user is, for presence. */
  user: PresenceUser;
  /** Connect at once. Default true; with false, call `connect()`. */
  connect?: boolean;
  /** Options of the room: flush, presence throttle, reconnection delays, the WebSocket class. */
  join?: Partial<
    Pick<
      JoinRoomOptions<'notebook'>,
      | 'flush'
      | 'crossTab'
      | 'presenceThrottleMs'
      | 'presenceTimeoutMs'
      | 'pingIntervalMs'
      | 'reconnectMinMs'
      | 'reconnectMaxMs'
      | 'WebSocket'
    >
  >;
};

export type ProviderEvents = {
  status: RoomStatus;
  synced: boolean;
  readOnly: boolean;
  error: Error | RoomError;
};

export class LoroNotebookProvider {
  readonly notebook: LoroNotebook;
  private readonly options: LoroNotebookProviderOptions;
  private _room: Room<'notebook'> | null = null;
  private _status: RoomStatus = 'disconnected';
  private _error: Error | RoomError | null = null;
  private _isDisposed = false;
  private started = false;
  private loaded = false;
  private offs: Array<() => void> = [];
  private listeners: { [E in keyof ProviderEvents]: Set<(value: ProviderEvents[E]) => void> } = {
    status: new Set(),
    synced: new Set(),
    readOnly: new Set(),
    error: new Set(),
  };
  private resolveReady!: () => void;
  private rejectReady!: (reason: unknown) => void;
  /** Resolves when the notebook holds what its room holds; rejects when the room cannot be joined. */
  readonly ready: Promise<void>;

  constructor(options: LoroNotebookProviderOptions) {
    this.options = options;
    this.notebook = options.notebook;
    this.ready = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    // A host that does not wait for `ready` is told through `error`.
    this.ready.catch(() => undefined);
    if (options.connect !== false) {
      // A failure is told through `ready` and `error`.
      this.connect().catch(() => undefined);
    }
  }

  /** The room, once its address is known. */
  get room(): Room<'notebook'> | null {
    return this._room;
  }

  get status(): RoomStatus {
    return this._status;
  }

  /** True while the notebook and the server hold the same document. */
  get synced(): boolean {
    return this._room?.synced ?? false;
  }

  /** True when the server lets this connection view only: the host makes the notebook read-only. */
  get readOnly(): boolean {
    return this._room?.readOnly ?? false;
  }

  get error(): Error | RoomError | null {
    return this._error;
  }

  get isDisposed(): boolean {
    return this._isDisposed;
  }

  on<E extends keyof ProviderEvents>(event: E, listener: (value: ProviderEvents[E]) => void): () => void {
    const set = this.listeners[event] as Set<(value: ProviderEvents[E]) => void>;
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  /** Find the room and join it. The room reconnects by itself after that. */
  async connect(): Promise<void> {
    if (this._isDisposed) {
      throw new Error('nbmodel: the provider is disposed');
    }
    if (this.started) {
      return this.ready;
    }
    this.started = true;
    this.setStatus('connecting');
    let address: NotebookRoomAddress;
    try {
      const source = this.options.room;
      address = typeof source === 'function' ? await source() : source;
      if (!address || !address.url || !address.id) {
        throw new Error("nbmodel: a notebook's room needs its address: `url` and `id`");
      }
    } catch (error) {
      if (!this._isDisposed) {
        this.fail(error instanceof Error ? error : new Error(String(error)));
      }
      return this.ready;
    }
    if (this._isDisposed) {
      return this.ready;
    }
    const notebook = this.notebook;
    // The first load is imported without being told change by change, and read once.
    notebook.suspend();
    const room = joinRoom<'notebook'>({
      ...this.options.join,
      url: address.url,
      kind: KIND,
      id: address.id,
      token: address.token,
      readOnly: address.readOnly,
      user: this.options.user,
      doc: notebook.doc,
    });
    this._room = room;
    notebook.setPresence(room.presence as never);
    // Here, in no cell yet: the others see who opened the notebook before a caret is placed.
    room.presence.setLocal({ selection: null });
    this.offs = [
      room.on('status', (status) => {
        this.setStatus(status);
        if (status === 'closed') {
          // The room stopped by itself (refused, unknown): its presence is let
          // go of here, with the timer its store keeps.
          notebook.setPresence(null);
          room.presence.destroy();
        }
        if (status === 'closed' && !this.loaded) {
          notebook.resume();
          this.rejectReady(this._error ?? new Error('nbmodel: the room closed before it synced'));
        }
      }),
      room.on('synced', (synced) => {
        if (synced && !this.loaded) {
          this.loaded = true;
          notebook.resume();
          this.resolveReady();
        }
        if (synced) {
          this._error = null;
        }
        this.emit('synced', synced);
      }),
      room.on('readOnly', (readOnly) => this.emit('readOnly', readOnly)),
      room.on('error', (error) => {
        this._error = error;
        this.emit('error', error);
      }),
    ];
    this.setStatus(room.status);
    if (room.readOnly) {
      this.emit('readOnly', true);
    }
    return this.ready;
  }

  /** Leave the room: presence withdrawn, connection closed. The notebook keeps what it holds. */
  dispose(): void {
    if (this._isDisposed) {
      return;
    }
    this._isDisposed = true;
    this.offs.forEach((off) => off());
    this.offs = [];
    const room = this._room;
    this._room = null;
    if (room) {
      room.close();
    }
    if (!this.notebook.isDisposed) {
      this.notebook.setPresence(null);
      this.notebook.resume();
    }
    if (!this.loaded) {
      this.rejectReady(new Error('nbmodel: the provider was disposed before the room synced'));
    }
    this._status = 'closed';
    (Object.keys(this.listeners) as Array<keyof ProviderEvents>).forEach((event) => {
      this.listeners[event].clear();
    });
  }

  private fail(error: Error): void {
    this._error = error;
    this.emit('error', error);
    this.setStatus('closed');
    this.rejectReady(error);
  }

  private setStatus(status: RoomStatus): void {
    if (this._status !== status) {
      this._status = status;
      this.emit('status', status);
    }
  }

  private emit<E extends keyof ProviderEvents>(event: E, value: ProviderEvents[E]): void {
    for (const listener of Array.from(this.listeners[event])) {
      (listener as (value: ProviderEvents[E]) => void)(value);
    }
  }
}

function trimSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}

function toWebSocketUrl(url: string): string {
  return url.replace(/^http/, 'ws');
}

export type JupyterServerRoomOptions = {
  /** The Jupyter server's base URL, `http(s)://host/base/`. */
  baseUrl: string;
  /** Its WebSocket base URL. Default: `baseUrl` with the `ws(s)` scheme. */
  wsUrl?: string;
  /** The notebook's path on the server. */
  path: string;
  /** The server's token: sent with the session request and as the room's `?token=`. */
  token?: string;
  /**
   * How the session request is made. Default: `fetch`, with the token as an
   * `Authorization` header. JupyterLab gives its own, which also sends the
   * login cookie and the XSRF token.
   */
  fetch?: (url: string, init: { method: string; body: string; headers: Record<string, string> }) => Promise<Response>;
};

/** What `PUT /api/loro/session/{path}` answers. */
export type JupyterServerSession = { roomId: string; fileId?: string; format: string; type: string };

/**
 * The room of a notebook of a Jupyter server running
 * `jupyter-server-nbmodel` with its Loro backend: asks
 * `PUT /api/loro/session/{path}`, the room is then at
 * `/api/loro/ws/notebook/{roomId}`. `roomId` is also the `document_id` of
 * the server-side execution requests.
 */
export async function jupyterServerRoom(options: JupyterServerRoomOptions): Promise<NotebookRoomAddress> {
  const base = trimSlashes(options.baseUrl);
  const path = options.path
    .split('/')
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join('/');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) {
    headers['Authorization'] = `token ${options.token}`;
  }
  const request = options.fetch ?? ((url, init) => fetch(url, init));
  const response = await request(`${base}/api/loro/session/${path}`, {
    method: 'PUT',
    body: JSON.stringify({ format: 'json', type: KIND }),
    headers,
  });
  if (!response.ok) {
    throw new Error(
      `The Jupyter server refused the Loro session of "${options.path}" (${response.status}). ` +
        'It needs jupyter-server-nbmodel with the loro collaboration backend.',
    );
  }
  const session = (await response.json()) as Partial<JupyterServerSession>;
  if (typeof session.roomId !== 'string' || !session.roomId) {
    throw new Error(`The Jupyter server answered no room for "${options.path}".`);
  }
  return {
    url: `${trimSlashes(options.wsUrl ?? toWebSocketUrl(base))}/api/loro/ws`,
    id: session.roomId,
    ...(options.token ? { token: options.token } : {}),
  };
}

/** What a door answers for a notebook: where its room is, and what the person may do in it. */
export type NotebookDoorAnswer = {
  /** The room's path or URL: `…/notebook/<id>`, or the base the room is under. */
  endpoint: string;
  kind: string;
  token: string;
  access: 'update' | 'view';
};

/**
 * The room a door answered (`{endpoint, kind, token, access}`), for the
 * notebook `id`. `origin` is the host the door was asked on, for an
 * endpoint that is a path. Refuses an answer that is not a notebook's.
 * `token`, when given, is used in place of the answer's: a function that
 * asks the door again, so a token that expired is renewed at a reconnection.
 */
export function roomOfDoor(
  answer: unknown,
  room: { id: string; origin: string; token?: TokenSource },
): NotebookRoomAddress {
  const door = answer as Partial<NotebookDoorAnswer> | null;
  if (!door || typeof door !== 'object' || typeof door.endpoint !== 'string' || !door.endpoint) {
    throw new Error('The door did not answer where the room is.');
  }
  if (door.kind !== KIND) {
    throw new Error(`The door answered a ${String(door.kind)}, not a notebook.`);
  }
  if (door.access !== 'update' && door.access !== 'view') {
    throw new Error(`The door answered an access this notebook does not know: ${String(door.access)}.`);
  }
  if (room.token === undefined && (typeof door.token !== 'string' || !door.token)) {
    throw new Error('The door answered no token.');
  }
  const endpoint = trimSlashes(door.endpoint.split('?')[0]);
  const absolute = /^(wss?|https?):\/\//.test(endpoint)
    ? endpoint
    : `${trimSlashes(room.origin)}/${endpoint.replace(/^\/+/, '')}`;
  // The room is at `<url>/notebook/<id>`: an endpoint that already ends so is cut back to its base.
  const suffix = `/${KIND}/${encodeURIComponent(room.id)}`;
  const url = absolute.endsWith(suffix) ? absolute.slice(0, -suffix.length) : absolute;
  return {
    url: toWebSocketUrl(url),
    id: room.id,
    token: room.token ?? door.token,
    readOnly: door.access === 'view',
  };
}

export type DoorRoomOptions = {
  /** The door's URL, such as `https://<host>/api/spacer/v1/sync/notebook/<id>`. */
  doorUrl: string;
  /** The notebook's id: the id of its room. */
  id: string;
  /** Asks the door as the signed-in user and returns its JSON answer. */
  fetchDoor: (url: string) => Promise<unknown>;
};

/**
 * A resolver for a notebook behind a door: the door is asked when the
 * provider connects, and again for a token at each reconnection.
 */
export function doorRoom(options: DoorRoomOptions): NotebookRoomResolver {
  return async () => {
    let first: unknown = await options.fetchDoor(options.doorUrl);
    const origin = new URL(options.doorUrl).origin;
    const address = roomOfDoor(first, { id: options.id, origin });
    return {
      ...address,
      token: async () => {
        // The first connection uses the answer that located the room.
        const answer = first ?? (await options.fetchDoor(options.doorUrl));
        first = null;
        return roomOfDoor(answer, { id: options.id, origin }).token as string;
      },
    };
  };
}
