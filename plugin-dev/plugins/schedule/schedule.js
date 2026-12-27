/**
 * Schedule プラグイン (タイムスケジュール、ビュー編集対応)
 *
 * ```schedule コードブロックを 1 日のタイムテーブル (0:00〜23:59) として描画する。
 * 各時間帯をクリックすると予定 (開始 / 終了 / 内容 / 場所) を入力するフォームが
 * 開き、保存すると本文の該当 ```schedule ブロックへ書き戻す (mindmap と同じ機構)。
 *
 * 本文ソース形式 (1 行 = 1 予定):
 *   ```schedule
 *   09:00-10:30 | ミーティング | オフィスA
 *   11:00-12:00 | 開発作業 |
 *   13:00-14:00 | ランチ | 渋谷
 *   ```
 *
 * - 場所は省略可 (末尾の `|` は残してよいし無くてもよい)
 * - 完了した予定は 7 番目の欄に `done` を保存する
 * - パースに失敗した行は無視
 * - 先頭の `<!-- height=600 orient=h hheight=302 -->` 行は表示設定
 *   (縦表示の高さ / 向き / 横表示の高さ)
 *
 * 表示の向き (右上のボタンで切替、ブロックごとに本文へ保存):
 *   - 縦 (既定): 縦軸が時間。下へ行くほど遅い時刻
 *   - 横 (orient=h): 横軸が時間。右へ行くほど遅い時刻、重なる予定は段を分けて表示
 *     予定を上下にドラッグすると段 (行) を指定でき、行末の 6 番目の欄に
 *     0 始まりの段番号として保存する (例: `09:00-10:00 | 会議 | | | | 2`)
 */

const HOUR_PX = 60; // 縦表示の既定で 1 時間 = 60px
const ZOOM_LEVELS = [0, 0.5, 0.75, 1, 1.5, 2, 3, 4];
const DEFAULT_ZOOM = ZOOM_LEVELS.indexOf(1);
const DRAG_THRESHOLD = 4;
const WHEEL_ZOOM_STEP = 40;
const VIEWPORT_H = 8 * HOUR_PX; // 8 時間表示
const HOUR_COL_W = 56; // 左の時間ラベル列の幅
const DEFAULT_SCROLL_HOUR = 9; // 起動時の表示位置 / 「9:00へ」ボタンの移動先 (9:00)
// 横表示 (横軸 = 時間) 用
const H_HEADER_H = 22; // 上端の時刻ラベル行の高さ
const H_LANE_H = 56; // 1 段 (レーン) の高さ
const H_MIN_LANES = 2; // 予定が少なくてもクリックで追加できるよう最低限確保する段数
const H_VISIBLE_HOURS = 12; // 横表示: 表示領域の幅に 12 時間ぶんが収まるよう 1 マス (1 時間) の幅を決める
const H_MIN_HOUR_W = 30; // 横表示: 1 時間の最小幅 (狭すぎて操作できなくなるのを防ぐ)
const H_MAX_ROWS = 20; // 横表示: 指定できる段の上限
const H_DEFAULT_LANES = 5; // 横表示の既定の高さ = 5 段ぶん
// 横表示の表示領域の高さ (時刻ラベル行 + 段)。スクロールバーの分は別途足す
const H_DEFAULT_H = H_HEADER_H + H_DEFAULT_LANES * H_LANE_H;
const H_MIN_H = H_HEADER_H + H_MIN_LANES * H_LANE_H;
const H_MAX_H = H_HEADER_H + 20 * H_LANE_H;

/* ============================================================
 * 1. パーサ / シリアライザ
 * ============================================================ */

function timeToMin(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
}
function minToTime(min) {
  const m = Math.max(0, Math.min(24 * 60 - 1, min));
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function parseLine(line) {
  // 1) 時間部分だけ厳密に抽出し、残り (内容 | 場所 | 色) は split で扱う
  const m = line
    .trim()
    .match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*\|\s*(.*)$/);
  if (!m) return null;
  const h1 = parseInt(m[1], 10);
  const h2 = parseInt(m[3], 10);
  if (h1 > 23 || h2 > 24) return null;
  const start = `${String(h1).padStart(2, '0')}:${m[2]}`;
  const end = `${String(h2).padStart(2, '0')}:${m[4]}`;
  if (timeToMin(end) <= timeToMin(start)) return null;
  const rest = m[5] ?? '';
  const parts = rest.split('|').map((s) => s.trim());
  const title = parts[0] ?? '';
  const location = parts[1] ?? '';
  const colorRaw = parts[2] ?? '';
  const color = /^#[0-9a-fA-F]{3,8}$/.test(colorRaw) ? colorRaw : '';
  // コメントはパイプ・改行を含み得るので URL エンコードで永続化する。
  // 旧形式 (コメント無し) はそのまま空文字。
  const commentRaw = parts[3] ?? '';
  let comment = '';
  if (commentRaw) {
    try {
      comment = decodeURIComponent(commentRaw);
    } catch {
      comment = commentRaw;
    }
  }
  // 横表示で指定した段 (0 始まり)。無ければ自動配置
  const rowRaw = parts[4] ?? '';
  const row = /^\d{1,2}$/.test(rowRaw) ? parseInt(rowRaw, 10) : null;
  return {
    start,
    end,
    title,
    location,
    color,
    comment,
    row: row != null && row < H_MAX_ROWS ? row : null,
    completed: parts[5] === 'done',
  };
}

/**
 * ブロック先頭の `<!-- key=val key=val ... -->` 行をメタデータとしてパース。
 * 現状サポートするキー: `height` (viewport の高さ px)。
 * メタデータ行がなければ defaults を返す。
 */
function parseMetadata(lines) {
  const meta = { height: null, orient: 'v', hheight: null };
  // 先頭の空行をスキップ
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  if (i >= lines.length) return { meta, consumed: i };
  const m = lines[i].match(/^\s*<!--\s*(.*?)\s*-->\s*$/);
  if (!m) return { meta, consumed: i };
  for (const pair of m[1].split(/\s+/)) {
    const [k, v] = pair.split('=');
    if (k === 'height') {
      const n = parseFloat(v);
      if (Number.isFinite(n) && n >= 2 * HOUR_PX && n <= 18 * HOUR_PX) {
        meta.height = n;
      }
    } else if (k === 'orient') {
      meta.orient = v === 'h' ? 'h' : 'v';
    } else if (k === 'hheight') {
      const n = parseFloat(v);
      if (Number.isFinite(n) && n >= H_MIN_H && n <= H_MAX_H) {
        meta.hheight = n;
      }
    }
  }
  return { meta, consumed: i + 1 };
}

function parseSource(src) {
  const lines = (src ?? '').split(/\r?\n/);
  const { meta, consumed } = parseMetadata(lines);
  const list = [];
  for (let i = consumed; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const ev = parseLine(line);
    if (ev) list.push(ev);
  }
  list.sort((a, b) => timeToMin(a.start) - timeToMin(b.start));
  return { events: list, meta };
}

function serialize(events, meta) {
  const lines = [];
  // メタデータ: デフォルトと異なる項目のみ書き出す
  // (高さ: VIEWPORT_H 以外、向き: 横表示のとき)
  const metaPairs = [];
  if (meta && Number.isFinite(meta.height) && meta.height !== VIEWPORT_H) {
    metaPairs.push(`height=${Math.round(meta.height)}`);
  }
  if (meta && meta.orient === 'h') metaPairs.push('orient=h');
  if (meta && Number.isFinite(meta.hheight) && meta.hheight !== H_DEFAULT_H) {
    metaPairs.push(`hheight=${Math.round(meta.hheight)}`);
  }
  if (metaPairs.length > 0) lines.push(`<!-- ${metaPairs.join(' ')} -->`);
  for (const e of events) {
    const title = e.title || '無題';
    const loc = e.location || '';
    const color = e.color || '';
    const comment = e.comment ? encodeURIComponent(e.comment) : '';
    if (e.completed) {
      const row = Number.isInteger(e.row) ? e.row : '';
      lines.push(
        `${e.start}-${e.end} | ${title} | ${loc} | ${color} | ${comment} | ${row} | done`,
      );
    } else if (Number.isInteger(e.row)) {
      // 段の指定は 6 番目の欄なので、途中の欄も空のまま並べる
      lines.push(
        `${e.start}-${e.end} | ${title} | ${loc} | ${color} | ${comment} | ${e.row}`,
      );
    } else if (comment) {
      lines.push(
        `${e.start}-${e.end} | ${title} | ${loc} | ${color} | ${comment}`,
      );
    } else if (color) {
      lines.push(`${e.start}-${e.end} | ${title} | ${loc} | ${color}`);
    } else if (loc) {
      lines.push(`${e.start}-${e.end} | ${title} | ${loc}`);
    } else {
      lines.push(`${e.start}-${e.end} | ${title} |`);
    }
  }
  return lines.join('\n') + '\n';
}

