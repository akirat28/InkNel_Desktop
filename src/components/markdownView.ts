import { syntaxTree } from '@codemirror/language';
import { Prec, StateEffect, StateField, type ChangeDesc, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactNode } from 'react';
import { markdownChange } from '../utils/markdownChange';
import { replaceTableCell } from '../utils/markdownTable';
import { attachmentRowItems, isAttachmentRow } from '../utils/mediaRefs';
import { moveBlock } from '../utils/moveBlock';
import { findVisualColorSpans } from '../utils/colorSpan';
import { dedentFence, fenceIndent, indentColumns, indentFence } from '../utils/fenceIndent';
import { slugifyForAnchor } from './Preview';

export interface MarkdownViewOptions {
  label: string;
  loadingLabel: string;
  editBlockLabel: string;
  openLinkLabel: string;
  taskLabel: string;
  onOpenAttachment: (filename: string, title: string) => void;
  renderBlock: (
    markdown: string,
    onChange: (markdown: string) => void,
    stateScope: object,
    onEditCell?: (row: number, column: number, text: string) => void,
  ) => ReactNode;
}

const renderedBlocks = new WeakMap<HTMLElement, {
  root: Root;
  markdown: string;
  codeBlock: boolean;
  fenced: boolean;
  stateScope: object;
}>();
// A plugin's write may recreate its widget after a later parsing update.
const writtenPreview = new WeakMap<EditorView, { start: number; markdown: string; stateScope: object }>();

let nextBlockId = 0;

/** The image or attachment being dragged to another place in its note. */
let movedItem: { view: EditorView; from: number; to: number; text: string } | null = null;

function draggedItem(element: HTMLElement, target: EventTarget | null): { from: number; to: number } | null {
  const markdown = renderedBlocks.get(element)?.markdown;
  const selector = 'a[href^="attachments/"], a:has(img), img:not(a img)';
  const item = target instanceof Element ? target.closest('a:has(img)') ?? target.closest(selector) : null;
  if (!markdown || !item) return null;
  const items = attachmentRowItems(markdown);
  const found = items?.[[...element.querySelectorAll(selector)].indexOf(item)];
  if (found) return found;
  const text = markdown.trim();
  const from = markdown.indexOf(text);
  return { from, to: from + text.length };
}

function endMove(view: EditorView) {
  movedItem = null;
  view.dom.querySelector('.markdown-view__drop-line')?.remove();
}

/** The line in front of which a block dropped at this height would land. */
function dropTarget(view: EditorView, clientY: number) {
  const height = clientY - view.documentTop;
  const block = view.lineBlockAtHeight(height);
  const after = height > block.top + block.height / 2;
  return {
    line: view.state.doc.lineAt(after ? block.to : block.from).number + Number(after),
    y: view.documentTop + (after ? block.bottom : block.top),
    within: (pos: number) => pos >= block.from && pos <= block.to,
  };
}

const moveByDragging = Prec.highest(EditorView.domEventHandlers({
  dragenter: (_event, view) => movedItem?.view === view,
  dragover(event, view) {
    if (movedItem?.view !== view || !event.dataTransfer) return false;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const { y, within } = dropTarget(view, event.clientY);
    let line = view.dom.querySelector<HTMLElement>('.markdown-view__drop-line');
    if (!line) {
      line = document.createElement('div');
      line.className = 'markdown-view__drop-line';
      view.dom.append(line);
    }
    const host = view.dom.getBoundingClientRect();
    const content = view.contentDOM.getBoundingClientRect();
    line.hidden = within(movedItem.from);
    Object.assign(line.style, {
      top: `${y - host.top}px`,
      left: `${content.left - host.left}px`,
      width: `${content.width}px`,
    });
    return true;
  },
  drop(event, view) {
    if (movedItem?.view !== view) return false;
    event.preventDefault();
    const { line, within } = dropTarget(view, event.clientY);
    // A sync may have rewritten the note during the drag.
    const unchanged = view.state.sliceDoc(movedItem.from, movedItem.to) === movedItem.text;
    const changes = within(movedItem.from) || !unchanged ? null : moveBlock(view.state.doc, movedItem, line);
    endMove(view);
    if (changes) view.dispatch({ changes, userEvent: 'move.drop' });
    view.focus();
    return true;
  },
}));

