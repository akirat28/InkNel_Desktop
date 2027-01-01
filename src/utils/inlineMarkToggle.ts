import type { EditorState, TransactionSpec } from '@codemirror/state';

export type InlineMark = 'bold' | 'italic' | 'strike' | 'code';

const MARKS: Record<InlineMark, { text: string; placeholder: string }> = {
  bold: { text: '**', placeholder: '太字' },
  italic: { text: '*', placeholder: '斜体' },
  strike: { text: '~~', placeholder: '取り消し線' },
  code: { text: '`', placeholder: 'code' },
};

interface Range {
  from: number;
  to: number;
}

interface Span {
  kind: InlineMark;
  open: Range;
  close: Range;
}

/** `*` の並び。太字に 2 つ、斜体に 1 つずつ、内側から使う */
interface StarRun extends Range {
  length: number;
  canOpen: boolean;
  canClose: boolean;
}

/** 開始の記号の後に空白があるもの、終了の記号の前に空白があるものは、書式として働かない */
function starSpans(runs: StarRun[]): Span[] {
  const spans: Span[] = [];
  const openers: StarRun[] = [];
  for (const run of runs) {
    while (run.canClose && run.from < run.to) {
      // `**a*b**` の `*` を `**` の終わりと取り違えないための、CommonMark の規則
      const index = openers
        .map(
          (opener) =>
            !(opener.canClose || run.canOpen) ||
            (opener.length + run.length) % 3 !== 0 ||
            (opener.length % 3 === 0 && run.length % 3 === 0),
        )
        .lastIndexOf(true);
      if (index < 0) break;
      const opener = openers[index];
      const size = opener.to - opener.from >= 2 && run.to - run.from >= 2 ? 2 : 1;
      spans.push({
        kind: size === 2 ? 'bold' : 'italic',
        open: { from: opener.to - size, to: opener.to },
        close: { from: run.from, to: run.from + size },
      });
      opener.to -= size;
      run.from += size;
      openers.length = opener.from < opener.to ? index + 1 : index;
    }
    if (run.canOpen && run.from < run.to) openers.push(run);
  }
  return spans;
}

/** 1 つの段落 (`text` は本文の `offset` から始まる) に付いている書式を返す */
function paragraphSpans(text: string, offset: number): Span[] {
  const spans: Span[] = [];
  const ticks = [...text.matchAll(/`+/g)];
  let masked = text;
  for (let i = 0; i < ticks.length; i += 1) {
    const end = ticks.findIndex((tick, j) => j > i && tick[0].length === ticks[i][0].length);
    if (end < 0) continue;
    const [open, close] = [ticks[i], ticks[end]].map((tick) => ({
      from: tick.index,
      to: tick.index + tick[0].length,
    }));
    spans.push({ kind: 'code', open, close });
    // コードの中の記号は書式として扱わない
    masked = masked.slice(0, open.to) + 'x'.repeat(close.from - open.to) + masked.slice(close.from);
    i = end;
  }
  masked = masked.replace(/\\[*~]/g, 'xx');

  const tildes = [...masked.matchAll(/~{2,}/g)];
  for (let i = 0; i + 1 < tildes.length; i += 2) {
    const [open, close] = [tildes[i], tildes[i + 1]].map((mark) => ({
      from: mark.index,
      to: mark.index + mark[0].length,
    }));
    spans.push({ kind: 'strike', open, close });
  }

  spans.push(
    ...starSpans(
      [...masked.matchAll(/\*+/g)].map((mark) => {
        const to = mark.index + mark[0].length;
        return {
          from: mark.index,
          to,
          length: mark[0].length,
          canOpen: /\S/.test(masked[to] ?? ''),
          canClose: /\S/.test(masked[mark.index - 1] ?? ''),
        };
      }),
    ),
  );
  const shift = ({ from, to }: Range) => ({ from: from + offset, to: to + offset });
  return spans.map(({ kind, open, close }) => ({ kind, open: shift(open), close: shift(close) }));
}

function findSpans({ doc }: EditorState, { from, to }: Range): Span[] {
  let first = doc.lineAt(from).number;
  let last = doc.lineAt(to).number;
  while (first > 1 && doc.line(first - 1).text.trim()) first -= 1;
  while (last < doc.lines && doc.line(last + 1).text.trim()) last += 1;

  const spans: Span[] = [];
  let start = doc.line(first).from;
  for (let n = first; n <= last; n += 1) {
    const line = doc.line(n);
    const isFence = /^\s*(?:~{3,}[^~]*|`{3,}[^`]*)$/.test(line.text);
    // 別の段落や項目の記号とは組にしない。まとめて選んで付けた時だけは、またいで外せるようにする
    const isBreak =
      !(from < line.from && line.from <= to) &&
      /^\s*(?:$|[-+*]\s|\d+[.)]\s|#{1,6}\s|>|\|)/.test(line.text);
    if (isFence || isBreak) {
      if (start < line.from) spans.push(...paragraphSpans(doc.sliceString(start, line.from), start));
      start = isFence ? Math.min(line.to + 1, doc.length) : line.from;
    }
  }
  const end = doc.line(last).to;
  if (start < end) spans.push(...paragraphSpans(doc.sliceString(start, end), start));
  return spans;
}

/**
 * 太字などの書式を付ける。選択範囲 (未選択ならカーソル) がすでにその書式の中なら外す。
 * 一部だけに付いている時は、全体を 1 つの書式にまとめる。
 */
export function toggleInlineMark(state: EditorState, kind: InlineMark): TransactionSpec {
  const { from, to } = state.selection.main;
  const mark = MARKS[kind];
  const spans = findSpans(state, { from, to }).filter(
    ({ kind: found, open, close }) =>
      found === kind &&
      (from === to ? open.from < from && to < close.to : open.from < to && from < close.to),
  );
  const marks = spans
    .flatMap(({ open, close }) => [open, close])
    .sort((a, b) => a.from - b.from);

  // ほかの書式の記号だけが外側に残る時 (`***a***` など) も、全体に付いているとみなす
  let hasPlainText = false;
  for (let position = from; position < to && !hasPlainText; position += 1) {
    hasPlainText =
      /[^\s*~`]/.test(state.sliceDoc(position, position + 1)) &&
      !spans.some(({ open, close }) => open.from <= position && position < close.to);
  }
  if (spans.length > 0 && !hasPlainText) {
    const changes = state.changes(marks);
    return {
      changes,
      selection: { anchor: changes.mapPos(from), head: changes.mapPos(to) },
    };
  }

  const start = Math.min(from, ...marks.map((m) => m.from));
  const end = Math.max(to, ...marks.map((m) => m.to));
  let inner = '';
  let position = start;
  for (const m of marks) {
    inner += state.sliceDoc(position, m.from);
    position = m.to;
  }
  inner += state.sliceDoc(position, end);
  // 記号の内側に空白があると書式として働かないため、前後の空白は外に出す
  const lead = inner.trim() ? inner.slice(0, inner.length - inner.trimStart().length) : '';
  const tail = inner.trim() ? inner.slice(inner.trimEnd().length) : '';
  const body = inner.trim() || inner || mark.placeholder;
  const anchor = start + lead.length + mark.text.length;
  return {
    changes: { from: start, to: end, insert: lead + mark.text + body + mark.text + tail },
    selection: { anchor, head: anchor + body.length },
  };
}
