import { syntaxTree } from '@codemirror/language';
import { StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactNode } from 'react';
import { markdownChange } from '../utils/markdownChange';
import { replaceTableCell } from '../utils/markdownTable';
import { findVisualColorSpans } from '../utils/colorSpan';
import { slugifyForAnchor } from './Preview';

export interface MarkdownViewOptions {
  label: string;
  loadingLabel: string;
  editBlockLabel: string;
  openLinkLabel: string;
  taskLabel: string;
  renderBlock: (
    markdown: string,
    onChange: (markdown: string) => void,
    onEditCell?: (row: number, column: number, text: string) => void,
  ) => ReactNode;
}

const renderedBlocks = new WeakMap<HTMLElement, { root: Root; markdown: string; codeBlock: boolean }>();

class RenderedBlock extends WidgetType {
  constructor(
    private markdown: string,
    private options: MarkdownViewOptions,
    private start: number,
    private table: boolean,
    private codeBlock: boolean,
  ) {
    super();
  }

  eq(other: RenderedBlock) {
    return this.markdown === other.markdown && this.options === other.options &&
      this.start === other.start && this.table === other.table && this.codeBlock === other.codeBlock;
  }

  toDOM(view: EditorView) {
    const element = document.createElement('div');
    element.className = 'markdown-view__block';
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

    const root = createRoot(element);
    const block = { root, markdown: this.markdown, codeBlock: this.codeBlock };
    renderedBlocks.set(element, block);
    this.render(block, element, view);
    return element;
  }

  updateDOM(element: HTMLElement, view: EditorView, previous: RenderedBlock) {
    // Reuse the same React table and input while a cell is being typed into.
    if (!this.table || !previous.table || this.start !== previous.start) return false;
    const block = renderedBlocks.get(element);
    if (!block) return false;
    this.render(block, element, view);
    return true;
  }

  private render(block: { root: Root; markdown: string }, element: HTMLElement, view: EditorView) {
    block.markdown = this.markdown;
    const apply = (current: string, next: string) => {
      if (!element.isConnected || next === current) return;
      const start = view.posAtDOM(element);
      if (view.state.sliceDoc(start, start + current.length) === current) {
        view.dispatch({ changes: markdownChange(current, next, start) });
      }
    };
    block.root.render(this.options.renderBlock(
      this.markdown,
      (next) => apply(this.markdown, next),
      this.table ? (row, column, text) => {
        const current = block.markdown;
        apply(current, replaceTableCell(current, row, column, text));
      } : undefined,
    ));
  }

  destroy(element: HTMLElement) {
    const block = renderedBlocks.get(element);
    renderedBlocks.delete(element);
    queueMicrotask(() => block?.root.unmount());
  }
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
const previewBlocks = new Set(['Table', 'FencedCode', 'CodeBlock', 'HorizontalRule', 'Image']);

function decorate(state: EditorState, options: MarkdownViewOptions) {
  const marks: Range<Decoration>[] = [];
  const hidden: Range<Decoration>[] = [];
  const tableRanges: Range<Decoration>[] = [];
  const styledLines = new Set<string>();
  const blockCode: { from: number; to: number }[] = [];
  const inlineCode: { from: number; to: number }[] = [];
  const tree = syntaxTree(state);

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

  const hide = (from: number, to: number, widget?: WidgetType, always = false) => {
    if (from >= to || state.doc.lineAt(from).to < to) return;
    // Let the user finish selecting or moving through syntax already under the caret.
    if (!widget && !always && state.selection.ranges.some((range) =>
      (range.head > from && range.head < to) || (range.anchor > from && range.anchor < to),
    )) return;
    hidden.push(Decoration.replace({ widget }).range(from, to));
  };
  const mark = (from: number, to: number, style: string, attributes?: Record<string, string>) => {
    if (from < to) marks.push(Decoration.mark({ class: 'markdown-view__' + style, attributes }).range(from, to));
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
      const first = state.doc.lineAt(from);
      const last = state.doc.lineAt(to);
      if (name === 'FencedCode' || name === 'CodeBlock' || name === 'Table') blockCode.push({ from, to });
      if (name === 'InlineCode') inlineCode.push({ from, to });
      const rootBlock = node.parent?.name === 'Document' ||
        (name === 'Image' && node.parent?.parent?.name === 'Document');
      if (rootBlock && previewBlocks.has(name) && !state.doc.sliceString(first.from, from).trim() &&
          !state.doc.sliceString(to, last.to).trim()) {
        const isEditing = state.selection.ranges.some((range) =>
          range.from < last.to && range.to > first.from,
        );
        if (name === 'Table' || !isEditing) {
          const value = state.sliceDoc(first.from, last.to);
          const range = Decoration.replace({
            block: true,
            widget: new RenderedBlock(
              value, options, first.from, name === 'Table', name === 'FencedCode' || name === 'CodeBlock',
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
        if ((link || isStandaloneUrl) && /^https?:\/\//i.test(href)) {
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
    decorations: Decoration.set([...marks, ...hidden], true),
    atomic: Decoration.set([...hidden, ...tableRanges], true),
  };
}

export function markdownView(options: MarkdownViewOptions): Extension {
  const decorations = StateField.define<ReturnType<typeof decorate>>({
    create: (state) => decorate(state, options),
    update(value, transaction) {
      return transaction.docChanged || transaction.selection ||
        syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
        ? decorate(transaction.state, options)
        : value;
    },
    provide: (field) => [
      EditorView.decorations.from(field, (value): DecorationSet => value.decorations),
      EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
    ],
  });
  return [
    decorations,
    EditorView.contentAttributes.of({ 'aria-label': options.label }),
    EditorView.domEventHandlers({
      click(event, view) {
        if (!(event.metaKey || event.ctrlKey) || !(event.target instanceof Element)) return false;
        const href = event.target.closest('[data-markdown-href]')?.getAttribute('data-markdown-href');
        if (!href) return false;
        if (/^https?:\/\//i.test(href)) {
          void window.api.shell.openExternal(href);
        } else {
          const attachment = /^attachments\/([a-f0-9]{64}\.[a-z0-9]{2,5})$/i.exec(href);
          if (attachment) {
            void window.api.attachments.open(attachment[1]).catch((error: Error) => {
              window.alert(error.message);
            });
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
