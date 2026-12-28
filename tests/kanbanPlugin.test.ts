import { describe, expect, it } from 'vitest';
// @ts-expect-error プラグインは型定義の無い ES module
import { parseBoard, replaceBoard, serializeBoard } from '../plugin-dev/plugins/kanban/kanban.js';

const fence = (inner: string) => '```kanban\n' + inner + '```\n';

describe('kanban source', () => {
  it('round-trips separators, line breaks and backslashes', () => {
    const board = {
      head: [],
      columns: [{
        title: 'a]b',
        rest: [],
        cards: [
          { title: '- x | y', memo: '1\n```\n# h\\n | C:\\new', due: '2027-01-10', color: 'red', extra: [] },
          { title: 't', memo: '', due: '', color: 'blue', extra: [] },
        ],
      }],
    };
    const source = serializeBoard(board);
    expect(parseBoard(source)).toEqual(board);
    expect(source.trimEnd().split('\n')).toHaveLength(3);
  });

  it('keeps lines and fields it does not understand', () => {
    const source = 'memo\n[A]\n- x | | | | extra\nfree text\n[B]\n';
    expect(serializeBoard(parseBoard(source))).toBe(source);
  });

  it('puts cards written before any column into a default column', () => {
    expect(serializeBoard(parseBoard('- x\n'))).toBe('[未着手]\n- x\n');
  });
});

describe('writing a board back', () => {
  it('changes only the block at the given position', () => {
    const body = `# t\n${fence('[A]\n')}mid\n${fence('[A]\n')}end`;
    expect(replaceBoard(body, '[A]\n', '[B]\n', 1, 2)).toBe(`# t\n${fence('[A]\n')}mid\n${fence('[B]\n')}end`);
  });

  it('ignores a board shown inside another fence', () => {
    const sample = '````md\n' + fence('[A]\n') + '````\n';
    expect(replaceBoard(sample + fence('[A]\n'), '[A]\n', '[B]\n')).toBe(sample + fence('[B]\n'));
  });

  it('keeps indentation and CRLF', () => {
    expect(replaceBoard('- a\n  ```kanban\n  [A]\n  ```\n', '[A]\n', '[B]\n- x\n')).toBe('- a\n  ```kanban\n  [B]\n  - x\n  ```\n');
    expect(replaceBoard('```kanban\r\n[A]\r\n```\r\n', '[A]\n', '[B]\n')).toBe('```kanban\r\n[B]\r\n```\r\n');
  });

  it('refuses when the block is missing, ambiguous or unclosed', () => {
    expect(replaceBoard(fence('[A]\n'), '[X]\n', '[B]\n')).toBeNull();
    expect(replaceBoard(fence('[A]\n').repeat(2), '[A]\n', '[B]\n')).toBeNull();
    expect(replaceBoard('```kanban\n[A]\n', '[A]\n', '[B]\n')).toBeNull();
  });

  it('fills an empty block', () => {
    expect(replaceBoard(fence(''), '', '[A]\n')).toBe(fence('[A]\n'));
  });
});
