/**
 * 質問に関係するノートを探し、連携と共通のタグをたどって集める。
 * 外部の AI に渡す内容を決めるので、シークレットノートとゴミ箱は渡す前に除いておくこと。
 */

export interface KnowledgeNote {
  id: string;
  title: string;
  folder: string;
  tags: string[];
  linkedNoteIds: string[];
  body: string;
  createdAt: number;
  updatedAt: number;
}

/** AI との会話を残したノートに必ず付けるタグ。どの記録にも付くので、関連の判断には使わない */
export const RECORD_TAG = 'AI記録';

const MAX_HITS = 5;
const MAX_SHARED_TAG_NOTES = 4;
const MAX_LINKED_NOTES = 8;
const MAX_TAGS = 6;
const AUTO_LINKS = 5;
const MAX_LINKS = 12;

const normalize = (text: string) => text.normalize('NFKC').toLowerCase();

// ============================================================
// 検索
// ============================================================

const STOP_WORDS = new Set(
  (
    '教え 教える 方法 質問 回答 場合 何 誰 時 事 物 中 使い ください について どうやって できる できます します しました ' +
    'ですか でしょうか ありますか ありがとう それぞれ という ところ ために the an is are was what how why when where ' +
    'to of in and or for do does can my me you with on it its this that please about from be as at'
  ).split(' '),
);
const segmenter = new Intl.Segmenter('ja', { granularity: 'word' });

/** 文章から、検索に使う言葉を取り出す */
export function searchTerms(text: string): string[] {
  const words = [...segmenter.segment(normalize(text))]
    .filter((s) => s.isWordLike)
    .map((s) => s.segment)
    .filter((w) => !STOP_WORDS.has(w) && !/^\p{sc=Hiragana}{1,2}$/u.test(w));
  const long = words.filter((w) => w.length > 1);
  // 1 文字の言葉はどこにでも一致するので、ほかに手がかりが無い時だけ使う
  return [...new Set(long.length > 0 ? long : words)];
}

function occurrences(text: string, term: string): number[] {
  const found: number[] = [];
  const latin = /^[a-z0-9]/.test(term);
  for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + term.length)) {
    // 英数字は語の頭だけに一致させる (「go」が「mango」に一致しないように)
    if (!latin || i === 0 || !/[a-z0-9]/.test(text[i - 1])) found.push(i);
  }
  return found;
}

export interface Hit {
  note: KnowledgeNote;
  score: number;
  /** 質問の言葉のうち、珍しさで重み付けしてどれだけ含むか (0〜1) */
  coverage: number;
}

