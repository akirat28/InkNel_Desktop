import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { NoteMeta } from '../global';
import { useT } from '../i18n';
import { buildLinkGraph } from '../utils/linkGraph';
import { buildPath } from '../utils/notePath';

const NODE_W = 160;
const NODE_H = 32;
const GAP_X = 64;
const GAP_Y = 16;
const PAD = 32;
const MIN_SCALE = 0.8;

interface Props {
  notes: NoteMeta[];
  activeId: string;
  /** AI に渡さない、パスワード未解除のシークレットノート */
  lockedIds: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onClose: () => void;
}

/** ノートの位置と線の形を決める。 */
function layout(notes: NoteMeta[], activeId: string, lockedIds: ReadonlySet<string>) {
  const graph = buildLinkGraph(notes, activeId, lockedIds);
  const byId = new Map(notes.map((note) => [note.id, note]));
  const rows = Math.max(1, ...graph.columns.map((column) => column.length));
  const inner = rows * (NODE_H + GAP_Y) - GAP_Y;
  const position = new Map(graph.columns.flatMap((column, x) => {
    const top = PAD + (inner - (column.length * (NODE_H + GAP_Y) - GAP_Y)) / 2;
    return column.map((node, y) =>
      [node.id, { x: PAD + x * (NODE_W + GAP_X), y: top + y * (NODE_H + GAP_Y) }] as const);
  }));

  // 線が通る順の ID と、ノートの左右どちらの辺から出入りするか
  const lines = graph.edges.map((edge) => {
    const stops = [edge.from, ...edge.via, edge.to];
    const direction = Math.sign(position.get(stops[1])!.x - position.get(edge.from)!.x);
    // 同じ列どうしは、どちらも右側から出してふくらませる
    return { edge, stops, direction, startSide: direction || 1, endSide: -direction || 1 };
  });

  // 同じ辺に集まる線の端を上下に散らし、どの線の矢印か見分けられるようにする
  const ports = new Map<string, { line: number; end: boolean; toward: number }[]>();
  lines.forEach(({ stops, startSide, endSide }, line) => {
    const add = (id: string, side: number, end: boolean, toward: string) => {
      const key = `${id}|${side}`;
      ports.set(key, [...(ports.get(key) ?? []), { line, end, toward: position.get(toward)!.y }]);
    };
    add(stops[0], startSide, false, stops[1]);
    add(stops[stops.length - 1], endSide, true, stops[stops.length - 2]);
  });
  const portY = new Map<string, number>();
  for (const list of ports.values()) {
    list.sort((a, b) => a.toward - b.toward);
    const gap = Math.min(10, (NODE_H - 8) / list.length);
    list.forEach(({ line, end }, i) => portY.set(`${line}|${end}`, NODE_H / 2 + (i - (list.length - 1) / 2) * gap));
  }

  return {
    nodes: graph.columns.flat().filter((node) => !node.passage).map((node) => ({
      ...node,
      ...position.get(node.id)!,
      note: byId.get(node.id)!,
    })),
    edges: lines.map(({ edge, stops, direction, startSide, endSide }, line) => {
      const start = position.get(edge.from)!;
      const end = position.get(edge.to)!;
      const side = (x: number, s: number) => (s > 0 ? x + NODE_W : x);
      let x = side(start.x, startSide);
      let y = start.y + portY.get(`${line}|false`)!;
      let path = `M${x} ${y}`;
      const curve = (toX: number, toY: number) => {
        const bend = (direction || 1) * GAP_X * 0.6;
        path += `C${x + bend} ${y} ${direction ? toX - bend : toX + bend} ${toY} ${toX} ${toY}`;
        x = toX;
        y = toY;
      };
      for (const id of stops.slice(1, -1)) {
        const passage = position.get(id)!;
        curve(side(passage.x, -direction), passage.y + NODE_H / 2);
        x = side(passage.x, direction);
        path += `H${x}`;
      }
      curve(side(end.x, endSide), end.y + portY.get(`${line}|true`)!);
      return { ...edge, path };
    }),
    width: PAD * 2 + graph.columns.length * (NODE_W + GAP_X) - GAP_X,
    height: PAD * 2 + inner,
  };
}

