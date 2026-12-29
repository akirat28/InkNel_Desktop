/**
 * マークダウン本文から `images/<sha256>.<ext>` および
 * `attachments/<sha256>.<ext>` の参照ファイル名を抽出する。
 *
 * 厳密なハッシュ命名パターンにのみマッチするため、ユーザーが手書きした
 * `images/foo.png` のような相対パスは GC 対象外になる。
 */

const IMAGE_REF_RE = /images\/([a-f0-9]{64}\.[a-z0-9]{2,5})/gi;
const ATTACHMENT_REF_RE = /attachments\/([a-f0-9]{64}\.[a-z0-9]{2,5})/gi;

/**
 * サムネイル・画像・圧縮ファイルだけが並んだ行。
 * 例: `[![a.pdf](images/…)](attachments/…)[b.zip](attachments/…)`
 */
const ATTACHMENT_ITEM = [
  String.raw`\[!\[[^\]]*\]\(images/[^()\s]+\)\]\(attachments/[^()\s]+\)`,
  String.raw`!\[[^\]]*\]\(images/[^()\s]+\)`,
  String.raw`\[[^\]]+\]\(attachments/[^()\s]+\.(?:zip|lzh|lha|7z)\)`,
].join('|');
const ATTACHMENT_ROW_RE = new RegExp(`^\\s*(?:(?:${ATTACHMENT_ITEM})\\s*)+$`, 'i');

export function isAttachmentRow(line: string): boolean {
  return ATTACHMENT_ROW_RE.test(line);
}

/** 行に並んだ画像・ファイルそれぞれの範囲。それ以外を含む行では null。 */
export function attachmentRowItems(line: string): { from: number; to: number }[] | null {
  if (!isAttachmentRow(line)) return null;
  return [...line.matchAll(new RegExp(ATTACHMENT_ITEM, 'gi'))]
    .map((match) => ({ from: match.index, to: match.index + match[0].length }));
}

export function extractImageRefs(body: string): Set<string> {
  const set = new Set<string>();
  for (const m of body.matchAll(IMAGE_REF_RE)) {
    set.add(m[1]);
  }
  return set;
}

export function extractAttachmentRefs(body: string): Set<string> {
  const set = new Set<string>();
  for (const m of body.matchAll(ATTACHMENT_REF_RE)) {
    set.add(m[1]);
  }
  return set;
}