class RenderedBlock extends WidgetType {
  /**
   * `id` follows a block through edits elsewhere in the document. Comparing it instead of
   * `start` keeps every block below the caret from being rebuilt on each keystroke.
   * An untouched widget may outlive its `start`, so only read `start` when creating the DOM.
   */
  constructor(
    private id: number,
    private markdown: string,
    private options: MarkdownViewOptions,
    private start: number,
    private table: boolean,
    private codeBlock: boolean,
    private fenced: boolean,
    private nested: boolean,
  ) {
    super();
  }

  eq(other: RenderedBlock) {
    return this.markdown === other.markdown && this.options === other.options &&
      this.id === other.id && this.table === other.table && this.codeBlock === other.codeBlock &&
      this.fenced === other.fenced && this.nested === other.nested;
  }

  toDOM(view: EditorView) {
    const element = document.createElement('div');
    element.className = 'markdown-view__block';
    if (this.nested) {
      element.classList.add('markdown-view__block--nested');
      element.style.setProperty('--fence-indent', String(indentColumns(fenceIndent(this.markdown))));
    }
    if (!this.table) {
      element.tabIndex = 0;
      element.setAttribute('aria-label', this.options.editBlockLabel);
    }

    const from = () => view.posAtDOM(element);
    const edit = () => {
      view.dispatch({ selection: { anchor: from() + 1 }, scrollIntoView: true });
      view.focus();
    };
    element.addEventListener('dblclick', (event) => {
      if (this.table || !(event.target instanceof Element) ||
          event.target.closest('a, button, input, select, textarea, img') ||
          (event.target instanceof HTMLElement && event.target.isContentEditable)) return;
      edit();
    });
    element.addEventListener('keydown', (event) => {
      if (event.target !== element || event.key !== 'Enter') return;
      event.preventDefault();
      edit();
    });

    element.addEventListener('dragstart', (event) => {
      const item = view.state.readOnly || this.table || this.codeBlock ? null : draggedItem(element, event.target);
      if (!item || !event.dataTransfer) return;
      const start = from() + item.from;
      const end = from() + item.to;
      movedItem = { view, from: start, to: end, text: view.state.sliceDoc(start, end) };
      // The browser would otherwise offer the image as a file to be added again.
      event.dataTransfer.clearData();
      event.dataTransfer.setData('application/x-inknel-block', '');
      event.dataTransfer.effectAllowed = 'move';
    });
    element.addEventListener('dragend', () => endMove(view));

    const root = createRoot(element);
    const previous = writtenPreview.get(view);
    const stateScope = previous?.start === this.start && previous.markdown === this.markdown ? previous.stateScope : {};
    const block = { root, markdown: this.markdown, codeBlock: this.codeBlock, fenced: this.fenced, stateScope };
    renderedBlocks.set(element, block);
    this.render(block, element, view);
    return element;
  }

  updateDOM(element: HTMLElement, view: EditorView, previous: RenderedBlock) {
    // Reuse the same React table and input while a cell is being typed into.
    if (!this.table || !previous.table || this.id !== previous.id) return false;
    const block = renderedBlocks.get(element);
    if (!block) return false;
    this.render(block, element, view);
    return true;
  }

