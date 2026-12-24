import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  /** ボタン中央の x とピッカー上端の y（ビューポート座標） */
  x: number;
  y: number;
  /** サイズ選択時のコールバック */
  onSelect: (rows: number, cols: number) => void;
  /** 閉じる */
  onClose: () => void;
}

const INITIAL_SIZE = 8;

/**
 * 吹き出し型のポップアップで、グリッド上にマウスを移動して
 * 行 × 列を選択し、クリックでそのサイズのテーブルを挿入する。
 */
export default function TablePicker({ x, y, onSelect, onClose }: Props) {
  const [hover, setHover] = useState<{ row: number; col: number }>({
    row: 1,
    col: 1,
  });
  const [size, setSize] = useState({ rows: INITIAL_SIZE, cols: INITIAL_SIZE });
  const ref = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const scrollToSelection = useRef(false);
  const gridId = useId();
  const cellId = (row: number, col: number) => `${gridId}-${row}-${col}`;

  useLayoutEffect(() => {
    if (document.activeElement instanceof HTMLElement && document.activeElement !== gridRef.current) {
      previousFocus.current = document.activeElement;
    }
    gridRef.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    if (!scrollToSelection.current) return;
    scrollToSelection.current = false;
    document.getElementById(`${gridId}-${hover.row}-${hover.col}`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        previousFocus.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [onClose]);

  const selectSize = (row: number, col: number) => {
    if (row === hover.row && col === hover.col) return;
    setHover({ row, col });
    if (row >= size.rows || col >= size.cols) {
      setSize((current) => ({
        rows: Math.max(current.rows, row + 1),
        cols: Math.max(current.cols, col + 1),
      }));
    }
  };

  // グリッド要素を生成
  const rows: React.ReactElement[] = [];
  for (let r = 1; r <= size.rows; r++) {
    const cells: React.ReactElement[] = [];
    for (let c = 1; c <= size.cols; c++) {
      const active = r <= hover.row && c <= hover.col;
      cells.push(
        <div
          key={c}
          id={cellId(r, c)}
          className={`table-picker__cell ${active ? 'is-active' : ''}`}
          onPointerMove={() => selectSize(r, c)}
          onClick={() => onSelect(r, c)}
          role="gridcell"
          aria-label={`${r}行 × ${c}列`}
        />,
      );
    }
    rows.push(
      <div key={r} className="table-picker__row" role="row">
        {cells}
      </div>,
    );
  }

  return createPortal(
    <div
      ref={ref}
      className="table-picker"
      style={{
        '--table-picker-anchor': `${x}px`,
        top: y,
        maxHeight: `calc(100vh - ${y + 8}px)`,
      } as CSSProperties}
      role="dialog"
      aria-label="テーブルサイズ"
    >
      <div
        ref={gridRef}
        className="table-picker__grid"
        role="grid"
        tabIndex={0}
        aria-label="テーブルの行数と列数"
        aria-activedescendant={cellId(hover.row, hover.col)}
        onKeyDown={(event) => {
          let { row, col } = hover;
          switch (event.key) {
            case 'ArrowUp': row--; break;
            case 'ArrowDown': row++; break;
            case 'ArrowLeft': col--; break;
            case 'ArrowRight': col++; break;
            case 'Enter':
            case ' ':
              event.preventDefault();
              onSelect(row, col);
              return;
            default: return;
          }
          event.preventDefault();
          row = Math.max(1, row);
          col = Math.max(1, col);
          if (row === hover.row && col === hover.col) return;
          scrollToSelection.current = true;
          selectSize(row, col);
        }}
      >
        {rows}
      </div>
      <div className="table-picker__label">
        {hover.row} 行 × {hover.col} 列
      </div>
    </div>,
    document.body,
  );
}