function replaceScheduleBlock(body, blockIndex, newInner) {
  const fenceRe = /^(?<opening> {0,3}(?<fence>(?<marker>[`~])\k<marker>{2,})[ \t]*schedule(?=[ \t\r\n])[^\r\n]*\r?\n)[\s\S]*?^(?<closing> {0,3}\k<fence>\k<marker>*[ \t]*)(?=\r?$)/gim;
  let m;
  let i = 0;
  while ((m = fenceRe.exec(body)) !== null) {
    if (i === blockIndex) {
      const before = body.slice(0, m.index);
      const after = body.slice(fenceRe.lastIndex);
      return before + m.groups.opening + newInner + m.groups.closing + after;
    }
    i += 1;
  }
  return body + `\n\n\`\`\`schedule\n${newInner}\`\`\`\n`;
}

/* ============================================================
 * 2. ブロックごとの UI 状態保持 (mindmap と同じ WeakMap パターン)
 * ============================================================ */

const blockStatesByRoot = new WeakMap();
function getBlockState(root, index) {
  let map = blockStatesByRoot.get(root);
  if (!map) {
    map = new Map();
    blockStatesByRoot.set(root, map);
  }
  let st = map.get(index);
  if (!st) {
    st = {
      // スクロール位置は、拡大率が変わっても保持できるよう時刻で持つ。
      scrollTopHour: DEFAULT_SCROLL_HOUR,
      scrollLeftHour: DEFAULT_SCROLL_HOUR,
      scrollLaneTop: 0,
      viewportH: VIEWPORT_H,
      viewportHH: H_DEFAULT_H,
      orient: 'v',
      zoom: DEFAULT_ZOOM,
    };
    map.set(index, st);
  }
  return st;
}

/* ============================================================
 * 2.5 レーン割り当て (重なる予定の横並び表示)
 *
 * 開始時刻でソートしたイベントを左から走査し、各イベントを「直前の
 * 予定と重ならない最も左のレーン」に割り当てる。さらに「クラスター」
 * (時間が連続的に被っている範囲) ごとに最大レーン数を計算し、その
 * クラスター内のイベントは均等幅で並ぶようにする。
 * ============================================================ */

function assignLanes(events) {
  const indexed = events.map((ev, idx) => ({
    ev,
    idx,
    startMin: timeToMin(ev.start),
    endMin: timeToMin(ev.end),
    lane: 0,
    totalLanes: 1,
  }));
  // 念のため startMin 順に処理 (events は既にソート済の想定だが防御)
  indexed.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  let i = 0;
  while (i < indexed.length) {
    const cluster = [indexed[i]];
    let clusterEnd = indexed[i].endMin;
    let j = i + 1;
    while (j < indexed.length && indexed[j].startMin < clusterEnd) {
      cluster.push(indexed[j]);
      if (indexed[j].endMin > clusterEnd) clusterEnd = indexed[j].endMin;
      j += 1;
    }
    // クラスター内でレーン割り当て (greedy)
    const laneEnds = []; // laneEnds[k] = そのレーンの最後の終了 min
    for (const p of cluster) {
      let assigned = -1;
      for (let k = 0; k < laneEnds.length; k++) {
        if (laneEnds[k] <= p.startMin) {
          laneEnds[k] = p.endMin;
          assigned = k;
          break;
        }
      }
      if (assigned === -1) {
        laneEnds.push(p.endMin);
        assigned = laneEnds.length - 1;
      }
      p.lane = assigned;
    }
    const total = laneEnds.length;
    for (const p of cluster) p.totalLanes = total;
    i = j;
  }
  // 元の events 配列の idx 順に戻して呼び出し側が扱いやすくする
  return indexed.sort((a, b) => a.idx - b.idx);
}

/**
 * 横表示用の段割り当て。段を指定した予定 (row) を先にその段へ置き、
 * 同じ段で時間が重なる場合は下の空いている段へずらす。
 * 指定の無い予定はその後、上から空いている段へ詰める。
 * 戻り値: { rows: 各予定 (events の添字順) の段, total: 使っている段数 }
 */
function assignRows(events) {
  const occupied = []; // occupied[r] = [[startMin, endMin], ...]
  const isFree = (r, s, e) =>
    !(occupied[r] || []).some(([s2, e2]) => s < e2 && s2 < e);
  const place = (r, s, e) => {
    (occupied[r] ||= []).push([s, e]);
    return r;
  };
  const rows = new Array(events.length).fill(0);
  const items = events.map((ev, idx) => ({
    idx,
    s: timeToMin(ev.start),
    e: timeToMin(ev.end),
    row: Number.isInteger(ev.row) ? ev.row : null,
  }));
  items.sort((a, b) => a.s - b.s || a.e - b.e);
  for (const it of items.filter((x) => x.row != null)) {
    let r = it.row;
    while (!isFree(r, it.s, it.e)) r += 1;
    rows[it.idx] = place(r, it.s, it.e);
  }
  for (const it of items.filter((x) => x.row == null)) {
    let r = 0;
    while (!isFree(r, it.s, it.e)) r += 1;
    rows[it.idx] = place(r, it.s, it.e);
  }
  return { rows, total: Math.max(0, ...rows.map((r) => r + 1)) };
}

/* ============================================================
 * 2.6 カスタム TimePicker (時 + 分 の 2 つの select)
 * ============================================================ */

function createTimePicker(initial) {
  const wrap = document.createElement('div');
  wrap.className = 'schedule-timepicker';
  const hSel = document.createElement('select');
  hSel.className = 'schedule-timepicker__h';
  hSel.setAttribute('aria-label', '時');
  for (let h = 0; h < 24; h++) {
    const opt = document.createElement('option');
    opt.value = String(h).padStart(2, '0');
    opt.textContent = String(h).padStart(2, '0');
    hSel.append(opt);
  }
  const sep = document.createElement('span');
  sep.className = 'schedule-timepicker__sep';
  sep.textContent = ':';
  const mSel = document.createElement('select');
  mSel.className = 'schedule-timepicker__m';
  mSel.setAttribute('aria-label', '分');
  // 5 分刻みのプリセット
  for (let m = 0; m < 60; m += 5) {
    const opt = document.createElement('option');
    opt.value = String(m).padStart(2, '0');
    opt.textContent = String(m).padStart(2, '0');
    mSel.append(opt);
  }

  function setValue(v) {
    const [h, m] = (v || '00:00').split(':');
    const hi = Math.max(0, Math.min(23, parseInt(h, 10) || 0));
    const mi = Math.max(0, Math.min(59, parseInt(m, 10) || 0));
    hSel.value = String(hi).padStart(2, '0');
    // 5 分刻みでないなら最寄り 5 分にスナップ。元の値は失われるがフォームで明示。
    const snapped = Math.round(mi / 5) * 5 % 60;
    const snappedStr = String(snapped).padStart(2, '0');
    // option に存在することを保証
    if (![...mSel.options].some((o) => o.value === snappedStr)) {
      const opt = document.createElement('option');
      opt.value = snappedStr;
      opt.textContent = snappedStr;
      mSel.append(opt);
    }
    mSel.value = snappedStr;
  }
  setValue(initial);

  wrap.append(hSel, sep, mSel);
  return {
    el: wrap,
    getValue: () => `${hSel.value}:${mSel.value}`,
    setValue,
    focus: () => hSel.focus(),
  };
}

/* ============================================================
 * 3. スタイル
 * ============================================================ */

// 入力モーダルの最小サイズと、ユーザーが変更したサイズの保存先
const FORM_MIN_W = 360;
const FORM_MIN_H = 320;
const FORM_SIZE_KEY = 'inknel.schedule.formSize';
function loadFormSize() {
  try {
    const v = JSON.parse(localStorage.getItem(FORM_SIZE_KEY) || 'null');
    if (v && Number.isFinite(v.w) && Number.isFinite(v.h)) return v;
  } catch {
    /* localStorage が使えない環境では既定サイズ */
  }
  return null;
}
function saveFormSize(size) {
  try {
    localStorage.setItem(FORM_SIZE_KEY, JSON.stringify(size));
  } catch {
    /* 保存できなくても今回のサイズ変更自体は有効 */
  }
}

const STYLE_TAG_ID = 'inknel-schedule-style';
function ensureStyle() {
  if (document.getElementById(STYLE_TAG_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_TAG_ID;
  style.textContent = `
.schedule-block { position: relative; border: 1px solid var(--border, #444); border-radius: 8px; padding: 8px; margin: 12px 0; background: var(--bg-elevated, #1e1e1e); }
.schedule-toolbar { display: flex; gap: 6px; align-items: center; margin-bottom: 6px; user-select: none; }
.schedule-toolbar button { height: 26px; padding: 0 10px; font-size: 12px; cursor: pointer; background: var(--bg, #2a2a2a); color: var(--fg, #eee); border: 1px solid var(--border, #555); border-radius: 4px; }
.schedule-toolbar button:hover { background: var(--accent-soft, rgba(86,156,214,0.18)); }
.schedule-toolbar .schedule-label { flex: 1; font-size: 12px; color: var(--fg-muted, #aaa); }
.schedule-toolbar .schedule-orient-btn { display: inline-flex; align-items: center; gap: 4px; }
.schedule-toolbar .schedule-orient-btn svg { width: 14px; height: 14px; display: block; }
.schedule-toolbar .schedule-zoom-btn { min-width: 28px; padding: 0 5px; font-size: 15px; }
.schedule-toolbar .schedule-zoom-btn:disabled { opacity: 0.45; cursor: default; }
.schedule-viewport { position: relative; height: ${VIEWPORT_H}px; overflow-y: auto; overflow-x: hidden; background: var(--bg, #1a1a1a); border: 1px solid var(--border, #444); border-radius: 4px; }
/* Mindmap/Calendar と同じ下端リサイズハンドル: viewport の高さを上下に伸縮 */
.schedule-resize-handle { height: 8px; margin-top: 4px; background: transparent; cursor: ns-resize; display: flex; align-items: center; justify-content: center; }
.schedule-resize-handle::before { content: ''; display: block; width: 40px; height: 4px; background: var(--border, #555); border-radius: 2px; transition: background 0.1s; }
.schedule-resize-handle:hover::before, .schedule-resize-handle.is-active::before { background: var(--accent, #569cd6); }
.schedule-canvas { position: relative; height: calc(var(--hour-h, ${HOUR_PX}px) * 24); width: 100%; }
.schedule-hour-row { position: absolute; left: 0; right: 0; height: var(--hour-h, ${HOUR_PX}px); border-bottom: 1px solid var(--border, #444); display: flex; }
.schedule-hour-label { width: ${HOUR_COL_W}px; flex-shrink: 0; padding: 2px 8px 0 8px; font-size: 11px; color: var(--fg-muted, #888); text-align: right; box-sizing: border-box; border-right: 1px solid var(--border, #444); }
.schedule-hour-grid { flex: 1; position: relative; }
.schedule-hour-grid:hover { background: var(--accent-soft-2, rgba(86,156,214,0.06)); }
.schedule-hour-grid::after { content: ''; position: absolute; left: 0; right: 0; top: 50%; border-bottom: 1px dashed var(--border, #333); opacity: 0.5; }
.schedule-events { position: absolute; left: ${HOUR_COL_W + 1}px; right: 0; top: 0; bottom: 0; pointer-events: none; }
.schedule-event { position: absolute; padding: 4px 8px; background: var(--schedule-event-color, var(--accent, #569cd6)); color: #fff; border-radius: 4px; font-size: 12px; line-height: 1.35; cursor: grab; overflow: hidden; pointer-events: auto; box-shadow: 0 1px 3px rgba(0,0,0,0.3); transition: filter 0.1s; box-sizing: border-box; border: 1px solid rgba(255,255,255,0.15); user-select: none; }
.schedule-event.is-completed { background: color-mix(in srgb, var(--schedule-event-color, var(--accent, #569cd6)) 28%, var(--bg, #1e1e1e)); color: var(--fg, #eee); }
.schedule-event.is-dragging { opacity: 0.75; z-index: 10; box-shadow: 0 4px 14px rgba(0,0,0,0.5); cursor: grabbing; }
/* 下端のリサイズハンドル。掴んで上下に動かすと終了時刻を変更できる */
.schedule-event__resize { position: absolute; left: 0; right: 0; bottom: 0; height: 7px; cursor: ns-resize; background: linear-gradient(to bottom, transparent 30%, rgba(0,0,0,0.18)); border-bottom-left-radius: 4px; border-bottom-right-radius: 4px; }
.schedule-event__resize:hover, .schedule-event__resize.is-active { background: rgba(0,0,0,0.35); }
.schedule-event:hover { filter: brightness(1.1); }
.schedule-event__time { font-size: 10px; opacity: 0.85; }
.schedule-event__title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.schedule-event__location { font-size: 10px; opacity: 0.85; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.schedule-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; z-index: 1000; }
/* 編集モーダル: 既定 480px 幅・高さは内容に合わせる。右下のつまみをドラッグして
   幅 / 高さを変更でき、変更したサイズは次回も使う (localStorage)。
   画面 (ウィンドウ) 全体に重ねて表示するので、スケジュール枠の大きさに縛られない。 */
.schedule-form { position: relative; display: flex; flex-direction: column; background: var(--bg-elevated, #2a2a2a); border: 1px solid var(--border, #555); border-radius: 8px; width: 480px; min-width: min(${FORM_MIN_W}px, 95vw); min-height: min(var(--schedule-form-min-height, ${FORM_MIN_H}px), 95vh); max-width: 95vw; max-height: 95vh; box-shadow: 0 8px 24px rgba(0,0,0,0.5); box-sizing: border-box; color: var(--fg, #eee); }
.schedule-form-content { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; padding: 20px clamp(12px, 4.5vw, 24px); border-radius: inherit; overflow: auto; }
.schedule-form-content > * { flex-shrink: 0; }
/* コメント欄はモーダルを縦に広げた分だけ伸びる */
.schedule-form-row--grow { flex: 1 0 auto; grid-template-rows: minmax(auto, 1fr); align-items: stretch; }
.schedule-form-row--grow textarea { height: 100%; resize: none; overflow: hidden; }
/* 右下のサイズ変更つまみ (マウス / タッチ両対応) */
.schedule-form-resize { position: absolute; right: 2px; bottom: 2px; width: 16px; height: 16px; cursor: nwse-resize; touch-action: none; opacity: 0.6; background: linear-gradient(135deg, transparent 0 45%, var(--fg-muted, #888) 45% 52%, transparent 52% 64%, var(--fg-muted, #888) 64% 71%, transparent 71% 83%, var(--fg-muted, #888) 83% 90%, transparent 90%); }
.schedule-form-resize:hover, .schedule-form-resize.is-active { opacity: 1; }
.schedule-form h4 { margin: 0; font-size: 14px; font-weight: 600; color: var(--fg, #eee); }
.schedule-form-row { display: grid; grid-template-columns: clamp(52px, 22%, 80px) minmax(0, 1fr); gap: 8px; margin-bottom: 8px; align-items: center; }
.schedule-form-row label { font-size: 12px; color: var(--fg-muted, #aaa); }
.schedule-form-row input, .schedule-form-row textarea { width: 100%; min-width: 0; padding: 6px 8px; background: var(--bg, #1e1e1e); color: var(--fg, #eee); border: 1px solid var(--border, #555); border-radius: 4px; font-family: inherit; font-size: 12px; outline: none; box-sizing: border-box; }
.schedule-form-row input { height: 28px; padding: 0 8px; }
.schedule-form-row textarea { min-height: 56px; line-height: 1.4; }
.schedule-form-row input:focus, .schedule-form-row textarea:focus { border-color: var(--accent, #569cd6); }
.schedule-form-row--align-start { align-items: start; }
.schedule-form-row--align-start label { padding-top: 4px; }
.schedule-form-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.schedule-form-completed { display: inline-flex; align-items: center; gap: 7px; flex: none; min-height: 28px; padding: 0 12px; border: 1px solid var(--border, #555); border-radius: 999px; background: var(--bg, #1e1e1e); color: var(--fg-muted, #aaa); font: inherit; font-size: 12px; cursor: pointer; }
.schedule-form-completed::before { content: ''; width: 10px; height: 10px; border-radius: 50%; background: #95a5a6; }
.schedule-form-completed:hover { border-color: var(--fg-muted, #aaa); }
.schedule-form-completed[aria-pressed="true"] { border-color: #e74c3c; color: var(--fg, #eee); font-weight: 600; }
.schedule-form-completed[aria-pressed="true"]::before { background: #e74c3c; }
.schedule-time-range { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
/* カラーパレット (8 色プリセット) */
.schedule-color-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.schedule-color-swatch { width: 22px; height: 22px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; padding: 0; flex-shrink: 0; }
.schedule-color-swatch:hover { transform: scale(1.1); }
.schedule-color-swatch.is-active { border-color: var(--fg, #fff); box-shadow: 0 0 0 2px rgba(0,0,0,0.5) inset; }
.schedule-color-swatch--default { background: var(--accent, #569cd6); }
/* カスタム TimePicker: 時 / 分 を 2 つの select として並べる */
.schedule-timepicker { display: inline-flex; flex: 1 1 74px; min-width: 74px; max-width: 108px; align-items: center; gap: 4px; background: var(--bg, #1e1e1e); border: 1px solid var(--border, #555); border-radius: 4px; padding: 2px 6px; }
.schedule-timepicker:focus-within { border-color: var(--accent, #569cd6); }
.schedule-timepicker select { flex: 1 1 0; min-width: 0; background: transparent; color: var(--fg, #eee); border: none; outline: none; font-family: inherit; font-size: 13px; padding: 4px 2px; cursor: pointer; appearance: none; -webkit-appearance: none; text-align: center; }
.schedule-timepicker select::-ms-expand { display: none; }
.schedule-timepicker__sep { color: var(--fg-muted, #888); font-weight: 600; }
.schedule-form-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 12px; }
.schedule-form-actions button { height: 30px; padding: 0 14px; border-radius: 4px; font-size: 12px; cursor: pointer; font-family: inherit; }
.schedule-form-actions .schedule-btn-danger { margin-inline-end: auto; }
.schedule-btn-primary { background: var(--accent, #569cd6); color: #fff; border: 1px solid var(--accent, #569cd6); }
.schedule-btn-primary:hover { filter: brightness(1.1); }
.schedule-btn-secondary { background: transparent; color: var(--fg, #eee); border: 1px solid var(--border, #555); }
.schedule-btn-secondary:hover { background: rgba(255,255,255,0.05); }
.schedule-btn-danger { background: transparent; color: #ff6b6b; border: 1px solid #ff6b6b; }
.schedule-btn-danger:hover { background: rgba(255,107,107,0.1); }
/* ----- 横表示 (横軸 = 時間) ----- */
.schedule-block.is-horizontal .schedule-viewport { overflow-x: auto; overflow-y: auto; }
/* 段が表示領域より多い場合は縦にもスクロール。キャンバスは最低でも表示領域いっぱい */
.schedule-block.is-horizontal .schedule-canvas { min-height: 100%; }
.schedule-block.is-horizontal .schedule-canvas { width: calc(var(--hour-w, ${HOUR_PX}px) * 24); }
.schedule-hour-col { position: absolute; top: 0; bottom: 0; width: var(--hour-w, ${HOUR_PX}px); border-right: 1px solid var(--border, #444); box-sizing: border-box; display: flex; flex-direction: column; }
.schedule-hour-col__label { height: ${H_HEADER_H}px; flex-shrink: 0; padding: 3px 0 0 4px; font-size: 11px; color: var(--fg-muted, #888); box-sizing: border-box; border-bottom: 1px solid var(--border, #444); user-select: none; position: sticky; top: 0; z-index: 3; background: var(--bg, #1a1a1a); }
.schedule-hour-col__grid { flex: 1; position: relative; }
.schedule-hour-grid, .schedule-hour-col__grid { cursor: pointer; touch-action: none; user-select: none; }
.schedule-viewport.is-panning :is(.schedule-hour-grid, .schedule-hour-col__grid, .schedule-event) { cursor: grabbing; }
.schedule-hour-col__grid:hover { background: var(--accent-soft-2, rgba(86,156,214,0.06)); }
.schedule-hour-col__grid::after { content: ''; position: absolute; top: 0; bottom: 0; left: 50%; border-left: 1px dashed var(--border, #333); opacity: 0.5; }
.schedule-block.is-horizontal .schedule-events { left: 0; top: ${H_HEADER_H}px; }
.schedule-block.is-horizontal .schedule-event__time, .schedule-block.is-horizontal .schedule-event__title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* 横表示では右端のハンドルで終了時刻を変更 */
.schedule-event__resize--h { left: auto; top: 0; right: 0; bottom: 0; width: 7px; height: auto; cursor: ew-resize; background: linear-gradient(to right, transparent 30%, rgba(0,0,0,0.18)); border-radius: 0 4px 4px 0; }
/* 前方 (開始時刻) 側のハンドル: 縦表示は上端、横表示は左端 */
.schedule-event__resize--start { top: 0; bottom: auto; background: linear-gradient(to top, transparent 30%, rgba(0,0,0,0.18)); border-radius: 4px 4px 0 0; }
.schedule-event__resize--h.schedule-event__resize--start { left: 0; right: auto; top: 0; bottom: 0; background: linear-gradient(to left, transparent 30%, rgba(0,0,0,0.18)); border-radius: 4px 0 0 4px; }
[data-theme='light'] .schedule-event { color: #fff; }
[data-theme='light'] .schedule-overlay { background: rgba(0,0,0,0.4); }
/* 予定にホバーした時のツールチップ (内容 / 時間 / 場所 / コメント) */
.schedule-tooltip { position: fixed; z-index: 1100; max-width: 320px; padding: 8px 10px; background: var(--bg-elevated, #2a2a2a); color: var(--fg, #eee); border: 1px solid var(--border, #555); border-radius: 6px; box-shadow: 0 4px 14px rgba(0,0,0,0.45); font-size: 12px; line-height: 1.45; pointer-events: none; }
.schedule-tooltip__title { font-weight: 600; }
.schedule-tooltip__meta { font-size: 11px; color: var(--fg-muted, #aaa); }
.schedule-tooltip__comment { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--border, #555); white-space: pre-wrap; word-break: break-word; }
`;
  document.head.appendChild(style);
}

/* ============================================================
 * 4. レンダリング
 * ============================================================ */

function installGridPanning(viewport) {
  let pan = null;
  let suppressClick = false;

  viewport.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    const grid = event.target.closest?.('.schedule-hour-grid, .schedule-hour-col__grid');
    if (!grid) return;
    grid.setPointerCapture(event.pointerId);
    viewport.classList.add('is-panning');
    pan = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: viewport.scrollLeft,
      top: viewport.scrollTop,
    };
  });

  viewport.addEventListener('pointermove', (event) => {
    if (pan?.id !== event.pointerId) return;
    const dx = event.clientX - pan.x;
    const dy = event.clientY - pan.y;
    if (!suppressClick && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!suppressClick) {
      suppressClick = true;
      hideTooltip();
    }
    viewport.scrollLeft = pan.left - dx;
    viewport.scrollTop = pan.top - dy;
  });

  const endPan = (event) => {
    if (pan?.id !== event.pointerId) return;
    pan = null;
    viewport.classList.remove('is-panning');
  };
  viewport.addEventListener('pointerup', endPan);
  viewport.addEventListener('pointercancel', endPan);
  viewport.addEventListener('lostpointercapture', endPan);
  viewport.addEventListener('click', (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true });
}

function renderScheduleBlock(blockEl, blockIndex, ctx, rootEl) {
  ensureStyle();

  const source = decodeURIComponent(
    blockEl.getAttribute('data-schedule-source') ?? '',
  );
  const parsed = parseSource(source);
  let events = parsed.events;
  const state = getBlockState(ctx?.stateScope ?? rootEl, blockIndex);
  // ソース内のメタデータコメントから viewport 高さを復元 (あれば優先)
  if (parsed.meta?.height != null) {
    state.viewportH = parsed.meta.height;
  }
  if (parsed.meta?.hheight != null) {
    state.viewportHH = parsed.meta.hheight;
  }
  // 表示の向きもソースのメタデータから復元 (無ければ縦)
  state.orient = parsed.meta?.orient === 'h' ? 'h' : 'v';
  const horizontal = state.orient === 'h';

  // 編集可否: ctx.setBody が無い時は read-only
  const canEdit = typeof ctx?.setBody === 'function';

  // 前回の描画で付けた幅監視を外す (再描画のたびに増えないように)
  if (blockEl.__scheduleResizeObserver) {
    blockEl.__scheduleResizeObserver.disconnect();
    blockEl.__scheduleResizeObserver = null;
  }
  blockEl.innerHTML = '';
  blockEl.classList.add('schedule-block');
  blockEl.classList.toggle('is-horizontal', horizontal);

  // ----- ツールバー -----
  const toolbar = document.createElement('div');
  toolbar.className = 'schedule-toolbar';
  const label = document.createElement('span');
  label.className = 'schedule-label';
  label.textContent = scheduleLabel(events.length);
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.textContent = '+ 予定追加';
  if (!canEdit) addBtn.style.display = 'none';
  const todayBtn = document.createElement('button');
  todayBtn.type = 'button';
  todayBtn.textContent = `${DEFAULT_SCROLL_HOUR}:00へ`;
  todayBtn.title = `${DEFAULT_SCROLL_HOUR} 時の位置までスクロール`;
  // 右上: 表示の向き (縦軸が時間 ↔ 横軸が時間) の切替ボタン。
  // ボタンには「押すと切り替わる先」を表示する。
  const orientBtn = document.createElement('button');
  orientBtn.type = 'button';
  orientBtn.className = 'schedule-orient-btn';
  orientBtn.innerHTML = horizontal
    ? '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v12M5 4.5 8 1.8l3 2.7M5 11.5l3 2.7 3-2.7"/></svg><span>縦表示</span>'
    : '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 8h12M4.5 5 1.8 8l2.7 3M11.5 5l2.7 3-2.7 3"/></svg><span>横表示</span>';
  orientBtn.title = horizontal
    ? '縦軸を時間にして表示 (縦表示に切替)'
    : '横軸を時間にして表示 (横表示に切替)';
  orientBtn.setAttribute('aria-label', orientBtn.title);
  const zoomOut = createZoomButton('−', '縮小（表示する時間帯を広げる）');
  const zoomIn = createZoomButton('＋', '拡大（表示する時間帯を狭める）');
  toolbar.append(label, todayBtn, addBtn, orientBtn, zoomOut, zoomIn);

  // ----- ビューポート & キャンバス -----
  const viewport = document.createElement('div');
  viewport.className = 'schedule-viewport';
  const canvas = document.createElement('div');
  canvas.className = 'schedule-canvas';
  viewport.append(canvas);
  // 時間軸に沿った 1 時間の長さ。列幅・行高・予定の位置に共通で使う。
  let hourSize = HOUR_PX;
  const scrollOffset = horizontal ? 'scrollLeft' : 'scrollTop';
  const scrollHour = horizontal ? 'scrollLeftHour' : 'scrollTopHour';

  function createZoomButton(text, title) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'schedule-zoom-btn';
    button.textContent = text;
    button.title = title;
    button.setAttribute('aria-label', title);
    return button;
  }

  function hourSizeAt(level) {
    const viewSize = horizontal ? viewport.clientWidth : viewport.clientHeight;
    const base = horizontal ? Math.max(H_MIN_HOUR_W, viewSize / H_VISIBLE_HOURS) : HOUR_PX;
    return Math.max(viewSize / 24, base * ZOOM_LEVELS[level]);
  }

  function nextZoomLevel(direction) {
    let next = state.zoom + direction;
    while (next >= 0 && next < ZOOM_LEVELS.length) {
      if (hourSizeAt(next) !== hourSize) return next;
      next += direction;
    }
    return null;
  }

  function updateHourSize(anchor = 0, anchorHour = state[scrollHour]) {
    if (!(horizontal ? viewport.clientWidth : viewport.clientHeight)) return;
    hourSize = hourSizeAt(state.zoom);
    viewport.style.setProperty(horizontal ? '--hour-w' : '--hour-h', hourSize + 'px');
    viewport[scrollOffset] = anchorHour * hourSize - anchor;
    state[scrollHour] = viewport[scrollOffset] / hourSize;
    zoomOut.disabled = nextZoomLevel(-1) === null;
    zoomIn.disabled = nextZoomLevel(1) === null;
  }

  function changeZoom(direction, anchor = 0) {
    const next = nextZoomLevel(direction);
    if (next === null) return;
    const anchorHour = (viewport[scrollOffset] + anchor) / hourSize;
    state.zoom = next;
    hideTooltip();
    updateHourSize(anchor, anchorHour);
  }

  zoomOut.addEventListener('click', () => changeZoom(-1));
  zoomIn.addEventListener('click', () => changeZoom(1));

  let wheelDelta = 0;
  let lastWheel = 0;
  viewport.addEventListener('wheel', (event) => {
    if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? WHEEL_ZOOM_STEP
      : event.deltaMode === 2 ? viewport.clientHeight : 1);
    if (event.timeStamp - lastWheel > 160 || Math.sign(wheelDelta) !== Math.sign(delta)) wheelDelta = 0;
    lastWheel = event.timeStamp;
    wheelDelta += delta;
    if (Math.abs(wheelDelta) < WHEEL_ZOOM_STEP) return;
    const rect = viewport.getBoundingClientRect();
    const anchor = horizontal
      ? event.clientX - rect.left - viewport.clientLeft
      : event.clientY - rect.top - viewport.clientTop;
    changeZoom(wheelDelta < 0 ? 1 : -1, anchor);
    wheelDelta = 0;
  }, { passive: false });

  installGridPanning(viewport);
  // 横スクロールバーの分 (横表示の高さ = その内側の表示領域の高さ)
  let hChrome = 0;
  // 保存された viewport 高さを反映 (縦: VIEWPORT_H / 横: 5 段ぶん が既定)
  function applyViewportHeight() {
    viewport.style.height = horizontal
      ? state.viewportHH + hChrome + 'px'
      : (state.viewportH || VIEWPORT_H) + 'px';
  }
  applyViewportHeight();

  // 下端のドラッグハンドル: viewport の高さを上下にリサイズする
  const resizeHandle = document.createElement('div');
  resizeHandle.className = 'schedule-resize-handle';
  resizeHandle.setAttribute('role', 'separator');
  resizeHandle.setAttribute('aria-orientation', 'horizontal');
  resizeHandle.title = 'ドラッグで表示領域の高さを変更';
  let resizeSession = null;
  resizeHandle.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizeSession = {
      startY: e.clientY,
      startH: horizontal ? state.viewportHH : state.viewportH || VIEWPORT_H,
    };
    resizeHandle.classList.add('is-active');
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';
    const onMove = (e2) => {
      if (!resizeSession) return;
      const next = resizeSession.startH + (e2.clientY - resizeSession.startY);
      if (horizontal) {
        // 横表示: 2 段〜20 段ぶんの範囲でクランプ
        state.viewportHH = Math.min(H_MAX_H, Math.max(H_MIN_H, next));
      } else {
        // 縦表示: 2 時間〜18 時間相当 (120-1080px) の範囲でクランプ
        state.viewportH = Math.min(18 * HOUR_PX, Math.max(2 * HOUR_PX, next));
      }
      applyViewportHeight();
    };
    const onUp = () => {
      const moved =
        resizeSession?.startH !==
        (horizontal ? state.viewportHH : state.viewportH);
      resizeSession = null;
      resizeHandle.classList.remove('is-active');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      // 高さを実際に変更した場合のみ本文へメタデータコメントを書き戻す
      if (moved) commit();
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  // クリック位置の開始分から追加フォームを開く (縦 / 横 共通)
  function openAddAt(startMin) {
    openForm({
      mode: 'add',
      start: minToTime(startMin),
      end: minToTime(startMin + 60),
      title: '',
      location: '',
      color: '',
      comment: '',
    });
  }

  // 24 時間ぶんの列を生成 (横表示: 上端に時刻ラベル + クリック領域)
  for (let h = 0; horizontal && h < 24; h++) {
    const col = document.createElement('div');
    col.className = 'schedule-hour-col';
    col.style.left = `calc(var(--hour-w, ${HOUR_PX}px) * ${h})`;
    const hourLabel = document.createElement('div');
    hourLabel.className = 'schedule-hour-col__label';
    hourLabel.textContent = `${String(h).padStart(2, '0')}:00`;
    const grid = document.createElement('div');
    grid.className = 'schedule-hour-col__grid';
    if (canEdit) {
      grid.addEventListener('click', (e) => {
        // クリック位置から開始分を推定 (左半分=00分、右半分=30分)
        const rect = grid.getBoundingClientRect();
        const inHourX = e.clientX - rect.left;
        openAddAt(h * 60 + (inHourX > hourSize / 2 ? 30 : 0));
      });
    }
    col.append(hourLabel, grid);
    canvas.append(col);
  }

  // 24 時間ぶんの行を生成 (縦表示: 時間ラベル + クリック領域)
  for (let h = 0; !horizontal && h < 24; h++) {
    const row = document.createElement('div');
    row.className = 'schedule-hour-row';
    row.style.top = `calc(var(--hour-h, ${HOUR_PX}px) * ${h})`;
    const hourLabel = document.createElement('div');
    hourLabel.className = 'schedule-hour-label';
    hourLabel.textContent = `${String(h).padStart(2, '0')}:00`;
    const grid = document.createElement('div');
    grid.className = 'schedule-hour-grid';
    if (canEdit) {
      grid.addEventListener('click', (e) => {
        // クリック位置から開始分を推定 (上半分=00分、下半分=30分)
        const rect = grid.getBoundingClientRect();
        const inHourY = e.clientY - rect.top;
        openAddAt(h * 60 + (inHourY > hourSize / 2 ? 30 : 0));
      });
    }
    row.append(hourLabel, grid);
    canvas.append(row);
  }

  // 予定ブロック (イベント)
  const eventsLayer = document.createElement('div');
  eventsLayer.className = 'schedule-events';
  canvas.append(eventsLayer);

  /** 予定の時刻を、現在の時間軸に沿った位置と長さへ換算する。 */
  function setEventSpan(el, startMin, endMin) {
    const scale = `var(${horizontal ? '--hour-w' : '--hour-h'}, ${HOUR_PX}px)`;
    el.style[horizontal ? 'left' : 'top'] = `calc(${scale} * ${startMin / 60})`;
    el.style[horizontal ? 'width' : 'height'] = `max(20px, calc(${scale} * ${(endMin - startMin) / 60}))`;
  }

  // 横表示で現在使っている段数 (renderEvents で更新)
  let rowCount = H_MIN_LANES;

  /** ドラッグで指定できる段数: 使用中の段 + 1 段、または表示中の段数の多い方 */
  function droppableRows() {
    const visible = Math.floor(
      (viewport.clientHeight - H_HEADER_H) / H_LANE_H,
    );
    return Math.min(H_MAX_ROWS, Math.max(rowCount + 1, visible));
  }

  function renderEvents() {
    eventsLayer.innerHTML = '';
    label.textContent = scheduleLabel(events.length);
    // 重なり検出 → レーン割り当て (横並び表示用)
    const placed = horizontal ? null : assignLanes(events);
    // 横表示: 段 (行) の割り当て。ドラッグで指定した段を優先する
    const hRows = horizontal ? assignRows(events) : null;
    if (horizontal) {
      // 使っている段数に合わせてキャンバスの高さを決める
      rowCount = Math.max(H_MIN_LANES, hRows.total);
      canvas.style.height = H_HEADER_H + rowCount * H_LANE_H + 'px';
    }
    // events と placed は idx で対応。元の events 順序を維持しつつ lane/totalLanes だけ取り出す
    events.forEach((ev, idx) => {
      const p = placed ? placed[idx] : null;
      const startMin = timeToMin(ev.start);
      const endMin = timeToMin(ev.end);
      const el = document.createElement('div');
      el.className = 'schedule-event';
      el.classList.toggle('is-completed', ev.completed);
      // 色指定があれば背景に適用 (無ければ CSS デフォルトの accent)
      if (ev.color) {
        el.style.setProperty('--schedule-event-color', ev.color);
      }
      const total = p?.totalLanes || 1;
      const lane = horizontal ? hRows.rows[idx] : p?.lane || 0;
      el.dataset.lane = String(lane);
      setEventSpan(el, startMin, endMin);
      if (horizontal) {
        // 横表示: 横位置 = 時刻 (1 時間 = --hour-w)、重なる予定は段 (レーン) を分ける
        el.style.top = lane * H_LANE_H + 3 + 'px';
        el.style.height = H_LANE_H - 6 + 'px';
      } else {
        // レーン配置: 単独なら全幅、重なりがあれば等幅で横並び
        // 親 events レイヤー内で計算 (左右に 4px のマージン)
        const widthPercent = 100 / total;
        const leftPercent = lane * widthPercent;
        el.style.left = `calc(${leftPercent}% + 4px)`;
        el.style.width = `calc(${widthPercent}% - 8px)`;
      }
      const timeStr = `${ev.start}–${ev.end}`;
      const titleStr = ev.title || '無題';
      const locStr = ev.location ? ` @ ${ev.location}` : '';
      // ホバーでツールチップ (内容 / 時間 / 場所 / コメント) を表示する。
      // 短い予定は文字が切れるうえ、コメントはタイムラインに出ないため。
      attachTooltip(el, ev);
      el.innerHTML =
        `<div class="schedule-event__time">${escapeHtml(timeStr)}</div>` +
        `<div class="schedule-event__title">${escapeHtml(titleStr)}</div>` +
        (locStr
          ? `<div class="schedule-event__location">${escapeHtml(locStr)}</div>`
          : '');
      if (canEdit) {
        // 後方 (縦: 下端 / 横: 右端) のリサイズハンドル = 終了時刻
        const handle = document.createElement('div');
        handle.className = horizontal
          ? 'schedule-event__resize schedule-event__resize--h'
          : 'schedule-event__resize';
        handle.title = 'ドラッグで終了時刻を変更';
        // 前方 (縦: 上端 / 横: 左端) のリサイズハンドル = 開始時刻
        const startHandle = document.createElement('div');
        startHandle.className = `${handle.className} schedule-event__resize--start`;
        startHandle.title = 'ドラッグで開始時刻を変更';
        el.append(startHandle, handle);

        // body 全体: ドラッグで移動 / 移動量小さければクリック扱いで編集フォーム
        el.addEventListener('mousedown', (e) => {
          if (e.button !== 0) return;
          // リサイズハンドル上は別経路で処理 (stopPropagation してあるのでここに来ない想定だが念のため)
          if (e.target === handle || e.target === startHandle) return;
          e.preventDefault();
          startEventDrag(e, idx, el, 'move');
        });
        handle.addEventListener('mousedown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          startEventDrag(e, idx, el, 'resize');
        });
        startHandle.addEventListener('mousedown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          startEventDrag(e, idx, el, 'resize-start');
        });
      } else {
        el.style.cursor = 'default';
      }
      eventsLayer.append(el);
    });
  }

  /* ----- ドラッグ移動 / 下端リサイズ -----
     5 分刻みでスナップ。閾値 4px 未満なら click 扱いで編集フォームを開く。
     ドラッグ中は当該要素の top / height を直接更新し、commit/再レンダリングは
     mouseup 後にのみ実行する (re-render 中にドラッグ要素が破棄される問題を回避)。 */
  function startEventDrag(e, idx, el, mode) {
    hideTooltip();
    const ev = events[idx];
    const session = {
      mode,
      idx,
      el,
      // 縦表示は Y 方向、横表示は X 方向の移動量を時間に換算する
      startPos: horizontal ? e.clientX : e.clientY,
      // 横表示の移動は上下方向で段 (行) も指定できる
      startY: e.clientY,
      origRow: parseInt(el.dataset.lane || '0', 10) || 0,
      newRow: parseInt(el.dataset.lane || '0', 10) || 0,
      origStart: timeToMin(ev.start),
      origEnd: timeToMin(ev.end),
      newStart: timeToMin(ev.start),
      newEnd: timeToMin(ev.end),
      moved: false,
    };
    document.body.style.userSelect = 'none';
    if (mode === 'move') {
      document.body.style.cursor = 'grabbing';
    } else {
      document.body.style.cursor = horizontal ? 'ew-resize' : 'ns-resize';
    }

    const onMove = (e2) => {
      const dy = (horizontal ? e2.clientX : e2.clientY) - session.startPos;
      const rowDy = horizontal && mode === 'move' ? e2.clientY - session.startY : 0;
      if (!session.moved && Math.abs(dy) < DRAG_THRESHOLD && Math.abs(rowDy) < DRAG_THRESHOLD) return;
      if (!session.moved) {
        session.moved = true;
        if (mode === 'move') el.classList.add('is-dragging');
      }
      // 拡大率に応じて時間軸上の移動量を分に直し、5 分刻みにスナップする。
      const pxPerMin = hourSize / 60;
      const dmin = Math.round(dy / pxPerMin / 5) * 5;
      let ns, ne;
      if (mode === 'move') {
        ns = session.origStart + dmin;
        ne = session.origEnd + dmin;
        const duration = session.origEnd - session.origStart;
        // 0:00〜24:00 をはみ出さないようクランプ
        if (ns < 0) {
          ns = 0;
          ne = duration;
        }
        if (ne > 24 * 60) {
          ne = 24 * 60;
          ns = ne - duration;
        }
      } else if (mode === 'resize-start') {
        ne = session.origEnd;
        // 最低 15 分 (開始は終了の 15 分前まで)、0:00 より前には出さない
        ns = Math.max(0, Math.min(session.origEnd - 15, session.origStart + dmin));
      } else {
        ns = session.origStart;
        // 最低 15 分 (終了は開始の 15 分後以降)
        ne = Math.max(session.origStart + 15, session.origEnd + dmin);
        if (ne > 24 * 60) ne = 24 * 60;
      }
      session.newStart = ns;
      session.newEnd = ne;
      setEventSpan(el, ns, ne);
      if (horizontal && mode === 'move') {
        // 上下の移動量を段に換算 (段の高さの半分を超えたら隣の段へ)
        session.newRow = Math.min(
          droppableRows() - 1,
          Math.max(0, session.origRow + Math.round(rowDy / H_LANE_H)),
        );
        el.style.top = session.newRow * H_LANE_H + 3 + 'px';
      }
      // ライブで時刻表示も更新
      const timeEl = el.querySelector('.schedule-event__time');
      if (timeEl) {
        timeEl.textContent = `${minToTime(ns)}–${minToTime(ne)}`;
      }
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      el.classList.remove('is-dragging');

      if (session.moved) {
        // 反映して再レンダリング (レーン再計算含む)
        events[session.idx] = {
          ...events[session.idx],
          start: minToTime(session.newStart),
          end: minToTime(session.newEnd),
          // 横表示で動かした予定は、置いた段に固定する
          ...(horizontal && mode === 'move' ? { row: session.newRow } : {}),
        };
        events.sort((a, b) => timeToMin(a.start) - timeToMin(b.start));
        commit();
        renderEvents();
      } else {
        // クリック扱い → 編集フォームを開く
        const ev2 = events[session.idx];
        openForm({
          mode: 'edit',
          index: session.idx,
          start: ev2.start,
          end: ev2.end,
          title: ev2.title,
          location: ev2.location,
          color: ev2.color || '',
          comment: ev2.comment || '',
          completed: ev2.completed,
        });
      }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  // ----- フォームダイアログ (追加 / 編集) -----
  function openForm(initial) {
    const overlay = document.createElement('div');
    overlay.className = 'schedule-overlay';
    const form = document.createElement('div');
    form.className = 'schedule-form';
    const content = document.createElement('div');
    content.className = 'schedule-form-content';

    const heading = document.createElement('h4');
    heading.textContent = initial.mode === 'edit' ? '予定を編集' : '予定を追加';

    // 開始 - 終了 (カスタム TimePicker)
    const timeRow = document.createElement('div');
    timeRow.className = 'schedule-form-row';
    const timeLabel = document.createElement('label');
    timeLabel.textContent = '時間';
    const timeWrap = document.createElement('div');
    timeWrap.className = 'schedule-time-range';
    const startPicker = createTimePicker(initial.start);
    const endPicker = createTimePicker(initial.end);
    const dash = document.createElement('span');
    dash.textContent = '〜';
    dash.style.color = 'var(--fg-muted, #aaa)';
    timeWrap.append(startPicker.el, dash, endPicker.el);
    timeRow.append(timeLabel, timeWrap);

    // 内容
    const titleRow = document.createElement('div');
    titleRow.className = 'schedule-form-row';
    const titleLabel = document.createElement('label');
    titleLabel.textContent = '内容';
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.placeholder = '例: ミーティング';
    titleInput.value = initial.title;
    titleRow.append(titleLabel, titleInput);

    // 場所
    const locRow = document.createElement('div');
    locRow.className = 'schedule-form-row';
    const locLabel = document.createElement('label');
    locLabel.textContent = '場所';
    const locInput = document.createElement('input');
    locInput.type = 'text';
    locInput.placeholder = '例: 渋谷オフィス';
    locInput.value = initial.location;
    locRow.append(locLabel, locInput);

    // 色 (8 色プリセット + カスタム + デフォルト)
    const colorRow = document.createElement('div');
    colorRow.className = 'schedule-form-row';
    const colorLabel = document.createElement('label');
    colorLabel.textContent = '色';
    const colorWrap = document.createElement('div');
    colorWrap.className = 'schedule-color-row';
    const PRESETS = [
      { value: '', cls: 'schedule-color-swatch--default', title: 'デフォルト' },
      { value: '#e74c3c', title: '赤' },
      { value: '#f39c12', title: 'オレンジ' },
      { value: '#f1c40f', title: '黄' },
      { value: '#2ecc71', title: '緑' },
      { value: '#1abc9c', title: 'ティール' },
      { value: '#9b59b6', title: '紫' },
      { value: '#95a5a6', title: 'グレー' },
    ];
    let chosenColor = initial.color || '';
    const swatchEls = [];
    function syncActive() {
      for (const s of swatchEls) {
        const v = s.dataset.value;
        s.classList.toggle('is-active', v === chosenColor);
      }
    }
    for (const p of PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `schedule-color-swatch ${p.cls ?? ''}`.trim();
      btn.dataset.value = p.value;
      btn.title = p.title;
      if (p.value) btn.style.background = p.value;
      btn.addEventListener('click', () => {
        chosenColor = p.value;
        syncActive();
      });
      colorWrap.append(btn);
      swatchEls.push(btn);
    }
    colorRow.append(colorLabel, colorWrap);
    syncActive();

    // 完了状態の切り替え (モーダルの右上)
    const completedBtn = document.createElement('button');
    completedBtn.type = 'button';
    completedBtn.className = 'schedule-form-completed';
    completedBtn.setAttribute('aria-label', '完了済み');
    let completed = initial.completed === true;
    const updateCompleted = () => {
      completedBtn.setAttribute('aria-pressed', String(completed));
      completedBtn.textContent = completed ? '完了済み' : '未完了';
    };
    completedBtn.addEventListener('click', () => {
      completed = !completed;
      updateCompleted();
    });
    updateCompleted();
    const head = document.createElement('div');
    head.className = 'schedule-form-head';
    head.append(heading, completedBtn);

    // コメント (タイムライン上には表示しない、フォームでのみ編集)
    const commentRow = document.createElement('div');
    commentRow.className =
      'schedule-form-row schedule-form-row--align-start schedule-form-row--grow';
    const commentLabel = document.createElement('label');
    commentLabel.textContent = 'コメント';
    const commentInput = document.createElement('textarea');
    commentInput.rows = 3;
    commentInput.placeholder = 'メモ / 議題 / 参加者など (タイムラインには表示されません)';
    commentInput.value = initial.comment || '';
    let commentWidth = 0;
    const fitFormToContent = () => {
      commentWidth = commentInput.clientWidth;
      // モーダルに合わせて伸びた高さを除き、折り返した本文に必要な高さだけを測る。
      commentInput.style.height = '0px';
      commentInput.style.minHeight = '0px';
      const borderHeight = commentInput.offsetHeight - commentInput.clientHeight;
      commentInput.style.minHeight =
        Math.max(56, commentInput.scrollHeight + borderHeight) + 'px';
      commentInput.style.height = '';

      // 一時的に縦方向の伸縮を外し、現在の幅で各行が収まる最小の高さを測る。
      content.style.flex = 'none';
      const requiredHeight = content.getBoundingClientRect().height + form.offsetHeight - form.clientHeight;
      content.style.flex = '';
      form.style.setProperty('--schedule-form-min-height', Math.max(FORM_MIN_H, Math.ceil(requiredHeight)) + 'px');
    };
    const fitAfterWidthChange = () => {
      if (commentInput.clientWidth !== commentWidth) fitFormToContent();
    };
    commentInput.addEventListener('input', fitFormToContent);
    const commentObserver = new ResizeObserver(fitAfterWidthChange);
    commentRow.append(commentLabel, commentInput);

    // アクション
    const actions = document.createElement('div');
    actions.className = 'schedule-form-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'schedule-btn-secondary';
    cancelBtn.textContent = 'キャンセル';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'schedule-btn-primary';
    saveBtn.textContent = '保存';
    let delBtn = null;
    if (initial.mode === 'edit') {
      delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'schedule-btn-danger';
      delBtn.textContent = '削除';
      actions.append(delBtn);
    }
    actions.append(cancelBtn, saveBtn);

    // 右下のサイズ変更つまみ
    const sizeGrip = document.createElement('div');
    sizeGrip.className = 'schedule-form-resize';
    sizeGrip.title = 'ドラッグでサイズを変更';

    content.append(head, timeRow, titleRow, locRow, colorRow, commentRow, actions);
    form.append(content, sizeGrip);
    overlay.append(form);
    // スケジュール枠ではなく画面全体に重ねる (枠が小さい横表示でも窮屈にならない)。
    // プレビューは contain: paint のため、枠内に置くと position: fixed が効かない。
    document.body.append(overlay);

    // 前回変更したサイズで開く
    const savedSize = loadFormSize();
    if (savedSize) {
      form.style.width = savedSize.w + 'px';
      form.style.height = savedSize.h + 'px';
    }
    fitFormToContent();
    commentObserver.observe(commentInput);

    sizeGrip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = form.getBoundingClientRect();
      const start = { x: e.clientX, y: e.clientY, w: rect.width, h: rect.height };
      sizeGrip.setPointerCapture(e.pointerId);
      sizeGrip.classList.add('is-active');
      const onMove = (e2) => {
        // モーダルは中央寄せなので、つまみの移動量の 2 倍だけ広げると指に追従する
        const w = Math.min(
          window.innerWidth * 0.95,
          Math.max(FORM_MIN_W, start.w + (e2.clientX - start.x) * 2),
        );
        const h = Math.min(
          window.innerHeight * 0.95,
          Math.max(FORM_MIN_H, start.h + (e2.clientY - start.y) * 2),
        );
        form.style.width = w + 'px';
        form.style.height = h + 'px';
        fitAfterWidthChange();
      };
      const onUp = () => {
        sizeGrip.removeEventListener('pointermove', onMove);
        sizeGrip.removeEventListener('pointerup', onUp);
        sizeGrip.removeEventListener('pointercancel', onUp);
        sizeGrip.classList.remove('is-active');
        const r = form.getBoundingClientRect();
        saveFormSize({ w: Math.round(r.width), h: Math.round(r.height) });
      };
      sizeGrip.addEventListener('pointermove', onMove);
      sizeGrip.addEventListener('pointerup', onUp);
      sizeGrip.addEventListener('pointercancel', onUp);
    });

    setTimeout(() => titleInput.focus({ preventScroll: true }), 0);

    // ノートを切り替えるなどでスケジュール枠が消えたら、画面に残らないよう閉じる
    const orphanTimer = setInterval(() => {
      if (!blockEl.isConnected) close();
    }, 500);
    const close = () => {
      clearInterval(orphanTimer);
      commentObserver.disconnect();
      overlay.remove();
    };
    cancelBtn.addEventListener('click', close);
    // モーダルは「保存」か「キャンセル」(または削除) ボタンでのみ閉じる。
    // 背景クリックや Esc で閉じる処理は意図せず閉じやすい (特に form を
    // D&D リサイズ中のマウスアップが overlay 上で発火する) ので無効化。
    if (delBtn) {
      delBtn.addEventListener('click', () => {
        events.splice(initial.index, 1);
        commit();
        renderEvents();
        close();
      });
    }
    const save = () => {
      const s = startPicker.getValue();
      const e2 = endPicker.getValue();
      if (timeToMin(e2) <= timeToMin(s)) {
        alert('終了時刻は開始時刻より後である必要があります');
        return;
      }
      const ev = {
        start: s,
        end: e2,
        title: titleInput.value.trim() || '無題',
        location: locInput.value.trim(),
        color: chosenColor,
        comment: commentInput.value,
        completed,
        // 編集では、ドラッグで指定した段をそのまま引き継ぐ
        row:
          initial.mode === 'edit'
            ? events[initial.index]?.row ?? null
            : null,
      };
      if (initial.mode === 'edit') {
        events[initial.index] = ev;
      } else {
        events.push(ev);
      }
      events.sort((a, b) => timeToMin(a.start) - timeToMin(b.start));
      commit();
      renderEvents();
      close();
    };
    saveBtn.addEventListener('click', save);
    // Enter で保存。
    //   - IME 変換確定の Enter (e.isComposing === true もしくは keyCode 229) は無視
    //   - textarea にフォーカスがある場合は改行を許容、ただし Cmd/Ctrl+Enter で強制保存
    // Esc では閉じない (誤閉防止)。閉じる手段はボタン「保存」/「キャンセル」(/「削除」)のみ。
    overlay.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.target === completedBtn) return;
      const isTextarea =
        e.target instanceof HTMLElement && e.target.tagName === 'TEXTAREA';
      if (isTextarea && !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      save();
    });
  }

  // ----- ボディ書き戻し -----
  function commit() {
    rememberScroll();
    const src = serialize(events, {
      height: state.viewportH,
      hheight: state.viewportHH,
      orient: state.orient,
    });
    // 再描画 (向きの切替など) がこの DOM 上で走っても最新内容を読めるよう、
    // 本文へ書き戻すかどうかに関わらず data 属性も更新しておく
    blockEl.setAttribute('data-schedule-source', encodeURIComponent(src));
    if (!ctx?.setBody || !ctx?.getBody) return;
    const body = ctx.getBody();
    const next = replaceScheduleBlock(body, blockIndex, src);
    ctx.setBody(next);
  }

  addBtn.addEventListener('click', () => {
    openForm({
      mode: 'add',
      start: '09:00',
      end: '10:00',
      title: '',
      location: '',
      color: '',
      comment: '',
    });
  });
  todayBtn.addEventListener('click', () => {
    viewport[scrollOffset] = DEFAULT_SCROLL_HOUR * hourSize;
  });
  orientBtn.addEventListener('click', () => {
    // 向きを切り替えて本文のメタデータに保存 (次回もこの向きで開く)。
    // 本文更新でプレビューが作り直されない場合に備え、その場でも描画し直す。
    state.orient = horizontal ? 'v' : 'h';
    commit();
    if (blockEl.isConnected) renderScheduleBlock(blockEl, blockIndex, ctx, rootEl);
  });

  // スクロールすると予定がカーソルの下から動くのでツールチップを消す
  viewport.addEventListener('scroll', hideTooltip, { passive: true });

  // ----- 組み立て -----
  blockEl.append(toolbar, viewport, resizeHandle);
  if (horizontal) {
    // 横スクロールバーの高さを測り、5 段がまるごと見えるよう足し込む
    // (height は content-box なので枠線は除き、横スクロールバーの高さだけを足す)
    const cs = getComputedStyle(viewport);
    const borders =
      (parseFloat(cs.borderTopWidth) || 0) +
      (parseFloat(cs.borderBottomWidth) || 0);
    hChrome = Math.max(
      0,
      viewport.offsetHeight - viewport.clientHeight - borders,
    );
    applyViewportHeight();
  }
  renderEvents();

  updateHourSize();
  if (horizontal) viewport.scrollTop = state.scrollLaneTop;
  function rememberScroll() {
    if (!viewport.isConnected) return;
    state[scrollHour] = viewport[scrollOffset] / hourSize;
    if (horizontal) state.scrollLaneTop = viewport.scrollTop;
  }
  viewport.addEventListener('scroll', rememberScroll);
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => {
      if (!viewport.isConnected) {
        ro.disconnect();
        return;
      }
      updateHourSize();
    });
    ro.observe(viewport);
    blockEl.__scheduleResizeObserver = ro;
  }
}

