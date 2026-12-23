import { markdown } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { changeHeadingMarkers } from '../src/utils/headingMarkers';

function apply(doc: string, anchor: number, head = anchor, level = 0) {
  const state = EditorState.create({ doc, selection: { anchor, head }, extensions: markdown() });
  return state.update({ changes: changeHeadingMarkers(state, level) }).state.doc.toString();
}

describe('TXT toolbar command', () => {
  it('removes opening and closing markers and retains inline formatting', () => {
    expect(apply('> - ###### **Heading** ###', 14)).toBe('> - **Heading**');
  });

  it('converts selected headings and leaves headings outside the selection intact', () => {
    const selected = '# One\nplain\n## Two\n';
    expect(apply(selected + '### Three', 0, selected.length)).toBe('One\nplain\nTwo\n### Three');
  });

  it('removes a Setext underline without absorbing the following heading', () => {
    expect(apply('Title\n===', 6)).toBe('Title');
    expect(apply('Title\n---\nNext\n===', 2)).toBe('Title\n\nNext\n===');
  });

  it('preserves literal hashes and heading-like lines inside code fences', () => {
    expect(apply('# # Title', 4)).toBe('\\# Title');
    const code = '```sh\n# comment\n```';
    expect(apply(code, 8)).toBe(code);
  });
});

describe('Heading toolbar commands', () => {
  it('cycles heading levels without adding extra markers, including on an empty heading', () => {
    let state = EditorState.create({ doc: '', extensions: markdown() });
    for (const level of [1, 2, 2, 6, 1]) {
      state = state.update({ changes: changeHeadingMarkers(state, level) }).state;
      expect(state.doc.toString()).toBe('#'.repeat(level) + ' ');
    }
    expect(apply('## Title', 5, 5, 4)).toBe('#### Title');
  });

  it('sets a common level on the selected lines', () => {
    expect(apply('Plain\n## Two\n# Outside', 0, 13, 3)).toBe('### Plain\n### Two\n# Outside');
  });

  it('changes nested headings and keeps their content', () => {
    expect(apply('> - ## **Heading** ###', 12, 12, 4)).toBe('> - #### **Heading** ###');
    expect(apply('> title\n> continued\n> ===', 3, 3, 3)).toBe('> ### title continued');
    expect(apply('Title\n===', 7, 7, 2)).toBe('Title\n---');
  });
});
