import { describe, expect, it } from 'vitest';
import MarkdownIt from 'markdown-it';
import { markdown } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { Table } from '@lezer/markdown';
import { insertTableCheckbox, readTableCell, replaceTableCell } from '../src/utils/markdownTable';

describe('editing Markdown table cells', () => {
  it('changes one cell without rewriting other Markdown or alignments', () => {
    const table = '| **One** | Two |\n| :--- | ---: |\n| a \\| b | **keep** |';
    expect(readTableCell(table, 2, 0)).toBe('a | b');
    expect(replaceTableCell(table, 2, 0, 'x | y')).toBe(
      '| **One** | Two |\n| :--- | ---: |\n| x \\| y | **keep** |',
    );
  });

  it('keeps empty edge cells in tables without outer pipes', () => {
    const table = 'One | Two\n--- | ---\nLeft | Right';
    const first = replaceTableCell(table, 0, 0, '');
    const last = replaceTableCell(first, 0, 1, '');
    expect(last).toBe('| | |\n--- | ---\nLeft | Right');
    expect(new MarkdownIt().render(last)).toContain('<th></th>\n<th></th>');
  });

  it('can fill a cell omitted from a short row', () => {
    const table = '| A | B | C |\n| --- | --- | --- |\n| first |';
    expect(replaceTableCell(table, 2, 2, 'last')).toBe(
      '| A | B | C |\n| --- | --- | --- |\n| first | | last |',
    );
  });

  it('keeps the next delimiter when an unpadded cell ends in a backslash', () => {
    const table = '|A|B|\n|---|---|\n|first|other|';
    const result = replaceTableCell(table, 2, 0, 'text\\');
    expect(result).toBe('|A|B|\n|---|---|\n|text\\ |other|');
    expect(readTableCell(result, 2, 1)).toBe('other');
  });
});

describe('inserting a checkbox from the toolbar', () => {
  const table = '| One | Two |\n| :--- | ---: |\n| a \\| b | keep |';
  const createState = (doc: string, anchor: number) =>
    EditorState.create({ doc, selection: { anchor }, extensions: markdown({ extensions: Table }) });

  it('uses the rendered cell instead of the editor selection and preserves its draft', () => {
    const state = createState('Before\n\n' + table, 0);
    const edit = insertTableCheckbox(state, { start: 8, row: 2, column: 1, draft: 'draft | value' });
    expect(edit).not.toBeNull();
    expect(state.update(edit!).state.doc.toString()).toBe(
      'Before\n\n| One | Two |\n| :--- | ---: |\n| a \\| b | [ ] draft \\| value |',
    );
  });

  it('inserts into the source cell under the cursor and leaves the separator intact', () => {
    const state = createState(table, table.indexOf('b |'));
    expect(state.update(insertTableCheckbox(state)!).state.doc.toString()).toBe(
      '| One | Two |\n| :--- | ---: |\n| [ ] a \\| b | keep |',
    );
    expect(insertTableCheckbox(createState(table, table.indexOf(':---')))).toEqual({});
    expect(insertTableCheckbox(createState('plain | text', 1))).toBeNull();
  });
});
