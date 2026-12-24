import { EditorState } from '@codemirror/state';
import { markdown } from '@codemirror/lang-markdown';
import { describe, expect, it } from 'vitest';
import { completeCodeFence, toggleCodeBlock } from '../src/utils/codeBlockToggle';

function apply(marked: string) {
  const anchor = marked.indexOf('«');
  const head = marked.indexOf('»') - 1;
  const doc = marked.replace(/[«»]/g, '');
  const state = EditorState.create({ doc, selection: { anchor, head }, extensions: markdown() });
  const change = toggleCodeBlock(state);
  return change ? state.update(change).state.doc.toString() : null;
}

describe('Code Block toolbar command', () => {
  it('wraps an ordinary selection', () => {
    expect(apply('«text»')).toBe('\n```\ntext\n```\n');
  });

  it('removes the fence only for the full contents and preserves surrounding text', () => {
    expect(apply('before\n\n~~~js\n«\n  one\n\ntwo\n»\n~~~\n\nafter'))
      .toBe('before\n\n\n  one\n\ntwo\n\n\nafter');
    expect(apply('```js\n«line\n»```')).toBe('line');
  });

  it.each([
    '```\n«one»\ntwo\n```',
    '```\none«»\n```',
    '```\n«  one \n»two\n```',
    '```\n  «one»\n```',
    '«before\n\n```\none»\n```',
    '```\n«one\n```\n\nafter»',
    '«```\none\n```»',
    '```\n«one\n```\n\n```\ntwo»\n```',
    '```\n«one»',
    '```\n«»```',
  ])('ignores a selection that does not cover exactly one block body (%s)', marked => {
    expect(apply(marked)).toBeNull();
  });

  it('retains list markers and removes indentation from fully selected indented code', () => {
    expect(apply('- ```js\n  «hi\n  hello»\n  ```')).toBe('- hi\n  hello');
    expect(apply('    «one\n    two»')).toBe('one\ntwo');
  });
});

describe('Enter after an opening code fence', () => {
  it.each([
    ['```', '\n\n```', 4],
    ['  ````ts', '\n  \n  ````', 11],
    ['> - ~~~js', '\n>   \n>   ~~~', 14],
  ])('inserts a matching closer for %s and places the cursor inside', (doc, suffix, cursor) => {
    const state = EditorState.create({ doc, selection: { anchor: doc.length }, extensions: markdown() });
    const change = completeCodeFence(state);
    expect(change).not.toBeNull();
    const next = state.update(change!).state;
    expect(next.doc.toString()).toBe(doc + suffix);
    expect(next.selection.main.head).toBe(cursor);
  });

  it.each([
    ['```\ncode\n```', 3],
    ['~~~\n```', 7],
    ['```\n```', 7],
    ['text ```', 8],
    ['```js', 3],
  ])('leaves an ordinary Enter available in %s', (doc, anchor) => {
    const state = EditorState.create({ doc, selection: { anchor }, extensions: markdown() });
    expect(completeCodeFence(state)).toBeNull();
  });
});
