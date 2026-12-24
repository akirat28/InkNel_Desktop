import { ensureSyntaxTree } from '@codemirror/language';
import type { EditorState, TransactionSpec } from '@codemirror/state';
import { markdownChange } from './markdownChange';

function cellRanges(line: string) {
  const trimmed = line.trim();
  const start = line.indexOf(trimmed);
  const end = start + trimmed.length;
  const ranges: { from: number; to: number }[] = [];
  let from = start;
  for (let pos = start; pos < end; pos++) {
    if (line[pos] !== '|' || line[pos - 1] === '\\') continue;
    if (pos !== start) ranges.push({ from, to: pos });
    from = pos + 1;
  }
  if (from < end || ranges.length === 0) ranges.push({ from, to: end });
  return ranges;
}

export function readTableCell(markdown: string, row: number, column: number): string {
  const line = markdown.split('\n')[row];
  if (line === undefined) return '';
  const cell = cellRanges(line)[column];
  return cell ? line.slice(cell.from, cell.to).trim().replace(/\\\|/g, '|') : '';
}

export function replaceTableCell(markdown: string, row: number, column: number, text: string): string {
  const lines = markdown.split('\n');
  const line = lines[row];
  if (line === undefined) return markdown;
  const content = text.replace(/[\r\n]+/g, ' ').trim();
  if (content === readTableCell(markdown, row, column)) return markdown;
  const next = content.replace(/\|/g, '\\|');
  const cells = cellRanges(line);
  const cell = cells[column];

  if (cell) {
    const original = line.slice(cell.from, cell.to);
    const leading = original.match(/^\s*/)?.[0] ?? '';
    const trailing = original.slice(leading.length).match(/\s*$/)?.[0] ?? '';
    const before = line.slice(0, cell.from);
    const after = line.slice(cell.to);
    // Empty edge cells need an outer delimiter so the parser still counts them.
    const leftEdge = !next && !before.trim() ? '|' : '';
    const rightEdge = !next && !after.trim() ? '|' : '';
    const space = next.endsWith('\\') && !trailing && after.startsWith('|') ? ' ' : '';
    lines[row] = before + leftEdge + leading + next + trailing + space + rightEdge + after;
  } else {
    const end = line.trimEnd();
    const hasClosingPipe = end.endsWith('|') && !end.endsWith('\\|');
    lines[row] = end + (hasClosingPipe ? '' : ' |') +
      ' |'.repeat(column - cells.length) + ` ${next} |` + line.slice(end.length);
  }
  return lines.join('\n');
}

export function insertTableCheckbox(
  state: EditorState,
  target?: { start: number; row: number; column: number; draft?: string },
): TransactionSpec | null {
  const pos = target?.start ?? state.selection.main.head;
  const line = state.doc.lineAt(pos);
  const tree = ensureSyntaxTree(state, state.doc.length, 50);
  let table = tree?.resolve(pos, 1) ?? null;
  while (table && table.name !== 'Table') table = table.parent;
  if (!table) {
    table = tree?.resolve(pos, -1) ?? null;
    while (table && table.name !== 'Table') table = table.parent;
  }
  if (!table) return null;

  const start = state.doc.lineAt(table.from);
  const end = state.doc.lineAt(table.to);
  const row = target?.row ?? line.number - start.number;
  // The alignment separator is part of the table but has no editable cells.
  if (row === 1) return {};
  let column = target?.column;
  if (column === undefined) {
    const cells = cellRanges(line.text);
    const selected = cells.findIndex((cell) => pos - line.from <= cell.to);
    column = selected < 0 ? cells.length - 1 : selected;
  }
  const markdown = state.sliceDoc(start.from, end.to);
  const text = target?.draft ?? readTableCell(markdown, row, column);
  const next = replaceTableCell(markdown, row, column, text ? '[ ] ' + text : '[ ]');
  return { changes: markdownChange(markdown, next, start.from) };
}