  private render(block: { root: Root; markdown: string; stateScope: object }, element: HTMLElement, view: EditorView) {
    block.markdown = this.markdown;
    const apply = (current: string, next: string) => {
      if (!element.isConnected || next === current) return;
      const start = view.posAtDOM(element);
      if (view.state.sliceDoc(start, start + current.length) === current) {
        if (!this.table) writtenPreview.set(view, { start, markdown: next, stateScope: block.stateScope });
        view.dispatch({ changes: markdownChange(current, next, start) });
      }
    };
    // Fences may be indented, e.g. inside a list item. Plugins look for and write back
    // unindented fences, so the indentation is removed here and restored on every write.
    const indent = this.fenced ? fenceIndent(this.markdown) : '';
    const shown = this.fenced ? dedentFence(this.markdown) : this.markdown;
    block.root.render(this.options.renderBlock(
      shown,
      (next) => {
        if (next !== shown) apply(this.markdown, indentFence(next, indent));
      },
      block.stateScope,
      this.table ? (row, column, text) => {
        const current = block.markdown;
        apply(current, replaceTableCell(current, row, column, text));
      } : undefined,
    ));
  }

  /** Let the editor receive files and moved attachments dropped onto a rendered block. */
  ignoreEvent(event: Event) {
    return !(event instanceof DragEvent && event.type !== 'dragstart' &&
      (movedItem || event.dataTransfer?.types.includes('Files')));
  }

  destroy(element: HTMLElement) {
    const block = renderedBlocks.get(element);
    renderedBlocks.delete(element);
    queueMicrotask(() => block?.root.unmount());
  }
}

export function renderedTableCell(view: EditorView) {
  const active = view.contentDOM.ownerDocument.activeElement;
  const cell = active?.closest<HTMLTableCellElement>('.preview__editable-table :is(td, th)');
  const row = cell?.closest<HTMLTableRowElement>('tr[data-table-line]');
  const widget = row?.closest<HTMLElement>('.markdown-view__block');
  if (!cell || !row || !widget || !view.contentDOM.contains(widget) || !renderedBlocks.has(widget)) return;
  const input = cell.querySelector<HTMLInputElement>('.preview__cell-input');
  return {
    start: view.posAtDOM(widget),
    row: Number(row.dataset.tableLine),
    column: cell.cellIndex,
    draft: input?.value,
    input,
    cell,
  };
}

/** A rendered block is a CodeMirror widget, so its text selection belongs to the DOM. */
export function renderedCodeSelection(view: EditorView): { from: number; to: number } | null | undefined {
  const selection = view.contentDOM.ownerDocument.getSelection();
  if (!selection || selection.rangeCount !== 1) return undefined;
  const range = selection.getRangeAt(0);

  for (const widget of view.contentDOM.querySelectorAll<HTMLElement>('.markdown-view__block')) {
    const block = renderedBlocks.get(widget);
    if (!block?.codeBlock || !range.intersectsNode(widget)) continue;
    const code = widget.querySelector('.code-block-wrap > pre > code');
    if (range.collapsed || !code?.contains(range.startContainer) || !code.contains(range.endContainer)) {
      return null;
    }

    // markdown-it emits a final newline for a fenced block even when the user
    // selects through the last visible character.
    const before = range.cloneRange();
    before.selectNodeContents(code);
    before.setEnd(range.startContainer, range.startOffset);
    const after = range.cloneRange();
    after.selectNodeContents(code);
    after.setStart(range.endContainer, range.endOffset);
    if (before.toString() || (after.toString() && after.toString() !== '\n')) return null;

    const from = view.posAtDOM(widget);
    const to = from + block.markdown.length;
    return view.state.sliceDoc(from, to) === block.markdown ? { from, to } : null;
  }
  return undefined;
}

class TaskCheckbox extends WidgetType {
  constructor(private checked: boolean, private label: string) {
    super();
  }

  eq(other: TaskCheckbox) {
    return this.checked === other.checked && this.label === other.label;
  }

  toDOM(view: EditorView) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'markdown-view__task';
    input.checked = this.checked;
    input.setAttribute('aria-label', this.label);
    input.addEventListener('change', () => {
      const start = view.posAtDOM(input);
      if (/^\[[ xX]\]$/.test(view.state.sliceDoc(start, start + 3))) {
        view.dispatch({ changes: { from: start + 1, to: start + 2, insert: input.checked ? 'x' : ' ' } });
      }
    });
    return input;
  }
}

