import { describe, expect, it } from 'vitest';
import MarkdownIt from 'markdown-it';
import { readTableCell, replaceTableCell } from '../src/utils/markdownTable';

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
