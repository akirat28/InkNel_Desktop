import { describe, expect, it } from 'vitest';
import { ChangeSet, Text } from '@codemirror/state';
import { moveBlock } from '../src/utils/moveBlock';

function run(source: string, item: string, target: number): string | null {
  const doc = Text.of(source.split('\n'));
  const from = source.indexOf(item);
  const changes = moveBlock(doc, { from, to: from + item.length }, target);
  return changes && ChangeSet.of(changes, doc.length).apply(doc).toString();
}

describe('moveBlock', () => {
  it.each([
    ['下へ', 'X\n\na\n\nb', 'X', 5, 'a\n\nX\n\nb'],
    ['文章の間へ (空行を補う)', 'X\n\na\nb', 'X', 4, 'a\n\nX\n\nb'],
    ['末尾へ', 'X\n\na', 'X', 4, 'a\n\nX'],
    ['末尾が空行のとき', 'X\n\na\n', 'X', 5, 'a\n\nX'],
    ['先頭へ', 'a\n\nb\n\nX', 'X', 1, 'X\n\na\n\nb'],
    ['途中から上へ', 'a\n\nb\n\nX\n\nc', 'X', 3, 'a\n\nX\n\nb\n\nc'],
    ['同じ行の片方だけ', 'a\n\nXY\n\nb', 'Y', 1, 'Y\n\na\n\nX\n\nb'],
    ['同じ行の先頭側を下へ', 'XY\n\nb', 'X', 4, 'Y\n\nb\n\nX'],
  ])('%s', (_name, source, item, target, expected) => {
    expect(run(source, item, target)).toBe(expected);
  });

  it.each([3, 4, 5])('位置が変わらない (%i 行目の前)', (target) => {
    expect(run('a\n\nX\n\nb', 'X', target)).toBeNull();
  });
});
