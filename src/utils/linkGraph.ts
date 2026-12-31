/** 連携 (ノート同士のリンク) をたどり、AI に渡すノートと、図にするための列と線を決める。 */

export interface LinkedNote {
  id: string;
  linkedNoteIds: string[];
}

/** AI チャットがたどる連携の深さ (1 = 直接の連携先だけ) */
export const AI_LINK_DEPTH = 2;

/**
 * AI チャットに本文を渡すノートを、近い順に返す。値はたどってきた連携元の ID。
 * `lockedIds` (パスワード未解除のシークレットノート) は渡さず、開いているノートがそうなら何も渡さない。
 * 渡せる文字数には上限があり後ろから切り捨てられるので、直接の連携先を必ず先にする。
 */
export function notesReadByAi(
  notes: readonly LinkedNote[],
  activeId: string,
  lockedIds: ReadonlySet<string> = new Set(),
): Map<string, string> {
  const byId = new Map(notes.map((note) => [note.id, note]));
  const parents = new Map<string, string>();
  if (lockedIds.has(activeId)) return parents;
  let current = [activeId];
  for (let depth = 1; depth <= AI_LINK_DEPTH; depth++) {
    const next: string[] = [];
    for (const from of current) {
      for (const id of byId.get(from)?.linkedNoteIds ?? []) {
        const note = byId.get(id);
        if (!note || id === activeId || parents.has(id)) continue;
        // その先もたどらない (連携元として題名が伝わるため)
        if (lockedIds.has(id)) continue;
        parents.set(id, from);
        next.push(id);
      }
    }
    current = next;
  }
  return parents;
}

export interface LinkGraphNode {
  id: string;
  /** 0 = 今のノート。右 (+) が連携先側、左 (-) が連携元側 */
  column: number;
  /** AI チャットに本文が渡るノート */
  read: boolean;
  /** ノートではなく、離れた列をつなぐ線の通り道 */
  passage: boolean;
}

export interface LinkGraphEdge {
  from: string;
  to: string;
  /** 互いに連携している */
  mutual: boolean;
  /** `from` から `to` までに通る通り道の ID */
  via: string[];
  /** AI チャットがたどる連携 */
  followed: boolean;
}

export interface LinkGraph {
  /** 左から右の順。各列の中は上から下の順 */
  columns: LinkGraphNode[][];
  edges: LinkGraphEdge[];
}

/** 連携の向きを問わず、`activeId` からたどれるノートをすべて集める。 */
export function buildLinkGraph(
  notes: readonly LinkedNote[],
  activeId: string,
  lockedIds?: ReadonlySet<string>,
): LinkGraph {
  const known = new Set(notes.map((note) => note.id));
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  for (const note of notes) {
    // 削除済みなど、一覧に無いノートへの連携は連携バーと同じく出さない
    const targets = [...new Set(note.linkedNoteIds)].filter((id) => id !== note.id && known.has(id));
    outgoing.set(note.id, targets);
    for (const id of targets) incoming.set(id, [...(incoming.get(id) ?? []), note.id]);
  }
  if (!known.has(activeId)) return { columns: [], edges: [] };

  const columnOf = new Map([[activeId, 0]]);
  const queue = [activeId];
  for (const id of queue) {
    const column = columnOf.get(id)!;
    const visit = (ids: string[] | undefined, next: number) => {
      for (const other of ids ?? []) {
        if (columnOf.has(other)) continue;
        columnOf.set(other, next);
        queue.push(other);
      }
    };
    visit(outgoing.get(id), column + 1);
    visit(incoming.get(id), column - 1);
  }

  const readParents = notesReadByAi(notes, activeId, lockedIds);
  const edges: LinkGraphEdge[] = [];
  const pairs = new Set<string>();
  for (const from of columnOf.keys()) {
    for (const to of outgoing.get(from) ?? []) {
      // 相互の連携は 1 本の線にまとめる
      if (pairs.has(`${to}>${from}`)) continue;
      pairs.add(`${from}>${to}`);
      edges.push({
        from,
        to,
        mutual: outgoing.get(to)!.includes(from),
        via: [],
        followed: readParents.get(to) === from || readParents.get(from) === to,
      });
    }
  }

  const min = Math.min(...columnOf.values());
  const columns: LinkGraphNode[][] = [];
  for (const [id, column] of columnOf) {
    (columns[column - min] ??= []).push({ id, column, read: readParents.has(id), passage: false });
  }

  const near = new Map<string, string[]>();
  const connect = (a: string, b: string) => {
    near.set(a, [...(near.get(a) ?? []), b]);
    near.set(b, [...(near.get(b) ?? []), a]);
  };
  for (const edge of edges) {
    const start = columnOf.get(edge.from)!;
    const end = columnOf.get(edge.to)!;
    const step = Math.sign(end - start);
    let previous = edge.from;
    // 列をまたぐ線がほかのノートの裏を通らないよう、途中の列に通り道を空ける
    for (let column = start + step; step !== 0 && column !== end; column += step) {
      const id = `${edge.from}>${edge.to}@${column}`;
      columns[column - min].push({ id, column, read: false, passage: true });
      edge.via.push(id);
      connect(previous, id);
      previous = id;
    }
    connect(previous, edge.to);
  }

  // 線の交差が減るよう、中央から外側へ「内側の列でつながる相手の平均の高さ」順に並べる
  const height = new Map<string, number>();
  const place = (column: LinkGraphNode[]) =>
    column.forEach((node, i) => height.set(node.id, i - (column.length - 1) / 2));
  const arrange = (index: number, inner: number) => {
    const inside = new Set(columns[inner].map((node) => node.id));
    const weight = new Map(columns[index].map(({ id }) => {
      const others = (near.get(id) ?? []).filter((other) => inside.has(other));
      return [id, others.reduce((sum, other) => sum + height.get(other)!, 0) / Math.max(others.length, 1)];
    }));
    columns[index].sort((a, b) => weight.get(a.id)! - weight.get(b.id)!);
    place(columns[index]);
  };
  const center = -min;
  place(columns[center]);
  for (let i = center + 1; i < columns.length; i++) arrange(i, i - 1);
  for (let i = center - 1; i >= 0; i--) arrange(i, i + 1);

  return { columns, edges };
}