/* ----- 予定のホバー用ツールチップ (画面に 1 つだけ使い回す) ----- */
let tooltipEl = null;
let tooltipTimer = null;
const TOOLTIP_DELAY_MS = 300;

function hideTooltip() {
  clearTimeout(tooltipTimer);
  tooltipTimer = null;
  if (tooltipEl) tooltipEl.style.display = 'none';
}

function positionTooltip(x, y) {
  if (!tooltipEl) return;
  const margin = 12;
  const rect = tooltipEl.getBoundingClientRect();
  // カーソルの右下に出し、画面からはみ出す場合は左 / 上へ回す
  let left = x + margin;
  let top = y + margin;
  if (left + rect.width > window.innerWidth - 4) left = x - margin - rect.width;
  if (top + rect.height > window.innerHeight - 4) top = y - margin - rect.height;
  tooltipEl.style.left = Math.max(4, left) + 'px';
  tooltipEl.style.top = Math.max(4, top) + 'px';
}

function showTooltip(ev, x, y) {
  if (!tooltipEl || !tooltipEl.isConnected) {
    tooltipEl = document.createElement('div');
    tooltipEl.className = 'schedule-tooltip';
    tooltipEl.setAttribute('role', 'tooltip');
    document.body.append(tooltipEl);
  }
  tooltipEl.innerHTML =
    `<div class="schedule-tooltip__title">${escapeHtml(ev.title || '無題')}</div>` +
    `<div class="schedule-tooltip__meta">${escapeHtml(`${ev.start}–${ev.end}`)}` +
    (ev.location ? ` @ ${escapeHtml(ev.location)}` : '') +
    '</div>' +
    (ev.comment
      ? `<div class="schedule-tooltip__comment">${escapeHtml(ev.comment)}</div>`
      : '');
  tooltipEl.style.display = 'block';
  positionTooltip(x, y);
}

