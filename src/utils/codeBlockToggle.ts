import { ensureSyntaxTree } from '@codemirror/language';
import type { ChangeSpec, EditorState, TransactionSpec } from '@codemirror/state';

export function completeCodeFence(state: EditorState): TransactionSpec | null {
  const { main, ranges } = state.selection;
  if (state.readOnly || ranges.length !== 1 || !main.empty) return null;
  const line = state.doc.lineAt(main.head);
  if (main.head !== line.to || !/(?:`{3,}[^`]*|~{3,}.*)$/.test(line.text)) return null;

  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  let block = tree?.resolve(line.to, -1) ?? null;
  while (block && block.name !== 'FencedCode') block = block.parent;
  if (!block || block.from < line.from) return null;
  const [opening, closing] = block.getChildren('CodeMark');
  if (!opening || closing) return null;

  let prefix = state.sliceDoc(line.from, opening.from);
  // A fence that starts a list item continues at that item's indentation.
  for (let parent = block.parent; parent; parent = parent.parent) {
    const marker = parent.name === 'ListItem' && parent.getChild('ListMark');
    if (marker && marker.from >= line.from && marker.to <= opening.from) {
      prefix = prefix.slice(0, marker.from - line.from) + ' '.repeat(marker.to - marker.from) +
        prefix.slice(marker.to - line.from);
    }
  }
  const fence = state.sliceDoc(opening.from, opening.to);
  return {
    changes: { from: line.to, insert: state.lineBreak + prefix + state.lineBreak + prefix + fence },
    selection: { anchor: line.to + 1 + prefix.length },
    scrollIntoView: true,
    userEvent: 'input',
  };
}

export function toggleCodeBlock(
  state: EditorState,
  renderedBlock?: { from: number; to: number },
): TransactionSpec | null {
  const { from, to } = renderedBlock ?? state.selection.main;
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  if (!tree) return null;

  const blocks: ReturnType<typeof tree.resolve>[] = [];
  tree.iterate({
    from,
    to,
    enter({ name, node }) {
      if (name !== 'FencedCode' && name !== 'CodeBlock') return;
      const blockStart = state.doc.lineAt(node.from).from;
      if (from === to ? from >= blockStart && from <= node.to : from < node.to && to > blockStart) {
        blocks.push(node);
      }
      return false;
    },
  });

  if (blocks.length === 0) {
    if (renderedBlock) return null;
    const body = state.sliceDoc(from, to);
    const opening = '\n```\n';
    return {
      changes: { from, to, insert: opening + body + '\n```\n' },
      selection: { anchor: from + opening.length, head: from + opening.length + body.length },
    };
  }

  if (blocks.length !== 1 || from === to) return null;
  const block = blocks[0];
  const lines = state.doc;
  const texts = block.getChildren('CodeText');
  if (renderedBlock && (from !== lines.lineAt(block.from).from || to !== lines.lineAt(block.to).to)) {
    return null;
  }

  if (block.name === 'FencedCode') {
    const [openingMark, closingMark] = block.getChildren('CodeMark');
    if (!openingMark || !closingMark) return null;

    const openingLine = lines.lineAt(openingMark.from);
    const closingLine = lines.lineAt(closingMark.from);
    if (closingLine.number <= openingLine.number + 1) return null;
    const firstBodyLine = lines.line(openingLine.number + 1);
    const lastBodyLine = lines.line(closingLine.number - 1);
    const firstText = texts[0];
    // Nested blocks can have a Markdown container prefix on the first body line.
    const start = firstText && firstText.from <= firstBodyLine.to ? firstText.from : firstBodyLine.from;
    if (!renderedBlock && ((from !== firstBodyLine.from && from !== start) ||
        (to !== lastBodyLine.to && to !== closingLine.from))) return null;

    // Retain a list marker when the opening fence also starts the list item.
    let beginsListItem = false;
    for (let parent = block.parent; parent; parent = parent.parent) {
      const marker = parent.name === 'ListItem' ? parent.getChild('ListMark') : null;
      if (marker && marker.from >= openingLine.from) {
        beginsListItem = true;
        break;
      }
    }
    const replaceFrom = beginsListItem ? openingMark.from : openingLine.from;
    const body = state.sliceDoc(beginsListItem ? start : firstBodyLine.from, lastBodyLine.to);
    return {
      changes: { from: replaceFrom, to: closingLine.to, insert: body },
      selection: { anchor: replaceFrom, head: replaceFrom + body.length },
    };
  }

  const startLine = lines.lineAt(block.from);
  if (!renderedBlock && ((from !== block.from && from !== startLine.from) || to !== block.to)) return null;
  const edits: ChangeSpec[] = [];
  for (const text of texts) {
    const prefix = state.sliceDoc(lines.lineAt(text.from).from, text.from);
    const indent = /(?: {4}|\t)$/.exec(prefix);
    if (indent) edits.push({ from: text.from - indent[0].length, to: text.from });
  }
  const changes = state.changes(edits);
  return {
    changes,
    selection: { anchor: changes.mapPos(from), head: changes.mapPos(block.to) },
  };
}
