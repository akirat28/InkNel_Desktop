/** AI チャットに渡すノートの情報 */
export interface AiNoteContext {
  /** 開いているノート。無ければ null */
  id: string | null;
  title: string;
  body: string;
  relatedNotes?: Array<{
    id: string;
    title: string;
    body: string;
    /** 直接の連携先でない時の、連携元ノートの題名 */
    linkedFrom?: string;
  }>;
  /** パスワードを解除してあり、AI に渡してよいシークレットノート */
  unlockedSecretIds?: string[];
}

/**
 * パスワードを解除していないシークレットノートの題名と本文を取り除く。Renderer でも除いているが、
 * 画面の状態が古い時に送ってしまわないよう、送信の直前に DB の状態で確かめる。
 */
export function withoutLockedNotes(
  context: AiNoteContext | undefined,
  isSecret: (id: string) => boolean,
): { context?: AiNoteContext; hidden: boolean } {
  if (!context?.id) return { hidden: false };
  const isLocked = (id: string) => isSecret(id) && !context.unlockedSecretIds?.includes(id);
  if (isLocked(context.id)) return { hidden: true };
  return {
    hidden: false,
    context: { ...context, relatedNotes: context.relatedNotes?.filter((note) => !isLocked(note.id)) },
  };
}
