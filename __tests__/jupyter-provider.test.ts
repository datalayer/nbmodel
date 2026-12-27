/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import type { NotebookChange } from '@jupyter/ydoc';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  LoroCodeCell,
  LoroNotebook,
  LoroNotebookProvider,
  doorRoom,
  jupyterServerRoom,
  roomOfDoor,
} from '../src/jupyter';
import { NotebookModel, type NotebookJSON } from '../src/notebook';
import { startRelayServer, type RelayServer } from '@datalayer/loro-sync/server';

const ada = { id: 'ada', name: 'Ada', color: '#d1242f' };
const bob = { id: 'bob', name: 'Bob', color: '#0969da' };

const CELLS = 1000;
const BIG: NotebookJSON = {
  nbformat: 4,
  nbformat_minor: 5,
  metadata: {},
  cells: Array.from({ length: CELLS }, (_unused, index) => ({
    id: `c${index}`,
    cell_type: 'code' as const,
    source: `x_${index} = ${index}\nprint(x_${index})\n`,
    metadata: {},
    execution_count: index,
    outputs: [{ output_type: 'stream', name: 'stdout', text: `${index}\n` }],
  })),
};

const until = async (condition: () => boolean, ms = 5000) => {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > ms) {
      throw new Error('timed out');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe('LoroNotebookProvider against the relay', () => {
  let server: RelayServer;
  const providers: LoroNotebookProvider[] = [];

  const open = (options: Partial<ConstructorParameters<typeof LoroNotebookProvider>[0]> & { id?: string; token?: string } = {}) => {
    const { id = 'nb', token, ...rest } = options;
    const provider = new LoroNotebookProvider({
      notebook: new LoroNotebook(),
      user: ada,
      room: { url: server.url, id, token },
      join: { presenceThrottleMs: 0, reconnectMinMs: 10, reconnectMaxMs: 20 },
      ...rest,
    });
    providers.push(provider);
    return provider;
  };

  beforeAll(async () => {
    server = await startRelayServer({
      port: 0,
      host: '127.0.0.1',
      authorize: ({ token }) => (token === 'nope' ? false : { readOnly: token === 'reader' }),
      seed: (doc, kind, id) => {
        if (kind !== 'notebook') {
          return;
        }
        const model = new NotebookModel(doc);
        model.setState('document_id', id);
        if (id === 'big') {
          model.fromJSON(BIG);
        } else {
          model.fromJSON({
            cells: [
              { id: 'one', cell_type: 'code', source: 'print(1)', metadata: {}, outputs: [], execution_count: null },
            ],
          });
        }
        model.dispose();
      },
    });
  });

  afterEach(() => {
    while (providers.length > 0) {
      const provider = providers.pop()!;
      provider.dispose();
      provider.notebook.dispose();
    }
  });

  afterAll(async () => {
    await server.close();
  });

  it('joins the room, loads the notebook as one change and says when it is ready', async () => {
    const provider = open();
    const statuses: string[] = [provider.status];
    provider.on('status', (status) => statuses.push(status));
    const told: NotebookChange[] = [];
    provider.notebook.changed.connect((_sender, change) => told.push(change));
    expect(provider.synced).toBe(false);
    await provider.ready;
    expect(provider.synced).toBe(true);
    expect(provider.readOnly).toBe(false);
    expect(statuses).toEqual(['connecting', 'connected']);
    expect(provider.notebook.cells.map((cell) => cell.id)).toEqual(['one']);
    expect(told.filter((change) => change.cellsChange)).toEqual([
      { cellsChange: [{ insert: provider.notebook.cells }] },
    ]);
    // What the server-side execution names the room by.
    expect(provider.notebook.getState('document_id')).toBe('nb');
    expect(provider.room!.id).toBe('nb');
  });

  it('two providers: edits, outputs and presence travel', async () => {
    const first = open({ id: 'pair' });
    const second = open({ id: 'pair', user: bob });
    await Promise.all([first.ready, second.ready]);
    const cell = first.notebook.cells[0] as LoroCodeCell;
    const mirror = second.notebook.cells[0] as LoroCodeCell;
    cell.updateSource(6, 7, '2');
    cell.setOutputs([{ output_type: 'stream', name: 'stdout', text: '2\n' }]);
    await until(() => mirror.getSource() === 'print(2)' && mirror.getOutputs().length === 1);
    expect(mirror.getOutputs()).toEqual([{ output_type: 'stream', name: 'stdout', text: '2\n' }]);
    // Whoever opened the notebook is seen, before any caret is placed.
    await until(() => first.notebook.awareness.getStates().size === 2);
    expect(second.notebook.presence!.peers().map((peer) => peer.name)).toEqual(['Ada']);
    expect(second.notebook.cellPresence.collaboratorsIn('one')).toEqual([]);
    first.notebook.presence!.setLocal({ selection: { cell: 'one', anchor: cell.handle.cursorAt(3)!, focus: cell.handle.cursorAt(3)! }, focused: true });
    await until(() => second.notebook.cellPresence.collaboratorsIn('one').length === 1);
    expect(second.notebook.cellPresence.collaboratorsIn('one')[0].name).toBe('Ada');
    const users = Array.from(second.notebook.awareness.getStates().values()) as Array<{ user: { display_name: string } }>;
    expect(users.map((state) => state.user.display_name).sort()).toEqual(['Ada', 'Bob']);
    // Leaving withdraws the presence at once.
    first.dispose();
    await until(() => second.notebook.cellPresence.collaboratorsIn('one').length === 0);
    expect(first.status).toBe('closed');
    expect(first.notebook.presence).toBeNull();
  });

  it('a viewer is read-only: the host is told, the room refuses its edits', async () => {
    const writer = open({ id: 'guarded' });
    const reader = open({ id: 'guarded', token: 'reader', user: bob });
    const readOnly: boolean[] = [];
    reader.on('readOnly', (value) => readOnly.push(value));
    await Promise.all([writer.ready, reader.ready]);
    expect(reader.readOnly).toBe(true);
    expect(readOnly).toEqual([true]);
    expect(writer.readOnly).toBe(false);
    reader.notebook.cells[0].updateSource(0, 0, 'x');
    writer.notebook.cells[0].updateSource(0, 0, 'w');
    await until(() => reader.notebook.cells[0].getSource().includes('w'));
    expect(writer.notebook.cells[0].getSource()).toBe('wprint(1)');
  });

  it('a refused room rejects `ready` and tells the error', async () => {
    const provider = open({ id: 'refused', token: 'nope' });
    const errors: unknown[] = [];
    provider.on('error', (error) => errors.push(error));
    await expect(provider.ready).rejects.toMatchObject({ fatal: true });
    expect(provider.status).toBe('closed');
    expect(errors).toHaveLength(1);
    // Left usable: not suspended.
    expect(provider.notebook.cells).toEqual([]);
    expect(() => provider.notebook.model).not.toThrow();
  });

  it('a resolver that fails rejects `ready`', async () => {
    const provider = open({
      room: async () => {
        throw new Error('no door');
      },
    });
    await expect(provider.ready).rejects.toThrow('no door');
    expect(provider.status).toBe('closed');
    expect((provider.error as Error).message).toBe('no door');
  });

  it('reconnects by itself and catches up', async () => {
    const first = open({ id: 'drops' });
    const second = open({ id: 'drops', user: bob });
    await Promise.all([first.ready, second.ready]);
    const synced: boolean[] = [];
    first.on('synced', (value) => synced.push(value));
    first.room!.disconnect();
    expect(first.synced).toBe(false);
    first.notebook.cells[0].updateSource(0, 0, 'offline ');
    second.notebook.cells[0].updateSource(8, 8, ' # online');
    first.room!.connect();
    await until(() => first.synced);
    await until(() => second.notebook.cells[0].getSource() === 'offline print(1) # online');
    expect(first.notebook.cells[0].getSource()).toBe('offline print(1) # online');
    expect(synced).toEqual([false, true]);
    // The reconnection sent a version, not the document, and nothing was read again.
    expect(first.room!.stats.snapshotsReceived).toBe(1);
  });

  it(`opens a ${CELLS}-cell notebook with one snapshot and no traffic per cell`, async () => {
    // Loaded once by the relay before the measure.
    const warm = open({ id: 'big' });
    await warm.ready;
    const start = performance.now();
    const provider = open({ id: 'big', user: bob });
    let told = 0;
    provider.notebook.changed.connect(() => told++);
    await provider.ready;
    const elapsed = performance.now() - start;
    const stats = provider.room!.stats;
    expect(provider.notebook.cells).toHaveLength(CELLS);
    // The sync request, the presence request and the presence: the same for any number of cells.
    expect(stats.framesSent).toBeLessThanOrEqual(4);
    expect(stats.snapshotsReceived).toBe(1);
    expect(stats.updatesReceived).toBe(0);
    expect(stats.updatesSent).toBe(0);
    expect(told).toBeLessThanOrEqual(4);

    const cell = provider.notebook.cells[500];
    const mirror = warm.notebook.cells[500];
    const sentBefore = stats.framesSent;
    const typed = performance.now();
    cell.updateSource(0, 0, '#');
    await until(() => mirror.getSource().startsWith('#'));
    const roundTrip = performance.now() - typed;
    expect(provider.room!.stats.framesSent - sentBefore).toBe(1);

    console.log(
      `[bench] provider: ${CELLS} cells open in ${elapsed.toFixed(1)} ms over a local WebSocket ` +
        `(${sentBefore} frames sent, ${stats.framesReceived} received, ` +
        `${(stats.bytesReceived / 1024).toFixed(0)} KiB); ` +
        `a keystroke reaches the other editor in ${roundTrip.toFixed(1)} ms, one frame`,
    );
    expect(elapsed).toBeLessThan(2000);
  });
});

describe('where the room is', () => {
  it('a Jupyter server: the session route answers the room', async () => {
    const calls: Array<{ url: string; init: { method: string; body: string; headers: Record<string, string> } }> = [];
    const address = await jupyterServerRoom({
      baseUrl: 'http://localhost:8888/base/',
      path: 'folder/my notebook.ipynb',
      token: 'secret',
      fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response(JSON.stringify({ roomId: 'file-1', fileId: 'file-1', format: 'json', type: 'notebook' }));
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://localhost:8888/base/api/loro/session/folder/my%20notebook.ipynb');
    expect(calls[0].init.method).toBe('PUT');
    expect(JSON.parse(calls[0].init.body)).toEqual({ format: 'json', type: 'notebook' });
    expect(calls[0].init.headers['Authorization']).toBe('token secret');
    expect(address).toEqual({ url: 'ws://localhost:8888/base/api/loro/ws', id: 'file-1', token: 'secret' });
    await expect(
      jupyterServerRoom({
        baseUrl: 'https://hub/user/x',
        path: 'missing.ipynb',
        fetch: async () => new Response('', { status: 404 }),
      }),
    ).rejects.toThrow(/refused the Loro session of "missing.ipynb" \(404\)/);
  });

  it('a door: the endpoint, the access and a token renewed at each reconnection', async () => {
    const answer = {
      endpoint: '/api/spacer/v1/sync/ws/notebook/01ABC',
      kind: 'notebook',
      token: 't1',
      access: 'view',
    };
    expect(roomOfDoor(answer, { id: '01ABC', origin: 'https://cloud.example' })).toEqual({
      url: 'wss://cloud.example/api/spacer/v1/sync/ws',
      id: '01ABC',
      token: 't1',
      readOnly: true,
    });
    expect(
      roomOfDoor({ ...answer, endpoint: 'ws://rooms.example/sync/ws', access: 'update' }, { id: '01ABC', origin: 'x' }),
    ).toMatchObject({ url: 'ws://rooms.example/sync/ws', readOnly: false });
    expect(() => roomOfDoor({ ...answer, kind: 'deck' }, { id: '01ABC', origin: 'x' })).toThrow(/not a notebook/);
    expect(() => roomOfDoor({ ...answer, access: 'own' }, { id: '01ABC', origin: 'x' })).toThrow(/access/);
    expect(() => roomOfDoor({ ...answer, token: '' }, { id: '01ABC', origin: 'x' })).toThrow(/no token/);
    expect(() => roomOfDoor({}, { id: '01ABC', origin: 'x' })).toThrow(/where the room is/);

    let asked = 0;
    const resolve = doorRoom({
      doorUrl: 'https://cloud.example/api/spacer/v1/sync/notebook/01ABC',
      id: '01ABC',
      fetchDoor: async () => ({ ...answer, token: `t${++asked}` }),
    });
    const address = await resolve();
    expect(address.url).toBe('wss://cloud.example/api/spacer/v1/sync/ws');
    const token = address.token as () => Promise<string>;
    // The first connection uses the answer that located the room; a reconnection asks again.
    expect(await token()).toBe('t1');
    expect(await token()).toBe('t2');
    expect(asked).toBe(2);
  });
});
