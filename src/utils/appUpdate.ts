/** 新しいバージョンの案内。更新確認 (electron/updateCheck.ts) と画面で共有する */
export interface AppUpdate {
  version: string;
  downloadUrl: string;
  /** 変更内容 (GitHub のリリースページ) */
  notesUrl: string;
}

const RELEASES_URL = 'https://github.com/akirat28/InkNel_Desktop/releases/';
const VERSION_RE = /^\d+\.\d+\.\d+$/;

/** "x.y.z" の比較。a > b なら正、a < b なら負 */
export function compareVersion(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * version.json の内容から、この環境で使える最新版を取り出す。形式が不正なら例外を投げる。
 * この OS 向けの配布がなければ null (例: Linux。更新できない版は案内しない)。
 */
export function readLatest(data: unknown, platform: string): AppUpdate | null {
  const { version, downloads } = (data ?? {}) as {
    version?: unknown;
    downloads?: Record<string, unknown>;
  };
  if (typeof version !== 'string' || !VERSION_RE.test(version)) {
    throw new Error('version.json の形式が不正です');
  }
  const url =
    platform === 'darwin'
      ? downloads?.mac
      : platform === 'win32'
        ? (downloads?.win ?? downloads?.win_zip)
        : undefined;
  if (url === undefined) return null;
  // 外部のブラウザで開くため、公式の配布場所以外は受け付けない
  if (typeof url !== 'string' || !url.startsWith(RELEASES_URL)) {
    throw new Error('ダウンロード先が公式の配布場所ではありません');
  }
  return { version, downloadUrl: url, notesUrl: `${RELEASES_URL}tag/v${version}` };
}
