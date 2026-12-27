import MarkdownIt from 'markdown-it';
import { expect, test } from 'vitest';
import { dedentFence, fenceIndent, indentFence } from '../src/utils/fenceIndent';

const json = '   ```json\n   {\n     "id": "myplugin"\n   }\n   ```';

test('字下げされたフェンスを行頭から始まる形に直し、内側の字下げは保つ', () => {
  expect(dedentFence(json)).toBe('```json\n{\n  "id": "myplugin"\n}\n```');
  expect(dedentFence('```js\n  a\n```')).toBe('```js\n  a\n```');
});

test('字下げを外して戻すと元の Markdown になる', () => {
  for (const source of [json, '\t~~~\n\ta\n\n\t\tb\n\t~~~', '      ```\n      a\n      ```']) {
    expect(indentFence(dedentFence(source), fenceIndent(source))).toBe(source);
  }
});

test('字下げの足りない行や、桁をまたぐタブを壊さない', () => {
  expect(dedentFence('   ```\n a\n\tb\n   ```')).toBe('```\na\n b\n```');
});

test('リスト内のコードは markdown-it が解釈する内容と一致する', () => {
  const code = (source: string) =>
    new MarkdownIt().parse(source, {}).find((token) => token.type === 'fence')?.content;
  expect(code(dedentFence(json))).toBe(code(`2. 作成する\n\n${json}`));
});
