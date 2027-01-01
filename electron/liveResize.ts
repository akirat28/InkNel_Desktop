import type { BrowserWindow, Point, Rectangle } from 'electron';

/**
 * ウィンドウの端をドラッグしている間のサイズ変更を、画面の更新間隔に合わせて間引く。
 *
 * マウスは画面の更新より多くのイベントを送る。そのすべてでサイズを変えると中身の
 * 描画が追いつかず、未処理のドラッグが溜まって、ウィンドウの端がカーソルから遅れる。
 * 間引いたサイズは次の更新かドラッグの終了時に反映し、最後の大きさを取りこぼさない。
 */
export function limitLiveResize(
  win: BrowserWindow,
  /** 画面の更新間隔 (ms) */
  frameInterval: () => number,
  cursor: () => Point,
): void {
  let interval = 0;
  let appliedAt = -Infinity;
  let pending: Rectangle | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pending = null;
  };

  const flush = () => {
    const next = pending;
    clear();
    if (!next || win.isDestroyed()) return;
    appliedAt = performance.now();
    // macOS は位置を正しく渡さず、角をつかんでも左右しか知らせない。大きさだけを使い、
    // カーソルから遠い側の端を固定する
    const current = win.getBounds();
    const [minWidth, minHeight] = win.getMinimumSize();
    const width = Math.max(next.width, minWidth);
    const height = Math.max(next.height, minHeight);
    const { x, y } = cursor();
    const fromLeft = x < current.x + current.width / 2;
    const fromTop = y < current.y + current.height / 2;
    win.setBounds({
      x: fromLeft ? current.x + current.width - width : current.x,
      y: fromTop ? current.y + current.height - height : current.y,
      width,
      height,
    });
  };

  win.on('will-resize', (event, size) => {
    const now = performance.now();
    // 更新間隔ちょうどでは描画とすれ違うことがあるため、少し長くする
    if (!interval) interval = frameInterval() * 1.1;
    const wait = appliedAt + interval - now;
    if (wait <= 0) {
      clear();
      appliedAt = now;
      return;
    }
    event.preventDefault();
    pending = size;
    timer ??= setTimeout(flush, wait);
  });
  win.on('resized', () => {
    flush();
    interval = 0; // 別のディスプレイへ移ることがあるため、次のドラッグで調べ直す
  });
  win.on('closed', clear);
}
