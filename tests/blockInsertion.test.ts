import { describe, expect, it } from 'vitest';
import { Text } from '@codemirror/state';
import { blockInsertion } from '../src/utils/blockInsertion';

/** `|` の位置に X を入れた結果。結果の `|` はカーソル。 */
function run(source: string): string {
  const pos = source.indexOf('|');
  const text = source.replace('|', '');
  const { from, insert, caret } = blockInsertion(Text.of(text.split('\n')), pos, 'X');
  const next = text.slice(0, from) + insert + text.slice(from);
  return next.slice(0, caret) + '|' + next.slice(caret);
}

describe('blockInsertion', () => {
  it.each([
    ['空のノート', '|', 'X\n|'],
    ['文の途中では分断せず後ろに入れる', 'ab|cd', 'abcd\n\nX\n|'],
    ['文の途中 (後ろに行あり)', 'ab|cd\nef', 'abcd\n\nX\n|\nef'],
    ['行頭では前に入れる', '|abc', 'X\n|\nabc'],
    ['表やリストの直後の空行', '- a\n|', '- a\n\nX\n|'],
    ['空行', 'a\n\n|\nb', 'a\n\nX\n|\nb'],
  ])('%s', (_name, source, expected) => {
    expect(run(source)).toBe(expected);
  });
});
