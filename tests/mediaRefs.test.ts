import { describe, expect, it } from 'vitest';
import { isAttachmentRow } from '../src/utils/mediaRefs';

const pdf = '[![a (1).pdf](images/x.png)](attachments/x.pdf)';
const zip = '[b.zip](attachments/y.zip)';

describe('isAttachmentRow', () => {
  it.each([
    [pdf, true],
    [zip, true],
    [`${pdf}${zip}`, true],
    [`${zip} ${pdf}`, true],
    ['![c](images/z.png)', true],
    ['', false],
    [`参考: ${zip}`, false],
    [`${pdf} の説明`, false],
    ['[a](https://example.com/a.zip)', false],
    ['[a.pdf](attachments/x.pdf)', false],
  ])('%s → %s', (line, expected) => {
    expect(isAttachmentRow(line)).toBe(expected);
  });
});
