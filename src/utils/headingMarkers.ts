import { ensureSyntaxTree } from '@codemirror/language';
import type { ChangeSpec, EditorState } from '@codemirror/state';

export function changeHeadingMarkers(state: EditorState, level = 0): ChangeSpec[] {
  const { doc, selection } = state;
  const { from, to } = selection.main;
  const first = doc.lineAt(from);
  const last = doc.lineAt(to > from ? to - 1 : to);
  const tree = ensureSyntaxTree(state, doc.length, 50);
  if (!tree) return [];
  const changes: ChangeSpec[] = [];
  const handled = new Set<number>();
  const marker = '#'.repeat(level);

  tree.iterate({
    from: first.from,
    to: last.to,
    enter({ name, node }) {
      if (name === 'FencedCode' || name === 'CodeBlock') {
        for (let n = doc.lineAt(node.from).number; n <= doc.lineAt(node.to).number; n++) handled.add(n);
        return false;
      }
      if (!/^(?:ATXHeading[1-6]|SetextHeading[12])$/.test(name)) return;
      const [opening, closing] = node.getChildren('HeaderMark');
      if (!opening) return;
      const headingLine = doc.lineAt(node.from).number;
      for (let n = headingLine; n <= doc.lineAt(node.to).number; n++) handled.add(n);

      if (name.startsWith('SetextHeading')) {
        const underline = doc.lineAt(opening.from);
        if (level === 1 || level === 2) {
          if (name === 'SetextHeading' + level) return false;
          changes.push({
            from: opening.from,
            to: opening.to,
            insert: (level === 1 ? '=' : '-').repeat(opening.to - opening.from),
          });
          return false;
        }
        if (level) {
          changes.push({ from: node.from, insert: marker + ' ' });
          const quotes = node.getChildren('QuoteMark').reverse();
          for (let n = headingLine + 1; n < underline.number; n++) {
            const line = doc.line(n);
            const quote = quotes.find((mark) => mark.from >= line.from && mark.to <= line.to);
            const start = quote?.to ?? line.from;
            const indent = /^[ \t]*/.exec(doc.sliceString(start, line.to))?.[0].length ?? 0;
            changes.push({ from: line.from - 1, to: start + indent, insert: ' ' });
          }
          changes.push({ from: underline.from - 1, to: underline.to });
          return false;
        }
        const followedByText = underline.number < doc.lines && doc.line(underline.number + 1).text.trim();
        changes.push({ from: followedByText ? opening.from : underline.from - 1, to: underline.to });
        return false;
      }

      if (level) {
        const space = /^[ \t]*/.exec(doc.sliceString(opening.to, node.to))?.[0] || ' ';
        const to = Math.min(opening.to + space.length, node.to);
        const insert = marker + space;
        if (doc.sliceString(opening.from, to) === insert) return false;
        changes.push({
          from: opening.from,
          to,
          insert,
        });
        return false;
      }

      const body = doc.sliceString(opening.to, closing?.from ?? node.to);
      const text = body.trimStart();
      const bodyStart = opening.to + body.length - text.length;
      const escapeHeading = /^#{1,6}(?:[ \t]|$)/.test(text);
      changes.push({ from: opening.from, to: bodyStart, insert: escapeHeading ? '\\' : '' });
      if (closing) changes.push({ from: bodyStart + text.trimEnd().length, to: node.to });
      return false;
    },
  });
  if (level) {
    for (let n = first.number; n <= last.number; n++) {
      if (handled.has(n)) continue;
      changes.push({ from: doc.line(n).from, insert: marker + ' ' });
    }
  }
  return changes;
}
