import { useMemo, useState, type CSSProperties } from 'react';
import { readTableCell } from '../utils/markdownTable';

interface Props {
  html: string;
  value: string;
  onEditCell: (row: number, column: number, text: string) => void;
  cellLabel: string;
}

export default function EditableMarkdownTable({ html, value, onEditCell, cellLabel }: Props) {
  const sections = useMemo(() => {
    const template = document.createElement('template');
    template.innerHTML = html;
    const table = template.content.querySelector('table');
    return table ? Array.from(table.children).map((section) => ({
      kind: section.localName === 'thead' ? 'thead' as const : 'tbody' as const,
      rows: Array.from(section.querySelectorAll('tr'), (row) => ({
        line: Number(row.dataset.tableLine),
        cells: Array.from(row.cells, (cell) => ({
          html: cell.innerHTML,
          align: cell.style.textAlign as CSSProperties['textAlign'],
        })),
      })),
    })) : [];
  }, [html]);

  const [edit, setEdit] = useState<{ row: number; column: number; text: string } | null>(null);
  const begin = (row: number, column: number) => {
    setEdit({ row, column, text: readTableCell(value, row, column) });
  };
  if (sections.length === 0) return <div dangerouslySetInnerHTML={{ __html: html }} />;

  return (
    <table className="preview__editable-table">
      {sections.map(({ kind: Section, rows }) => (
        <Section key={Section}>
          {rows.map(({ line, cells }) => (
            <tr key={line} data-table-line={line}>
              {cells.map((cell, column) => {
                const Cell = Section === 'thead' ? 'th' : 'td';
                const editing = edit?.row === line && edit.column === column ? edit : null;
                const label = `${cellLabel} (${line === 0 ? 1 : line}, ${column + 1})`;
                return (
                  <Cell
                    key={column}
                    tabIndex={editing ? -1 : 0}
                    title={cellLabel}
                    style={{ textAlign: cell.align }}
                    onClick={(event) => {
                      if (editing || !(event.target instanceof Element) ||
                          event.target.closest('a, button, input, img, select, textarea')) return;
                      begin(line, column);
                    }}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget || event.key !== 'Enter') return;
                      event.preventDefault();
                      begin(line, column);
                    }}
                  >
                    {editing ? (
                      <input
                        autoFocus
                        className="preview__cell-input"
                        aria-label={label}
                        value={editing.text}
                        onChange={(event) => {
                          const text = event.currentTarget.value;
                          setEdit({ ...editing, text });
                          if (!(event.nativeEvent as InputEvent).isComposing) {
                            onEditCell(line, column, text);
                          }
                        }}
                        onCompositionEnd={(event) => {
                          onEditCell(line, column, event.currentTarget.value);
                        }}
                        onBlur={(event) => {
                          onEditCell(line, column, event.currentTarget.value);
                          setEdit(null);
                        }}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing || event.key !== 'Enter') return;
                          event.preventDefault();
                          event.currentTarget.parentElement?.focus();
                        }}
                      />
                    ) : <span dangerouslySetInnerHTML={{ __html: cell.html }} />}
                  </Cell>
                );
              })}
            </tr>
          ))}
        </Section>
      ))}
    </table>
  );
}
