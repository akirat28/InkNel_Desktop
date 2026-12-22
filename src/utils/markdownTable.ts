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