function attachTooltip(el, ev) {
  let last = { x: 0, y: 0 };
  el.addEventListener('mouseenter', (e) => {
    last = { x: e.clientX, y: e.clientY };
    clearTimeout(tooltipTimer);
    tooltipTimer = setTimeout(() => {
      // ドラッグ中や、待っている間に要素が消えた場合は出さない
      if (!el.isConnected || el.classList.contains('is-dragging')) return;
      showTooltip(ev, last.x, last.y);
    }, TOOLTIP_DELAY_MS);
  });
  el.addEventListener('mousemove', (e) => {
    last = { x: e.clientX, y: e.clientY };
    if (tooltipEl && tooltipEl.style.display === 'block') {
      positionTooltip(last.x, last.y);
    }
  });
  el.addEventListener('mouseleave', hideTooltip);
  el.addEventListener('mousedown', hideTooltip);
}

/** スケジュール枠の上部に出す説明 (縦 / 横 共通) */
function scheduleLabel(count) {
  return `タイムスケジュール${count}件、クリックで追加と編集、ドラッグで移動`;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

/* ============================================================
 * 5. プラグイン export
 * ============================================================ */

export const manifest = {
  id: 'schedule',
  label: 'Schedule',
  description:
    '```schedule コードブロックを 1 日のタイムスケジュールとして描画 / 編集。クリックで予定 (開始 / 終了 / 内容 / 場所) を追加、編集、削除できます。',
};

export const renderFence = ({ code, lang }) => {
  if (lang.toLowerCase() !== 'schedule') return null;
  return `<div class="schedule-block" data-schedule-source="${encodeURIComponent(code)}"></div>`;
};

export const renderInPreview = (root, ctx) => {
  const blocks = root.querySelectorAll(
    '.schedule-block:not([data-schedule-rendered])',
  );
  if (blocks.length === 0) return;
  let blockIndex = 0;
  for (const el of blocks) {
    try {
      renderScheduleBlock(el, blockIndex, ctx, root);
      el.setAttribute('data-schedule-rendered', 'true');
    } catch (err) {
      console.error('[schedule] render failed', err);
    }
    blockIndex += 1;
  }
};

export const resetInPreview = (root) => {
  hideTooltip();
  root
    .querySelectorAll('.schedule-block[data-schedule-rendered]')
    .forEach((el) => {
      el.removeAttribute('data-schedule-rendered');
      el.innerHTML = '';
    });
};

/**
 * エディタツールバー末尾に追加されるボタン定義。
 * クリックで空の schedule ブロックの雛形を挿入する。
 */
export const toolbarButtons = [
  {
    id: 'schedule-insert',
    label: 'タイムスケジュールを挿入',
    icon:
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="2" y="3" width="12" height="11" rx="1.5" />' +
      '<line x1="2" y1="6.5" x2="14" y2="6.5" />' +
      '<line x1="6" y1="2" x2="6" y2="4.5" />' +
      '<line x1="10" y1="2" x2="10" y2="4.5" />' +
      '<rect x="4" y="8" width="6" height="1.5" rx="0.3" fill="currentColor" stroke="none" opacity="0.6" />' +
      '<rect x="4" y="11" width="4" height="1.5" rx="0.3" fill="currentColor" stroke="none" opacity="0.6" />' +
      '</svg>',
    onClick({ insert }) {
      insert(
        '\n```schedule\n<!-- orient=h -->\n```\n',
      );
    },
  },
];
