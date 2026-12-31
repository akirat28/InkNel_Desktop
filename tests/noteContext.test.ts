import { describe, expect, it } from 'vitest';
import { withoutLockedNotes } from '../electron/ai/noteContext';

const isSecret = (id: string) => id.startsWith('s');
const context = (id: string | null) => ({
  id,
  title: '題名',
  body: '本文',
  relatedNotes: [
    { id: 'b', title: 'B', body: 'b' },
    { id: 's2', title: '秘密', body: '秘密の本文' },
  ],
});

describe('withoutLockedNotes', () => {
  it('drops everything when the open note is secret', () => {
    expect(withoutLockedNotes(context('s1'), isSecret)).toEqual({ hidden: true });
  });

  it('drops secret linked notes even if the renderer sent them', () => {
    const result = withoutLockedNotes(context('a'), isSecret);
    expect(result.hidden).toBe(false);
    expect(result.context?.body).toBe('本文');
    expect(result.context?.relatedNotes?.map((note) => note.id)).toEqual(['b']);
  });

  it('keeps secret notes that have been unlocked', () => {
    const open = { ...context('s1'), unlockedSecretIds: ['s1'] };
    const result = withoutLockedNotes(open, isSecret);
    expect(result.context?.body).toBe('本文');
    expect(result.context?.relatedNotes?.map((note) => note.id)).toEqual(['b']);
  });

  it('sends nothing without an open note', () => {
    expect(withoutLockedNotes(context(null), isSecret)).toEqual({ hidden: false });
    expect(withoutLockedNotes(undefined, isSecret)).toEqual({ hidden: false });
  });
});
