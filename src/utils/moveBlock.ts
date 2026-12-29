import type { ChangeSpec, Text } from '@codemirror/state';

/**
 * 画像や添付ファイル (`item` の範囲) を `target` 行の前へ移す変更を返す。
 * `target` が最終行 + 1 なら末尾へ移す。位置が変わらない時は null。
 */
export function moveBlock(doc: Text, item: { from: number; to: number }, target: number): ChangeSpec[] | null {
  const text = doc.sliceString(item.from, item.to);
  const line = doc.lineAt(item.from);
  const blank = (n: number) => n < 1 || n > doc.lines || !doc.line(n).text.trim();

  let remove: { from: number; to: number };
  if (line.text.trim() === text.trim()) {
    // 行ごと取り除く。前後の空行が 2 つ残らないよう片方も取る
    let first = line.number;
    let end = line.number + 1;
    if (blank(first - 1) && blank(end)) {
      if (end <= doc.lines) end++;
      else if (first > 1) first--;
    }
    if (target >= first && target <= end) return null;
    remove = end <= doc.lines
      ? { from: doc.line(first).from, to: doc.line(end).from }
      : { from: first > 1 ? doc.line(first - 1).to : 0, to: doc.length };
  } else {
    // 同じ行にほかのファイルが並んでいる
    const space = /^\s*/.exec(doc.sliceString(item.to, line.to))![0].length;
    remove = { from: item.from, to: item.to + space };
  }

  const before = blank(target - 1) ? '' : '\n';
  const insert = target <= doc.lines
    ? { from: doc.line(target).from, insert: `${before}${text}\n${blank(target) ? '' : '\n'}` }
    : { from: doc.length, insert: `\n${before}${text}` };
  return [insert, remove];
}