/** 今のノートとつながっているノートを、連携の向きの矢印付きで図にする。 */
export default function LinkChainPanel({ notes, activeId, lockedIds, onSelect, onClose }: Props) {
  const text = useT().linkChain;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const { nodes, edges, width, height } = useMemo(() => layout(notes, activeId, lockedIds), [notes, activeId, lockedIds]);

  // 全体が入るように縮小する。小さすぎて読めなくなる手前で止め、あとはスクロールで見る
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const fit = () => {
      const { width: w, height: h } = scroller.getBoundingClientRect();
      setScale(Math.min(1, Math.max(MIN_SCALE, Math.min(w / width, h / height))));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [width, height]);

  useEffect(() => {
    const previous = document.activeElement;
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  // 大きな図でも、開いた時に今のノートが見えるようにする
  const activeNode = nodes.find((node) => node.id === activeId);
  const activeX = activeNode?.x ?? 0;
  const activeY = activeNode?.y ?? 0;
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    scroller.scrollLeft = (activeX + NODE_W / 2) * scale - scroller.clientWidth / 2;
    scroller.scrollTop = (activeY + NODE_H / 2) * scale - scroller.clientHeight / 2;
  }, [activeX, activeY, scale]);

  // 裏の本文やボタンにフォーカスがあっても閉じられるよう、ノートの範囲の Esc を受ける
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      if (e.target !== document.body && !(e.target instanceof Element && e.target.closest('.note'))) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      ref={panelRef}
      className="link-chain"
      role="dialog"
      aria-label={text.title}
      tabIndex={-1}
    >
      <div className="link-chain__header">
        <span className="link-chain__heading">{text.title}</span>
        <span className="link-chain__legend">
          <span className="link-chain__key is-active">{text.current}</span>
          <span className="link-chain__key is-read">{text.read}</span>
          <span className="link-chain__key">{text.other}</span>
        </span>
        <button type="button" className="link-chain__close" onClick={onClose} title={text.close} aria-label={text.close}>
          ×
        </button>
      </div>
      <div className="link-chain__scroll" ref={scrollRef}>
        <div className="link-chain__canvas" style={{ width, height, zoom: scale }}>
          <svg width={width} height={height} aria-hidden="true">
            <defs>
              {(['is-read', 'is-other'] as const).map((kind) => (
                <marker key={kind} id={`link-chain-${kind}`} className={`link-chain__arrow ${kind}`} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                  <path d="M0 0L8 4L0 8z" />
                </marker>
              ))}
            </defs>
            {edges.map((edge) => {
              const kind = edge.followed ? 'is-read' : 'is-other';
              const arrow = `url(#link-chain-${kind})`;
              return (
                <path
                  key={`${edge.from}>${edge.to}`}
                  className={`link-chain__edge ${kind}`}
                  d={edge.path}
                  markerEnd={arrow}
                  markerStart={edge.mutual ? arrow : undefined}
                />
              );
            })}
          </svg>
          {nodes.map(({ id, note, x, y, read }) => {
            const active = id === activeId;
            return (
              <button
                key={id}
                type="button"
                className={`link-chain__node${active ? ' is-active' : read ? ' is-read' : ''}`}
                style={{ left: x, top: y, width: NODE_W, height: NODE_H }}
                title={buildPath(note.folder, note.title) || text.untitled}
                aria-current={active || undefined}
                onClick={() => (active ? onClose() : onSelect(id))}
              >
                {note.title || text.untitled}
              </button>
            );
          })}
        </div>
      </div>
      <p className="link-chain__hint">{text.hint}</p>
    </div>
  );
}