class OpenLink extends WidgetType {
  constructor(private href: string, private label: string) {
    super();
  }

  eq(other: OpenLink) {
    return other.href === this.href && other.label === this.label;
  }

  toDOM() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'markdown-view__open-link';
    button.title = `${this.label}: ${this.href}`;
    button.setAttribute('aria-label', button.title);
    const icon = document.createElement('span');
    icon.className = 'markdown-external-link-icon';
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
    button.addEventListener('click', () => {
      void window.api.shell.openExternal(this.href);
    });
    return button;
  }
}

function normalizeLinkDestination(text: string): string {
  const destination = text.replace(/^<([^<>]*)>$/, '$1').replace(/\\([!-/:-@[-`{-~])/g, '$1');
  return /^www\./i.test(destination) ? `http://${destination}` : destination;
}

function referenceLabel(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toUpperCase();
}

const showSourceLine = StateEffect.define<number | null>();
const sourceHoverExcludedFence = /^[ \t]*(?:`{3,}|~{3,})[ \t]*(?:math|tex|latex|mermaid|schedule|mindmap|kanban)(?=\s|$)/i;

function renderedSource(widget: HTMLElement, target: Element, y: number) {
  const block = renderedBlocks.get(widget);
  if (!block) return;
  if (block.fenced && sourceHoverExcludedFence.test(block.markdown)) return;
  // Keep thumbnails and file icons visible while the pointer is on its way to click them.
  if (isAttachmentRow(block.markdown)) return;
  const row = target.closest<HTMLTableRowElement>('tr[data-table-line]');
  if (row) {
    const line = Number(row.dataset.tableLine);
    const source = block.markdown.split('\n')[line];
    return { line, source, bounds: row.getBoundingClientRect(), style: getComputedStyle(row.cells[0]) };
  }

  const pre = target.closest<HTMLElement>('.code-block-wrap > pre');
  const code = pre?.querySelector('code');
  if (pre && code && block.codeBlock) {
    const bounds = pre.getBoundingClientRect();
    const style = getComputedStyle(pre);
    const codeStyle = getComputedStyle(code);
    const lineHeight = parseFloat(code.matches('.with-line-numbers') ? codeStyle.lineHeight : style.lineHeight);
    const top = bounds.top + pre.clientTop + parseFloat(style.paddingTop);
    const bottom = top + pre.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (y < top || y >= bottom) return;
    const rowIndex = Math.floor((y - top) / lineHeight);
    const line = rowIndex + Number(block.fenced);
    const left = bounds.left + pre.clientLeft + parseFloat(style.paddingLeft);
    return {
      line,
      source: (block.fenced ? dedentFence(block.markdown) : block.markdown).split('\n')[line],
      bounds: new DOMRect(left, top + rowIndex * lineHeight, pre.clientWidth - 2 * parseFloat(style.paddingLeft), lineHeight),
      style: codeStyle,
      lineHeight: `${lineHeight}px`,
      background: style.backgroundColor,
    };
  }

  return {
    line: 0,
    source: block.markdown,
    bounds: widget.getBoundingClientRect(),
    style: getComputedStyle(widget),
  };
}

function sourceAtPointer(view: EditorView, target: Element, y: number) {
  const widget = target.closest<HTMLElement>('.markdown-view__block');
  if (widget && view.contentDOM.contains(widget)) {
    const row = renderedSource(widget, target, y);
    if (row?.source?.trim()) {
      const from = view.state.doc.lineAt(view.posAtDOM(widget)).number + row.line;
      return { from, widget, row };
    }
    return;
  }

  const line = target.closest('.cm-line');
  if (line && view.contentDOM.contains(line)) {
    const source = view.state.doc.lineAt(view.posAtDOM(line));
    if (source.text.trim()) return { from: source.number };
  }
}

const markdownSourceHover = ViewPlugin.fromClass(class {
  private listeners = new AbortController();
  private timer: number | undefined;
  private activeLine: number | undefined;
  private inlineSource: HTMLElement | undefined;

  constructor(private view: EditorView) {
    const { contentDOM, scrollDOM } = view;
    const { signal } = this.listeners;
    // Rendered widgets handle their own events and are skipped by CodeMirror's observers.
    contentDOM.addEventListener('pointermove', (event) => this.move(event), { signal });
    contentDOM.addEventListener('pointerleave', () => this.clear(), { signal });
    contentDOM.addEventListener('pointerdown', (event) => {
      if (!this.isOverActiveLine(event)) this.clear();
    }, { capture: true, signal });
    scrollDOM.addEventListener('scroll', () => this.clear(), { capture: true, signal });
    window.addEventListener('blur', () => this.clear(), { signal });
  }

  private reset() {
    window.clearTimeout(this.timer);
    this.inlineSource?.remove();
    this.inlineSource = undefined;
    this.activeLine = undefined;
  }

  private clear() {
    const restoreLine = this.activeLine !== undefined && !this.inlineSource;
    this.reset();
    if (restoreLine) this.view.dispatch({ effects: showSourceLine.of(null) });
  }

  private isOverActiveLine(event: PointerEvent) {
    if (this.activeLine === undefined || (this.inlineSource && !this.inlineSource.isConnected)) return false;
    // A drag can capture pointer events on the original element after the mouse has left.
    const target = this.view.dom.ownerDocument.elementFromPoint(event.clientX, event.clientY);
    return target !== null && sourceAtPointer(this.view, target, event.clientY)?.from === this.activeLine;
  }

  private move(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || this.isOverActiveLine(event)) return;
    this.clear();
    if (event.buttons) return;
    const view = this.view;
    const { clientX: x, clientY: y } = event;
    this.timer = window.setTimeout(() => {
      const target = view.dom.ownerDocument.elementFromPoint(x, y);
      const hit = target && !target.closest('.preview__cell-input') && sourceAtPointer(view, target, y);
      if (!hit) return;
      this.activeLine = hit.from;

      if (!hit.widget) {
        view.dispatch({ effects: showSourceLine.of(hit.from) });
        return;
      }

      // Keep the rendered widget in place while substituting the hovered row visually.
      const { bounds, style, source, lineHeight, background } = hit.row;
      const host = hit.widget.getBoundingClientRect();
      const inline = view.dom.ownerDocument.createElement('div');
      inline.className = 'markdown-view__widget-source';
      inline.textContent = source ?? '';
      Object.assign(inline.style, {
        top: `${bounds.top - host.top}px`,
        left: `${bounds.left - host.left}px`,
        width: `${bounds.width}px`,
        height: `${bounds.height}px`,
        padding: hit.row.style.padding,
        font: style.font,
        lineHeight: lineHeight ?? style.lineHeight,
        backgroundColor: background,
      });
      hit.widget.append(inline);
      this.inlineSource = inline;
    }, 500);
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.transactions.some((transaction) => transaction.reconfigured)) this.reset();
  }

  destroy() {
    this.listeners.abort();
    this.reset();
  }
});

const inlineStyles: Record<string, string> = {
  StrongEmphasis: 'strong',
  Emphasis: 'emphasis',
  Strikethrough: 'strike',
  InlineCode: 'code',
  Link: 'link',
  Autolink: 'link',
  URL: 'link',
};

const inlineMarkers = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark', 'HeaderMark', 'QuoteMark']);
const previewBlocks = new Set(['Table', 'FencedCode', 'CodeBlock', 'HorizontalRule', 'Image', 'Link']);

/** A link around nothing but an image, such as the thumbnail of a dropped PDF. */
function isThumbnailLink(node: ReturnType<ReturnType<typeof syntaxTree>['resolve']>): boolean {
  if (node.name !== 'Link') return false;
  const image = node.getChild('Image');
  const [open, close] = node.getChildren('LinkMark');
  return Boolean(image && open && close && image.from === open.to && image.to === close.from);
}

/** Whether every ancestor is a list, so the block's lines carry nothing but indentation. */
function isInList(node: ReturnType<ReturnType<typeof syntaxTree>['resolve']>): boolean {
  let parent = node.parent;
  if (parent?.name !== 'ListItem') return false;
  while (parent && /^(?:ListItem|BulletList|OrderedList)$/.test(parent.name)) parent = parent.parent;
  return parent?.name === 'Document';
}

function decorate(
  state: EditorState,
  options: MarkdownViewOptions,
  sourceLine: number | null = null,
  restoredLine: number | null = null,
  previousBlockIds: ReadonlyMap<number, number> = new Map(),
) {
  const source = sourceLine === null ? null : state.doc.line(sourceLine);
  const marks: Range<Decoration>[] = [];
  const hidden: Range<Decoration>[] = [];
  const tableRanges: Range<Decoration>[] = [];
  const styledLines = new Set<string>();
  const blockCode: { from: number; to: number }[] = [];
  const inlineCode: { from: number; to: number }[] = [];
  const blockIds = new Map<number, number>();
  const usedIds = new Set<number>();
  const tree = syntaxTree(state);
  let attachmentRowEnd = -1;

  let references: Map<string, string> | undefined;
  const resolveReference = (label: string) => {
    if (!references) {
      const definitions = new Map<string, string>();
      tree.iterate({
        enter({ name, node }) {
          if (name !== 'LinkReference') return;
          const labelNode = node.getChild('LinkLabel');
          const destination = node.getChild('URL');
          if (labelNode && destination) {
            const key = referenceLabel(state.sliceDoc(labelNode.from + 1, labelNode.to - 1));
            if (!definitions.has(key)) definitions.set(key, state.sliceDoc(destination.from, destination.to));
          }
          return false;
        },
      });
      references = definitions;
    }
    return references.get(referenceLabel(label)) ?? '';
  };

  if (source) marks.push(Decoration.line({ class: 'markdown-view__source-line' }).range(source.from));

  const hide = (from: number, to: number, widget?: WidgetType, always = false) => {
    const line = state.doc.lineAt(from);
    if (from >= to || line.to < to || line.number === sourceLine) return;
    // Let the user finish selecting or moving through syntax already under the caret.
    if (!widget && !always && line.number !== restoredLine && state.selection.ranges.some((range) =>
      (range.head > from && range.head < to) || (range.anchor > from && range.anchor < to),
    )) return;
    hidden.push(Decoration.replace({ widget }).range(from, to));
  };
  const mark = (from: number, to: number, style: string, attributes?: Record<string, string>) => {
    const decoration = Decoration.mark({ class: 'markdown-view__' + style, attributes });
    if (!source || to <= source.from || from >= source.to) {
      if (from < to) marks.push(decoration.range(from, to));
      return;
    }
    if (from < source.from) marks.push(decoration.range(from, source.from));
    if (to > source.to) marks.push(decoration.range(source.to, to));
  };
  const lineStyle = (from: number, to: number, style: string) => {
    const last = state.doc.lineAt(to).number;
    for (let n = state.doc.lineAt(from).number; n <= last; n++) {
      const start = state.doc.line(n).from;
      const key = `${start}:${style}`;
      if (styledLines.has(key)) continue;
      styledLines.add(key);
      marks.push(Decoration.line({ class: 'markdown-view__' + style }).range(start));
    }
  };

  tree.iterate({
    enter({ name, from, to, node }) {
      if (from < attachmentRowEnd) return false;
      const first = state.doc.lineAt(from);
      const last = state.doc.lineAt(to);
      if (name === 'FencedCode' || name === 'CodeBlock' || name === 'Table') blockCode.push({ from, to });
      if (name === 'InlineCode') inlineCode.push({ from, to });
      // Several files may share a line. They are shown together as one block.
      const attachmentRow = (name === 'Link' || name === 'Image') &&
        node.parent?.name === 'Paragraph' && node.parent.parent?.name === 'Document' && isAttachmentRow(first.text);
      const rootBlock = node.parent?.name === 'Document' || attachmentRow ||
        ((name === 'Image' || isThumbnailLink(node)) && node.parent?.parent?.name === 'Document');
      const nestedFence = name === 'FencedCode' && !rootBlock && isInList(node);
      if ((rootBlock || nestedFence) && previewBlocks.has(name) && !state.doc.sliceString(first.from, from).trim() &&
          (attachmentRow || !state.doc.sliceString(to, last.to).trim())) {
        if (attachmentRow) attachmentRowEnd = last.to;
        // A caret at the very end still belongs to the block. Rendering it there would leave the
        // caret without a line to sit on, so it would vanish and typed text could be lost.
        const isEditing = state.selection.ranges.some((range) =>
          (range.from < last.to && range.to > first.from) || (range.empty && range.head === last.to),
        );
        if (name === 'Table' || !isEditing) {
          const value = state.sliceDoc(first.from, last.to);
          const previousId = previousBlockIds.get(first.from);
          const id = previousId === undefined || usedIds.has(previousId) ? nextBlockId++ : previousId;
          usedIds.add(id);
          blockIds.set(first.from, id);
          const range = Decoration.replace({
            block: true,
            widget: new RenderedBlock(
              id,
              value, options, first.from, name === 'Table', name === 'FencedCode' || name === 'CodeBlock',
              name === 'FencedCode', nestedFence,
            ),
          }).range(first.from, last.to);
          marks.push(range);
          if (name === 'Table') tableRanges.push(range);
          return false;
        }
        lineStyle(from, to, 'block-source');
        return false;
      }

      const heading = /^(?:ATXHeading|SetextHeading)([1-6])$/.exec(name);
      if (heading) lineStyle(from, to, 'heading-' + heading[1]);
      if (name === 'Blockquote') lineStyle(from, to, 'quote');

      if (name === 'Image' || name === 'LinkReference') return false;

      const inlineStyle = inlineStyles[name];
      if (inlineStyle) {
        const delimiters = node.getChildren('LinkMark');
        const url = node.getChild('URL');
        const ref = node.getChild('LinkLabel');
        const destination = name === 'URL' ? state.sliceDoc(from, to) :
          url ? state.sliceDoc(url.from, url.to) :
          name === 'Link' && delimiters.length >= 2
            ? resolveReference(
                (ref && state.sliceDoc(ref.from + 1, ref.to - 1)) ||
                  state.sliceDoc(delimiters[0].to, delimiters[1].from),
              )
            : '';
        const href = normalizeLinkDestination(destination);
        const isStandaloneUrl = name === 'URL' &&
          !['Link', 'Autolink'].includes(node.parent?.name ?? '');
        const link = name === 'Link' || name === 'Autolink';
        const hasDestination = name !== 'Link' || Boolean(href);

        mark(from, to, inlineStyle, href ? { 'data-markdown-href': href } : undefined);
        if (link && hasDestination && delimiters.length >= 2) {
          hide(from, delimiters[0].to);
          hide(delimiters[1].from, to);
        }
        if ((link || isStandaloneUrl) && /^https?:\/\//i.test(href) &&
            state.doc.lineAt(to).number !== sourceLine) {
          marks.push(Decoration.widget({ widget: new OpenLink(href, options.openLinkLabel), side: 1 }).range(to));
        }
      }

      const listTask = name === 'ListMark' ? node.parent?.getChild('Task') : null;
      if (name === 'TaskMarker') {
        hide(from, to, new TaskCheckbox(/x/i.test(state.sliceDoc(from, to)), options.taskLabel));
      } else if (listTask) {
        hide(from, listTask.from);
      } else if (name === 'ListMark' && /^[-+*]$/.test(state.sliceDoc(from, to))) {
        mark(from, to, 'bullet');
      } else if (inlineMarkers.has(name) && (name !== 'CodeMark' || node.parent?.name === 'InlineCode')) {
        const end = (name === 'HeaderMark' || name === 'QuoteMark') &&
          state.sliceDoc(to, to + 1) === ' ' ? to + 1 : to;
        hide(from, end);
      }
    },
  });

  for (const { opening, closing, style } of findVisualColorSpans(state.doc.toString(), blockCode, inlineCode)) {
    mark(opening.to, closing.from, 'color', { style });
    hide(opening.from, opening.to, undefined, true);
    hide(closing.from, closing.to, undefined, true);
  }

  return {
    sourceLine,
    blockIds,
    decorations: Decoration.set([...marks, ...hidden], true),
    atomic: Decoration.set([...hidden, ...tableRanges], true),
  };
}

/** Carry block ids over to the positions the blocks start at after a change. */
function mapBlockIds(ids: ReadonlyMap<number, number>, changes: ChangeDesc): ReadonlyMap<number, number> {
  if (changes.empty) return ids;
  const mapped = new Map<number, number>();
  // Text typed exactly at a block's start either precedes the block or extends it (the first
  // cell of a table without a leading pipe). Prefer the former, and keep the latter findable.
  for (const [start, id] of ids) mapped.set(changes.mapPos(start, 1), id);
  for (const [start, id] of ids) {
    const extended = changes.mapPos(start, -1);
    if (!mapped.has(extended)) mapped.set(extended, id);
  }
  return mapped;
}

export function markdownView(options: MarkdownViewOptions): Extension {
  const decorations = StateField.define<ReturnType<typeof decorate>>({
    create: (state) => decorate(state, options),
    update(value, transaction) {
      const hover = transaction.effects.find((effect) => effect.is(showSourceLine));
      const sourceLine = transaction.docChanged || transaction.reconfigured
        ? null : hover ? hover.value : value.sourceLine;
      // A click can place the caret inside a delimiter revealed by the hover.
      const restoredLine = hover && hover.value === null ? value.sourceLine : null;
      return sourceLine !== value.sourceLine || transaction.docChanged || transaction.selection ||
        syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
        ? decorate(
            transaction.state, options, sourceLine, restoredLine, mapBlockIds(value.blockIds, transaction.changes),
          )
        : value;
    },
    provide: (field) => [
      EditorView.decorations.from(field, (value): DecorationSet => value.decorations),
      EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
    ],
  });
  return [
    decorations,
    markdownSourceHover,
    moveByDragging,
    EditorView.contentAttributes.of({ 'aria-label': options.label }),
    EditorView.domEventHandlers({
      click(event, view) {
        if (!(event.metaKey || event.ctrlKey) || !(event.target instanceof Element)) return false;
        const link = event.target.closest('[data-markdown-href]');
        const href = link?.getAttribute('data-markdown-href');
        if (!href) return false;
        if (/^https?:\/\//i.test(href)) {
          void window.api.shell.openExternal(href);
        } else {
          const attachment = /^attachments\/([a-f0-9]{64}\.[a-z0-9]{2,5})$/i.exec(href);
          if (attachment) {
            options.onOpenAttachment(attachment[1], link?.textContent || attachment[1]);
          } else if (href.startsWith('#')) {
            let target = href.slice(1);
            try {
              target = decodeURIComponent(target);
            } catch {
              // Keep literal percent signs in Markdown anchors.
            }
            const slugCount = new Map<string, number>();
            syntaxTree(view.state).iterate({
              enter({ name, from }) {
                if (!/^(?:ATXHeading|SetextHeading)[1-6]$/.test(name)) return;
                const slug = slugifyForAnchor(view.state.doc.lineAt(from).text);
                const count = (slugCount.get(slug) ?? 0) + 1;
                slugCount.set(slug, count);
                const id = count === 1 ? slug : `${slug}-${count}`;
                if (id === target || id === slugifyForAnchor(target)) {
                  view.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'start' }) });
                }
              },
            });
          }
        }
        return true;
      },
    }),
  ];
}
