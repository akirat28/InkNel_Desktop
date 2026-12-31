import { app, ipcMain, net, shell } from 'electron';
import { compareVersion, readLatest, type AppUpdate } from '../src/utils/appUpdate';
import { parseSettings } from '../src/settings';
import { getAllSettings, setSetting } from './db/settings';

const VERSION_JSON_URL = 'https://inknel.craift-tek.com/version.json';
const SKIPPED_KEY = 'update.skippedVersion';
const HOUR = 60 * 60 * 1000;
/** 起動直後の読み込みと重ならないように待つ時間 */
const STARTUP_DELAY = 10 * 1000;

let latest: AppUpdate | null = null;
let nextCheckAt = 0;

/** 最新版を取得する。この OS 向けの新しい版がなければ null。通信や形式の誤りは例外になる */
export async function fetchUpdate(): Promise<AppUpdate | null> {
  const response = await net.fetch(VERSION_JSON_URL, {
    redirect: 'follow',
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const found = readLatest(await response.json(), process.platform);
  latest = found && compareVersion(found.version, app.getVersion()) > 0 ? found : null;
  return latest;
}

function autoCheckEnabled(): boolean {
  return parseSettings(getAllSettings()).autoUpdateCheck;
}

/** 画面に案内する版。自動確認がオフの時と、通知しないと選んだ版は出さない */
export function visibleUpdate(): AppUpdate | null {
  const skipped = getAllSettings()[SKIPPED_KEY];
  return autoCheckEnabled() && latest?.version !== skipped ? latest : null;
}

/** 起動の少し後と、その後は 1 日 1 回確認する。失敗したら 1 時間後にやり直す */
export function startUpdateCheck(notify: (update: AppUpdate | null) => void): void {
  const check = async (): Promise<void> => {
    if (Date.now() < nextCheckAt || !autoCheckEnabled()) return;
    nextCheckAt = Date.now() + HOUR;
    try {
      await fetchUpdate();
      nextCheckAt = Date.now() + 24 * HOUR;
      notify(visibleUpdate());
    } catch (err) {
      console.warn('[update] 確認に失敗:', err instanceof Error ? err.message : err);
    }
  };
  setTimeout(() => void check(), STARTUP_DELAY);
  // スリープ中は進まないため、長い 1 回のタイマーではなく短い間隔で時刻を見る
  setInterval(() => void check(), 10 * 60 * 1000);

  ipcMain.handle('update:get', () => visibleUpdate());
  ipcMain.handle('update:open', async (_e, target: unknown): Promise<void> => {
    if (latest) await shell.openExternal(target === 'notes' ? latest.notesUrl : latest.downloadUrl);
  });
  ipcMain.handle('update:skip', (): void => {
    if (latest) setSetting(SKIPPED_KEY, latest.version);
    notify(visibleUpdate());
  });
}
