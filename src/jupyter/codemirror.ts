/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * CodeMirror 6 bound to a cell of a `LoroNotebook`.
 *
 * `loroBinding` keeps an editor and the cell's source (a LoroText) equal:
 * what is typed is written as splices, what the room changes is applied to
 * the editor as the same changes, never by replacing the document, so the
 * caret, an open composition (IME) and the scroll position stay where they
 * are. `loroCursors` shows where the others are in the cell and says where
 * the local caret is. They take the place of JupyterLab's `ybinding` and of
 * jupyter-collaboration's remote cursors for a cell that is a Loro one.
 */

import {
  Annotation,
  type ChangeSpec,
  EditorSelection,
  type Extension,
  type Range,
  Transaction,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import type { CellChange } from '@jupyter/ydoc';
import type { Cursor } from 'loro-crdt';
import type { LoroCell } from './LoroNotebook';

/** Marks the transactions the binding dispatched itself: they are not written back to the room. */
export const loroSyncAnnotation = Annotation.define<unknown>();

const cursorsAnnotation = Annotation.define<boolean>();

class LoroSyncPlugin {
  private readonly view: EditorView;
  private readonly cell: LoroCell;
  /** True while the editor's own change is committed: its event is not applied back. */
  private writing = false;
  private destroyed = false;
  private readonly removeSelectionSource: () => void;

  constructor(view: EditorView, cell: LoroCell) {
    this.view = view;
    this.cell = cell;
    if (view.state.doc.toString() !== cell.getSource()) {
      // The room is the truth: an editor created with another document is given the cell's source.
      queueMicrotask(() => this.reset());
    }
    cell.changed.connect(this.onCellChanged, this);
    this.removeSelectionSource = cell.undoManager.addSelectionSource(cell.id, {
      capture: () => this.captureSelection(),
      restore: (cursors) => this.restoreSelection(cursors),
    });
  }

  update(update: ViewUpdate): void {
    if (!update.docChanged) {
      return;
    }
    const local = update.transactions.filter(
      (transaction) => transaction.docChanged && transaction.annotation(loroSyncAnnotation) !== this,
    );
    if (local.length === 0) {
      return;
    }
    this.writing = true;
    try {
      // One commit for the update: one frame to the room, one undo step.
      this.cell.transact(() => {
        const text = this.cell.sourceText;
        for (const transaction of local) {
          // Positions are those of the document before the transaction: shifted by what it already wrote.
          let shift = 0;
          transaction.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
            const insert = inserted.toString();
            text.splice(from + shift, to - from, insert);
            shift += insert.length - (to - from);
          });
        }
      });
    } finally {
      this.writing = false;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.cell.changed.disconnect(this.onCellChanged, this);
    this.removeSelectionSource();
  }

  private reset(): void {
    if (this.destroyed || this.cell.isDisposed) {
      return;
    }
    const source = this.cell.getSource();
    if (this.view.state.doc.toString() !== source) {
      this.view.dispatch({
        changes: { from: 0, to: this.view.state.doc.length, insert: source },
        annotations: [loroSyncAnnotation.of(this), Transaction.addToHistory.of(false)],
      });
    }
  }

  /** A change of the cell that is not this editor's: a collaborator, the server, an undo, another view. */
  private onCellChanged(_cell: unknown, change: CellChange): void {
    const delta = change.sourceChange;
    if (!delta || this.writing) {
      return;
    }
    const changes: ChangeSpec[] = [];
    let position = 0;
    for (const item of delta) {
      if (item.insert != null) {
        changes.push({ from: position, insert: item.insert });
      } else if (item.delete != null) {
        changes.push({ from: position, to: position + item.delete });
        position += item.delete;
      } else {
        position += item.retain ?? 0;
      }
    }
    if (changes.length === 0) {
      return;
    }
    this.view.dispatch({
      changes,
      annotations: [
        loroSyncAnnotation.of(this),
        Transaction.remote.of(true),
        Transaction.addToHistory.of(false),
      ],
    });
  }

  private captureSelection(): { cell: string; cursors: Cursor[] } | null {
    if (!this.view.hasFocus) {
      return null;
    }
    const { anchor, head } = this.view.state.selection.main;
    const text = this.cell.sourceText;
    const cursors = [text.getCursor(anchor), text.getCursor(head)].filter(Boolean) as Cursor[];
    return cursors.length === 2 ? { cell: this.cell.id, cursors } : null;
  }

  private restoreSelection(cursors: Cursor[]): void {
    if (cursors.length < 2) {
      return;
    }
    // After the undo is done: the document is not read while it reverts a step.
    queueMicrotask(() => {
      if (this.cell.isDisposed) {
        return;
      }
      const doc = this.cell.notebook.doc;
      const length = this.view.state.doc.length;
      const offsetOf = (cursor: Cursor): number | null => {
        try {
          const position = doc.getCursorPos(cursor);
          return position ? Math.min(position.offset, length) : null;
        } catch {
          return null;
        }
      };
      const anchor = offsetOf(cursors[0]);
      const head = offsetOf(cursors[1]);
      if (anchor === null || head === null) {
        return;
      }
      this.view.dispatch({
        selection: EditorSelection.single(anchor, head),
        scrollIntoView: true,
        annotations: [loroSyncAnnotation.of(this)],
      });
    });
  }
}

