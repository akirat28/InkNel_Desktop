import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { toggleInlineMark, type InlineMark } from '../src/utils/inlineMarkToggle';

/** «» で囲んだ範囲を選択してボタンを順に押し、選択範囲を «» で示した本文を返す */
function press(marked: string, ...kinds: InlineMark[]) {
  const anchor = marked.indexOf('«');
  const head = marked.indexOf('»') - 1;
  let state = EditorState.create({ doc: marked.replace(/[«»]/g, ''), selection: { anchor, head } });
  for (const kind of kinds) state = state.update(toggleInlineMark(state, kind)).state;
  const { from, to } = state.selection.main;
  return `${state.sliceDoc(0, from)}«${state.sliceDoc(from, to)}»${state.sliceDoc(to)}`;
}

describe.each([
  ['bold', '**', '太字'],
  ['italic', '*', '斜体'],
  ['strike', '~~', '取り消し線'],
  ['code', '`', 'code'],
] as const)('%s', (kind, m, placeholder) => {
  it('1 回目で付け、2 回目で外して元に戻す', () => {
    for (const text of ['a «bc» d', 'あ«「い」»う', '«one\ntwo»', '«one\n\ntwo»', '- «a\n- b»', '# «a»']) {
      expect(press(text, kind)).toBe(text.replace('«', `${m}«`).replace('»', `»${m}`));
      expect(press(text, kind, kind)).toBe(text);
    }
  });

  it('選択範囲の前後の空白は、記号の外に出す', () => {
    expect(press('a« bc »d', kind)).toBe(`a ${m}«bc»${m} d`);
  });

  it.each([
    [`a «${m}bc${m}» d`, 'a «bc» d'],
    [`a ${m}b«»c${m} d`, 'a b«»c d'],
    [`a ${m}b«c»d${m} e`, 'a b«c»d e'],
    [`«${m}a${m} ${m}b${m}»`, '«a b»'],
  ])('付いている中なら外す: %s', (before, after) => {
    expect(press(before, kind)).toBe(after);
  });

  it('一部だけに付いている時は全体に付ける', () => {
    expect(press(`«a ${m}b${m} c»`, kind)).toBe(`${m}«a b c»${m}`);
    expect(press(`«a ${m}b» c${m}`, kind)).toBe(`${m}«a b c»${m}`);
  });

  it('前後にある別の書式は変えない', () => {
    expect(press(`${m}a${m} «b» ${m}c${m}`, kind)).toBe(`${m}a${m} ${m}«b»${m} ${m}c${m}`);
    expect(press(`- ${m}a\n- «b»\n- c${m}`, kind)).toBe(`- ${m}a\n- ${m}«b»${m}\n- c${m}`);
  });

  it('未選択なら見本の文字を入れる', () => {
    expect(press('a «»', kind)).toBe(`a ${m}«${placeholder}»${m}`);
  });

  it('コードブロックの囲みは外さない', () => {
    expect(press('~~~js\n«a»\n~~~', kind)).toBe(`~~~js\n${m}«a»${m}\n~~~`);
    expect(press('```js\n«a»\n```', kind)).toBe(`\`\`\`js\n${m}«a»${m}\n\`\`\``);
  });
});

describe('書式の組み合わせ', () => {
  it('太字と斜体を別々に付け外しする', () => {
    expect(press('«a»', 'bold', 'italic')).toBe('***«a»***');
    expect(press('***«a»***', 'bold')).toBe('*«a»*');
    expect(press('***«a»***', 'italic')).toBe('**«a»**');
    expect(press('«***a***»', 'bold')).toBe('«*a*»');
    expect(press('**a *«b»* c**', 'italic')).toBe('**a «b» c**');
    expect(press('あ**い*«う»*え**お', 'bold')).toBe('あい*«う»*えお');
    expect(press('**«a»**', 'italic', 'italic', 'bold')).toBe('«a»');
  });

  it('どの順に外しても元に戻る', () => {
    const all: InlineMark[] = ['bold', 'italic', 'strike'];
    for (const first of all) for (const second of all) {
      if (first === second) continue;
      expect(press('x «a» y', first, second, first, second)).toBe('x «a» y');
      expect(press('x «a» y', first, second, second, first)).toBe('x «a» y');
    }
  });

  it('重ねて付いた記号も 1 回で外す', () => {
    expect(press('a、~~~~~~~~~~«bc»~~~~~~~~~~、d', 'strike')).toBe('a、«bc»、d');
    expect(press('****«bc»****', 'bold')).toBe('«bc»');
    expect(press('```«bc»```', 'code')).toBe('«bc»');
  });

  it('書式ではない記号は消さない', () => {
    expect(press('2 * «3» * 4', 'italic')).toBe('2 * *«3»* * 4');
    expect(press('\\*«a»\\*', 'italic')).toBe('\\**«a»*\\*');
    expect(press('`*` «a» `*`', 'italic')).toBe('`*` *«a»* `*`');
    expect(press('* «a»\n* b', 'italic', 'italic')).toBe('* «a»\n* b');
  });
});
