const TAB_SIZE = 4;

/** 先頭の空白を最大 columns 桁ぶん取り除く。タブが桁をまたぐ場合、残りは空白で補う。 */
function stripColumns(line: string, columns: number): string {
  let column = 0;
  let i = 0;
  while (i < line.length && column < columns) {
    if (line[i] === ' ') column++;
    else if (line[i] === '\t') column += TAB_SIZE - (column % TAB_SIZE);
    else break;
    i++;
  }
  return ' '.repeat(Math.max(0, column - columns)) + line.slice(i);
}

/** 開始フェンス (``` / ~~~) の前にある字下げ。 */
export function fenceIndent(markdown: string): string {
  return /^[ \t]*/.exec(markdown)![0];
}

/** 字下げの桁数 (タブは 4 桁区切り)。 */
export function indentColumns(indent: string): number {
  let column = 0;
  for (const char of indent) column += char === '\t' ? TAB_SIZE - (column % TAB_SIZE) : 1;
  return column;
}

/** リスト内などで字下げされたフェンスを、行頭から始まる形に直す。 */
export function dedentFence(markdown: string): string {
  const columns = indentColumns(fenceIndent(markdown));
  if (columns === 0) return markdown;
  return markdown.split('\n').map((line) => stripColumns(line, columns)).join('\n');
}

/** dedentFence した内容への編集を、元の字下げに戻す。空行には空白を付けない。 */
export function indentFence(markdown: string, indent: string): string {
  if (!indent) return markdown;
  return markdown.split('\n').map((line) => (line ? indent + line : line)).join('\n');
}
