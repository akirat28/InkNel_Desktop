import { describe, expect, test } from 'vitest';
import {
  chooseLinks,
  chooseTags,
  excerpt,
  findKnowledge,
  RECORD_TAG,
  searchKnowledge,
  searchTerms,
  type KnowledgeNote,
} from '../src/utils/noteKnowledge';

const note = (id: string, over: Partial<KnowledgeNote> = {}): KnowledgeNote => ({
  id,
  title: id,
  folder: '',
  tags: [],
  linkedNoteIds: [],
  body: '',
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

const notes = [
  note('dropbox', {
    title: 'Dropbox 同期の設定',
    tags: ['同期', 'Dropbox'],
    linkedNoteIds: ['key'],
    body: '共有設定からログインすると、ノートが自動で同期されます。',
  }),
  note('key', { title: 'アプリキーの控え', linkedNoteIds: ['console'], body: 'App Console で確認する。' }),
  note('console', { title: 'App Console の手順', body: '権限を付ける。' }),
  note('icloud', { title: 'iCloud の注意', tags: ['同期'], body: '容量に注意する。' }),
  note('back', { title: '作業日誌', linkedNoteIds: ['dropbox'], body: '月曜日の記録。' }),
  note('curry', { title: 'カレーの作り方', tags: ['料理'], body: '玉ねぎを炒める。水を入れて煮込む。' }),
];
const ids = (list: { note: KnowledgeNote }[]) => list.map((f) => f.note.id);

describe('検索', () => {
  test('質問文から、手がかりになる言葉だけを取り出す', () => {
    expect(searchTerms('Dropbox同期の設定方法を教えてください')).toEqual(['dropbox', '同期', '設定']);
    expect(searchTerms('')).toEqual([]);
  });

  test('文章のままの質問でも、合うノートが先頭に来る', () => {
    expect(ids(searchKnowledge(notes, 'ドロップボックスではなくDropboxの同期はどう設定しますか？'))[0]).toBe('dropbox');
    expect(ids(searchKnowledge(notes, '玉ねぎはどうやって炒めますか'))).toEqual(['curry']);
    expect(searchKnowledge(notes, '量子コンピュータの原理')).toEqual([]);
    expect(findKnowledge(notes, '')).toEqual([]);
  });

  test('英単語は語の途中に一致しない', () => {
    const list = [note('a', { body: 'mango juice' }), note('b', { body: 'Go 言語' })];
    expect(ids(searchKnowledge(list, 'go'))).toEqual(['b']);
  });
});

describe('連携と共通のタグ', () => {
  test('一致したノートから、連携先・連携元・共通のタグ・2 つ先をたどる', () => {
    const found = findKnowledge(notes, 'Dropbox の設定');
    expect(ids(found)).toEqual(['dropbox', 'key', 'back', 'icloud', 'console']);
    expect(found.map((f) => f.reason)).toEqual([
      '質問の言葉に一致',
      '「Dropbox 同期の設定」の連携先',
      '「Dropbox 同期の設定」へ連携しているノート',
      '共通のタグ: 同期',
      '「アプリキーの控え」の連携先',
    ]);
  });

  test('記録用のタグと、どのノートにもあるタグでは関連とみなさない', () => {
    const list = Array.from({ length: 12 }, (_, i) =>
      note(`n${i}`, { tags: [RECORD_TAG, '仕事'], body: i === 0 ? '見積書' : '別の話' }),
    );
    expect(ids(findKnowledge(list, '見積書'))).toEqual(['n0']);
  });

  test('互いに連携していても重複しない', () => {
    const list = [
      note('a', { body: '見積書', linkedNoteIds: ['b'] }),
      note('b', { linkedNoteIds: ['a', 'missing'] }),
    ];
    expect(ids(findKnowledge(list, '見積書'))).toEqual(['a', 'b']);
  });
});

describe('抜粋', () => {
  test('長い本文は、質問に関係する部分を返す', () => {
    const body = `${'前置きの行です。\n'.repeat(300)}玉ねぎを炒める。\n${'後の行です。\n'.repeat(300)}`;
    const { text, start } = excerpt(body, '玉ねぎ', 400);
    expect(text).toContain('玉ねぎを炒める');
    expect(text.length).toBeLessThanOrEqual(400);
    expect(body.slice(start, start + text.length)).toBe(text);
    expect(excerpt('短い', '玉ねぎ', 400)).toEqual({ text: '短い', start: 0 });
  });
});

describe('記録のタグと連携', () => {
  test('提案されたタグを整え、既存の表記に合わせる', () => {
    expect(chooseTags(notes, { text: '', suggested: ['#dropbox', 'Dropbox', '新しい,タグ', ' '], related: [] })).toEqual([
      RECORD_TAG,
      'Dropbox',
      '新しい タグ',
    ]);
  });

  test('提案が無ければ、文中の既存タグ、関連ノートのタグの順に使う', () => {
    expect(chooseTags(notes, { text: '同期が遅い', suggested: [], related: [] })).toEqual([RECORD_TAG, '同期']);
    expect(chooseTags(notes, { text: '遅い', suggested: [], related: [notes[0], notes[3]] })).toEqual([RECORD_TAG, '同期']);
    expect(chooseTags(notes, { text: '遅い', suggested: [], related: [] })).toEqual([RECORD_TAG]);
  });

  test('使ったノートと前回の記録を優先し、無関係なノートや存在しない ID は結ばない', () => {
    const pick = (query: string, used: string[], previous?: string) =>
      chooseLinks(notes, { query, used, previous }).map((n) => n.id);
    expect(pick('Dropbox の設定', ['icloud', 'missing'], 'back')).toEqual(['back', 'icloud', 'dropbox']);
    expect(pick('今日の天気と設定', [])).toEqual([]);
  });
});