export function searchKnowledge(notes: readonly KnowledgeNote[], query: string): Hit[] {
  const terms = searchTerms(query);
  const texts = notes.map((note) => ({
    title: normalize(note.title),
    tags: normalize(note.tags.filter((tag) => tag !== RECORD_TAG).join('\n')),
    folder: normalize(note.folder),
    body: normalize(note.body),
  }));
  const scores = notes.map(() => ({ score: 0, matched: 0 }));
  let total = 0;
  for (const term of terms) {
    const strengths = texts.map(({ title, tags, folder, body }) => {
      const inBody = occurrences(body, term).length;
      return (
        (occurrences(title, term).length ? 3 : 0) +
        (occurrences(tags, term).length ? 2.5 : 0) +
        (occurrences(folder, term).length ? 0.5 : 0) +
        (inBody ? 1 + Math.min(Math.log2(inBody) * 0.3, 1) : 0)
      );
    });
    const count = strengths.filter((s) => s > 0).length;
    const rarity = Math.log(1 + notes.length / (count + 0.5));
    total += rarity;
    strengths.forEach((strength, i) => {
      if (strength === 0) return;
      scores[i].score += strength * rarity;
      scores[i].matched += rarity;
    });
  }
  return notes
    .map((note, i) => {
      const coverage = total > 0 ? scores[i].matched / total : 0;
      return { note, coverage, score: scores[i].score * (0.5 + coverage) };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt);
}

// ============================================================
// 連携と共通のタグ
// ============================================================

/** 共通していれば関連とみなすタグと、その重み。多くのノートに付くタグほど軽くする */
function tagWeights(notes: readonly KnowledgeNote[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const note of notes) {
    for (const tag of new Set(note.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const weights = new Map<string, number>();
  for (const [tag, count] of counts) {
    const tooCommon = notes.length >= 10 && count > notes.length * 0.3;
    if (tag === RECORD_TAG || count < 2 || tooCommon) continue;
    weights.set(tag, Math.log(1 + notes.length / count));
  }
  return weights;
}

export interface FoundNote {
  note: KnowledgeNote;
  /** なぜ選ばれたか。AI にそのまま渡す */
  reason: string;
  /** 質問に直接一致した */
  direct: boolean;
}

/** 起点のノートから、連携 (2 段先と連携元) と共通のタグでつながるノートを集める */
export function relatedNotes(
  notes: readonly KnowledgeNote[],
  seeds: readonly KnowledgeNote[],
): FoundNote[] {
  const byId = new Map(notes.map((note) => [note.id, note]));
  const seen = new Set(seeds.map((note) => note.id));
  const linked: FoundNote[] = [];
  const further: FoundNote[] = [];
  const shared: FoundNote[] = [];
  const follow = (from: KnowledgeNote, into: FoundNote[]) => {
    for (const id of from.linkedNoteIds) {
      const note = byId.get(id);
      if (!note || seen.has(id)) continue;
      seen.add(id);
      into.push({ note, reason: `「${from.title}」の連携先`, direct: false });
    }
  };
  for (const seed of seeds) follow(seed, linked);
  for (const seed of seeds) {
    for (const note of notes) {
      if (seen.has(note.id) || !note.linkedNoteIds.includes(seed.id)) continue;
      seen.add(note.id);
      linked.push({ note, reason: `「${seed.title}」へ連携しているノート`, direct: false });
    }
  }

  const weights = tagWeights(notes);
  const seedTags = new Set(seeds.flatMap((note) => note.tags).filter((tag) => weights.has(tag)));
  const candidates = notes
    .filter((note) => !seen.has(note.id))
    .map((note) => {
      const common = [...new Set(note.tags)].filter((tag) => seedTags.has(tag));
      return { note, common, weight: common.reduce((sum, tag) => sum + weights.get(tag)!, 0) };
    })
    .filter((c) => c.weight > 0)
    .sort((a, b) => b.weight - a.weight || b.note.updatedAt - a.note.updatedAt)
    .slice(0, MAX_SHARED_TAG_NOTES);
  for (const { note, common } of candidates) {
    seen.add(note.id);
    shared.push({ note, reason: `共通のタグ: ${common.join(', ')}`, direct: false });
  }

  for (const { note } of [...linked]) follow(note, further);
  // 件数で切るので、直接の連携先・共通のタグ・2 つ先の順に並べる
  return [...linked.slice(0, MAX_LINKED_NOTES), ...shared, ...further.slice(0, MAX_LINKED_NOTES)];
}

/** 質問に一致するノートと、そこからつながるノートを集める */
export function findKnowledge(notes: readonly KnowledgeNote[], query: string): FoundNote[] {
  const hits = searchKnowledge(notes, query);
  const strong = hits.filter((hit) => hit.score >= hits[0].score * 0.25).slice(0, MAX_HITS);
  return [
    ...strong.map(({ note }) => ({ note, reason: '質問の言葉に一致', direct: true })),
    ...relatedNotes(notes, strong.slice(0, 3).map(({ note }) => note)).filter(
      (found) => !strong.some(({ note }) => note.id === found.note.id),
    ),
  ];
}

/** 長い本文から、質問の言葉が最も多く出てくる部分を切り出す */
export function excerpt(body: string, query: string, limit: number): { text: string; start: number } {
  if (body.length <= limit) return { text: body, start: 0 };
  const lower = body.toLowerCase();
  const places = searchTerms(query)
    .flatMap((term) => occurrences(lower, term))
    .sort((a, b) => a - b);
  let best = 0;
  let bestCount = 0;
  places.forEach((from, i) => {
    let count = 0;
    while (i + count < places.length && places[i + count] < from + limit * 0.8) count++;
    if (count > bestCount) {
      best = from;
      bestCount = count;
    }
  });
  // 見つけた言葉の少し前の、行の頭から始める
  const lineStart = body.lastIndexOf('\n', Math.max(0, best - limit * 0.1)) + 1;
  const start = best - lineStart > limit * 0.2 ? Math.max(0, best - Math.floor(limit * 0.1)) : lineStart;
  return { text: body.slice(start, start + limit), start };
}

// ============================================================
// 記録に付けるタグと連携
// ============================================================

function cleanTag(tag: string): string {
  return tag.replace(/[,、\r\n\t]+/g, ' ').trim().replace(/^[#＃]+/, '').trim().slice(0, 30);
}

/** 記録に付けるタグを決める。同じ意味のタグが増えないよう、既存の表記に合わせる */
export function chooseTags(
  notes: readonly KnowledgeNote[],
  p: { text: string; suggested: readonly string[]; related: readonly KnowledgeNote[] },
): string[] {
  const existing = new Map<string, string>();
  for (const tag of notes.flatMap((note) => note.tags)) {
    if (!existing.has(normalize(tag))) existing.set(normalize(tag), tag);
  }
  existing.delete(normalize(RECORD_TAG));
  const chosen = new Map<string, string>();
  const add = (tag: string) => {
    const key = normalize(tag);
    if (tag && key !== normalize(RECORD_TAG) && chosen.size < MAX_TAGS) {
      chosen.set(key, existing.get(key) ?? tag);
    }
  };
  for (const tag of p.suggested) add(cleanTag(tag));
  const text = normalize(p.text);
  for (const [key, tag] of existing) {
    if (key.length >= 2 && occurrences(text, key).length > 0) add(tag);
  }
  if (chosen.size === 0) {
    // 手がかりが無ければ、関連するノートのうち複数に付いているタグ、次に最も近いノートのタグを使う
    const weights = tagWeights(notes);
    const counts = new Map<string, number>();
    for (const tag of p.related.flatMap((note) => note.tags)) {
      if (weights.has(tag)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).forEach(([tag]) => add(tag));
  }
  return [RECORD_TAG, ...chosen.values()];
}

/** 記録から連携するノートを決める。AI が使ったと答えたノートを先に、足りない分を検索で補う */
export function chooseLinks(
  notes: readonly KnowledgeNote[],
  p: { query: string; used: readonly string[]; previous?: string },
): KnowledgeNote[] {
  const byId = new Map(notes.map((note) => [note.id, note]));
  const chosen = new Set<KnowledgeNote>();
  for (const id of [p.previous ?? '', ...p.used]) {
    const note = byId.get(id);
    if (note && chosen.size < MAX_LINKS) chosen.add(note);
  }
  // 関係の薄いノートまで結ばないよう、質問の言葉の半分以上を含むものだけにする
  for (const { note, coverage } of searchKnowledge(notes, p.query)) {
    if (chosen.size >= AUTO_LINKS) break;
    if (coverage >= 0.5) chosen.add(note);
  }
  return [...chosen];
}
