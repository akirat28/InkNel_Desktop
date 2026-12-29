import type { Text } from '@codemirror/state';

/**
 * `block` を独立した段落として入れる変更を返す。行の途中を指していても文を分断せず、
 * その行の後ろ (行頭なら前) に入れる。前後の表やリストに取り込まれないよう空行を挟む。
 */
export function blockInsertion(doc: Text, pos: number, block: string): { from: number; insert: string; caret: number } {
  const line = doc.lineAt(Math.min(pos, doc.length));
  const atStart = pos === line.from;
  const from = atStart ? line.from : line.to;
  const previous = atStart ? (line.number > 1 ? doc.line(line.number - 1).text : '') : line.text;
  const before = (atStart ? '' : '\n') + (previous.trim() ? '\n' : '');
  const after = atStart && line.text.trim() ? '\n\n' : '\n';
  const insert = before + block + after;
  return { from, insert, caret: from + before.length + block.length + 1 };
}