/** White or black, whichever reads on `color` (a `#rrggbb` color; white for any other). */
function labelColor(color: string): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!match) {
    return '#ffffff';
  }
  const [red, green, blue] = [match[1], match[2], match[3]].map((part) => parseInt(part, 16));
  return (red * 299 + green * 587 + blue * 114) / 1000 > 150 ? '#1f2328' : '#ffffff';
}

class CaretWidget extends WidgetType {
  constructor(
    readonly name: string,
    readonly color: string,
  ) {
    super();
  }

  eq(other: CaretWidget): boolean {
    return other.name === this.name && other.color === this.color;
  }

  toDOM(): HTMLElement {
    const caret = document.createElement('span');
    caret.className = 'cm-loroCaret';
    caret.style.borderLeftColor = this.color;
    caret.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'cm-loroCaretLabel';
    label.style.backgroundColor = this.color;
    label.style.color = labelColor(this.color);
    label.textContent = this.name;
    caret.appendChild(label);
    return caret;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

const cursorsTheme = EditorView.baseTheme({
  '.cm-loroCaret': {
    position: 'relative',
    borderLeft: '2px solid',
    marginLeft: '-1px',
    marginRight: '-1px',
    boxSizing: 'border-box',
  },
  '.cm-loroCaretLabel': {
    position: 'absolute',
    top: '-1.35em',
    left: '-2px',
    padding: '0 4px',
    borderRadius: '3px 3px 3px 0',
    fontFamily: 'system-ui, sans-serif',
    fontSize: '0.75em',
    fontStyle: 'normal',
    fontWeight: '600',
    lineHeight: '1.4',
    whiteSpace: 'nowrap',
    userSelect: 'none',
    pointerEvents: 'none',
    zIndex: '101',
    opacity: '0',
    // Shown when the caret arrives, then on hover.
    animation: 'cm-loroCaretLabel 2.5s ease-in',
  },
  '.cm-loroCaret:hover > .cm-loroCaretLabel': {
    opacity: '1',
  },
  '@keyframes cm-loroCaretLabel': {
    '0%': { opacity: '1' },
    '80%': { opacity: '1' },
    '100%': { opacity: '0' },
  },
});

class LoroCursorsPlugin {
  decorations: DecorationSet;
  private readonly view: EditorView;
  private readonly cell: LoroCell;
  private readonly unsubscribe: () => void;
  private publishScheduled = false;
  private destroyed = false;

  constructor(view: EditorView, cell: LoroCell) {
    this.view = view;
    this.cell = cell;
    this.decorations = this.build();
    // Told only when someone enters, moves in or leaves this cell.
    this.unsubscribe = cell.notebook.cellPresence.subscribe(cell.id, () => {
      if (!this.destroyed) {
        this.view.dispatch({ annotations: [cursorsAnnotation.of(true)] });
      }
    });
  }

  update(update: ViewUpdate): void {
    if (update.transactions.some((transaction) => transaction.annotation(cursorsAnnotation))) {
      this.decorations = this.build();
    } else if (update.docChanged) {
      this.decorations = this.decorations.map(update.changes);
    }
    if (update.selectionSet || update.focusChanged) {
      this.schedulePublish();
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.unsubscribe();
    const presence = this.cell.notebook.presence;
    if (presence && presence.local()?.selection?.cell === this.cell.id) {
      presence.setLocal({ selection: null, focused: false });
    }
  }

  private build(): DecorationSet {
    const cell = this.cell;
    const peers = cell.notebook.cellPresence.collaboratorsIn(cell.id);
    if (peers.length === 0) {
      return Decoration.none;
    }
    const length = this.view.state.doc.length;
    const offsetOf = (cursor: string | undefined): number | null => {
      if (!cursor) {
        return null;
      }
      const offset = cell.handle.offsetOf(cursor);
      return offset === null ? null : Math.max(0, Math.min(offset, length));
    };
    const ranges: Range<Decoration>[] = [];
    for (const peer of peers) {
      const selection = peer.selection;
      const head = offsetOf(selection?.focus ?? selection?.anchor);
      const anchor = offsetOf(selection?.anchor ?? selection?.focus);
      if (head === null || anchor === null) {
        // In the cell without a caret in its source: nothing to draw in the editor.
        continue;
      }
      if (anchor !== head) {
        ranges.push(
          Decoration.mark({
            class: 'cm-loroSelection',
            attributes: {
              style: `background-color: color-mix(in srgb, ${peer.color} 30%, transparent)`,
            },
          }).range(Math.min(anchor, head), Math.max(anchor, head)),
        );
      }
      ranges.push(
        Decoration.widget({
          widget: new CaretWidget(peer.name, peer.color),
          side: head < anchor ? -1 : 1,
        }).range(head),
      );
    }
    return Decoration.set(ranges, true);
  }

  /** After every plugin saw the update, so the source is what the editor shows; once per task. */
  private schedulePublish(): void {
    if (this.publishScheduled) {
      return;
    }
    this.publishScheduled = true;
    queueMicrotask(() => {
      this.publishScheduled = false;
      if (!this.destroyed) {
        this.publish();
      }
    });
  }

  private publish(): void {
    const cell = this.cell;
    const presence = cell.notebook.presence;
    if (!presence || cell.isDisposed) {
      return;
    }
    if (!this.view.hasFocus) {
      // Left for another cell's editor, which says where it is; left for elsewhere: still in the cell, no caret.
      if (presence.local()?.selection?.cell === cell.id) {
        presence.setLocal({ selection: { cell: cell.id }, focused: false });
      }
      return;
    }
    const { anchor, head } = this.view.state.selection.main;
    presence.setLocal({
      selection: {
        cell: cell.id,
        anchor: cell.handle.cursorAt(anchor) ?? undefined,
        focus: cell.handle.cursorAt(head) ?? undefined,
      },
      focused: true,
    });
  }
}

/**
 * Bind an editor to the source of a cell. The editor is created with the
 * cell's source as its document, as JupyterLab does; one created with
 * another document is given the cell's source.
 */
export function loroBinding(cell: LoroCell): Extension {
  return ViewPlugin.define((view) => new LoroSyncPlugin(view, cell));
}

/**
 * Show the carets and selections of the others in the cell (a colored
 * caret with the person's name, a tinted selection) and publish the local
 * ones, as Loro cursors on the cell's source.
 */
export function loroCursors(cell: LoroCell): Extension {
  return [
    cursorsTheme,
    ViewPlugin.define((view) => new LoroCursorsPlugin(view, cell), {
      decorations: (plugin) => plugin.decorations,
    }),
  ];
}

/** The binding and the cursors: what an editor of a Loro cell takes. */
export function loroCollaboration(cell: LoroCell): Extension {
  return [loroBinding(cell), loroCursors(cell)];
}
