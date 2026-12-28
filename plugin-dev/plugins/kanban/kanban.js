/**
 * Kanban プラグイン (看板ボード、ビュー編集対応)
 *
 * ```kanban コードブロックを看板ボードとして描画し、ボード上の操作を
 * 本文の該当ブロックへ書き戻す。
 *
 * 本文ソース形式:
 *   ```kanban
 *   [未着手]
 *   - 見積もりを作る | A 社向け\n税抜で | 2027-01-10 | red
 *   - 資料を集める
 *   [進行中]
 *   [完了]
 *   ```
 *
 * - `[列名]` が列、`- タイトル | メモ | 期限 | 色` がカード。後ろの空欄は省略できる
 * - 欄の中の `|` は `\|`、改行は `\n`、`\` は `\\` と書く
 * - 解釈できない行は表示しないが、消さずにその列へ残す
 * - 列を `#` 見出しで書かないのは、本文の最初の見出しをノート名として
 *   取り込む処理 (スマホ版の同期) に拾われないようにするため
 */

/* ============================================================
 * 1. ソース <-> モデル
 * ============================================================ */

const COLORS = [
  ['red', '赤', '#e05252'],
  ['orange', 'オレンジ', '#e08a3c'],
  ['yellow', '黄', '#d4b12f'],
  ['green', '緑', '#4caf6d'],
  ['blue', '青', '#4a90d9'],
  ['purple', '紫', '#9b6dd6'],
];
const DEFAULT_COLUMN = '未着手';

function splitFields(text) {
  const fields = [''];
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];
    if (char === '\\' && (next === '|' || next === '\\' || next === 'n')) {
      fields[fields.length - 1] += next === 'n' ? '\n' : next;
      i++;
    } else if (char === '|') {
      fields.push('');
    } else {
      fields[fields.length - 1] += char;
    }
  }
  return fields.map((field) => field.trim());
}

const escapeField = (text) =>
  text.trim().replace(/[\\|]/g, '\\$&').replace(/\r\n?|\n/g, '\\n');

const oneLine = (text) => text.replace(/\s+/g, ' ').trim();

/** @returns {{ head: string[], columns: Array<{ title: string, cards: object[], rest: string[] }> }} */
export function parseBoard(source) {
  const board = { head: [], columns: [] };
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const column = /^\s*\[(.*)\]\s*$/.exec(line);
    if (column) {
      board.columns.push({ title: column[1].trim(), cards: [], rest: [] });
      continue;
    }
    const card = /^\s*[-*+]\s+(.*)$/.exec(line);
    let current = board.columns[board.columns.length - 1];
    if (!card) {
      (current ? current.rest : board.head).push(line);
      continue;
    }
    if (!current) {
      current = { title: DEFAULT_COLUMN, cards: [], rest: [] };
      board.columns.push(current);
    }
    // 5 つ目以降の欄は画面に出さないが、書き戻しで消えないよう持っておく
    const [title, memo = '', due = '', color = '', ...extra] = splitFields(card[1]);
    current.cards.push({ title, memo, due, color, extra });
  }
  return board;
}

export function serializeBoard(board) {
  const lines = [...board.head];
  for (const column of board.columns) {
    lines.push(`[${oneLine(column.title)}]`);
    for (const card of column.cards) {
      const fields = [oneLine(card.title), card.memo, card.due, card.color, ...(card.extra ?? [])].map(escapeField);
      while (fields.length > 1 && !fields[fields.length - 1]) fields.pop();
      lines.push(`- ${fields.map((text) => (text ? ` ${text}` : '')).join(' |').trim()}`);
    }
    lines.push(...column.rest);
  }
  return lines.map((line) => line + '\n').join('');
}

const trimEnd = (text) => text.replace(/\r/g, '').replace(/\n+$/, '');

/**
 * 本文中の、内容が `source` と一致する kanban ブロックを `next` に置き換える。
 * `total` は同じ内容で表示されているブロックの数、`index` はその中での順番。
 * 本文側の数と合わない時は、別のブロックを書き換えないよう null を返す。
 */
export function replaceBoard(body, source, next, index = 0, total = 1) {
  const lines = body.split('\n');
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^([ \t]*)(`{3,}|~{3,})[ \t]*([^\s`]*)/.exec(lines[i]);
    if (!open) continue;
    const [, indent, fence, lang] = open;
    let end = i + 1;
    const isClose = (line) => {
      const close = /^[ \t]*(`{3,}|~{3,})\s*$/.exec(line);
      return close && close[1][0] === fence[0] && close[1].length >= fence.length;
    };
    while (end < lines.length && !isClose(lines[end])) end++;
    // 閉じていないブロックは後続の本文まで含んでしまうので対象にしない
    if (end < lines.length && lang.toLowerCase() === 'kanban') {
      const inner = lines
        .slice(i + 1, end)
        .map((line) => {
          let n = 0;
          while (n < indent.length && (line[n] === ' ' || line[n] === '\t')) n++;
          return line.slice(n);
        })
        .join('\n');
      if (trimEnd(inner) === trimEnd(source)) found.push({ from: i + 1, to: end, indent });
    }
    i = end;
  }
  if (found.length !== total || !found[index]) return null;
  const { from, to, indent } = found[index];
  const eol = lines[from - 1].endsWith('\r') ? '\r' : '';
  const inner = next.split('\n').slice(0, -1).map((line) => indent + line + eol);
  return [...lines.slice(0, from), ...inner, ...lines.slice(to)].join('\n');
}

/* ============================================================
 * 2. スタイル
 * ============================================================ */

const STYLE_TAG_ID = 'inknel-kanban-style';
function ensureStyle() {
  if (document.getElementById(STYLE_TAG_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_TAG_ID;
  style.textContent = `
.kanban-block { border: 1px solid var(--border, #444); border-radius: 8px; padding: 8px; margin: 12px 0; background: var(--bg-elevated, #252526); color: var(--fg, #ddd); font-size: 13px; line-height: 1.45; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.kanban-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.kanban-label { flex: 1; min-width: 0; font-size: 12px; color: var(--fg-muted, #aaa); }
.kanban-btn { min-height: 28px; padding: 0 10px; font: inherit; font-size: 12px; cursor: pointer; background: var(--bg, #1e1e1e); color: var(--fg, #ddd); border: 1px solid var(--border, #555); border-radius: 4px; }
.kanban-btn:hover { background: var(--accent-soft, rgba(86,156,214,0.18)); }
.kanban-notice { margin: 0 0 8px; font-size: 12px; color: var(--danger-fg, #ff8a8a); }
.kanban-notice:empty { display: none; }
.kanban-columns { display: flex; align-items: flex-start; gap: 8px; overflow-x: auto; padding-bottom: 4px; }
.kanban-column { flex: 1 0 200px; max-width: 340px; min-width: 0; box-sizing: border-box; padding: 6px; border-radius: 6px; border: 1px solid var(--border, #444); background: var(--bg-deep, var(--bg, #181818)); }
.kanban-column-head { display: flex; align-items: center; gap: 6px; padding: 2px 2px 6px 4px; }
.kanban-block.is-editable .kanban-column-head { cursor: grab; }
.kanban-column-title { flex: 0 1 auto; min-width: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kanban-count { flex: 1; font-size: 11px; color: var(--fg-muted, #aaa); }
.kanban-column-menu { width: 28px; height: 28px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--fg-muted, #aaa); font: inherit; cursor: pointer; }
.kanban-column-menu:hover { background: var(--hover-strong, rgba(127,127,127,0.18)); color: var(--fg, #ddd); }
.kanban-cards { display: flex; flex-direction: column; gap: 6px; min-height: 8px; }
.kanban-card { padding: 7px 9px; border: 1px solid var(--border, #444); border-left: 4px solid var(--kanban-color, var(--border, #444)); border-radius: 5px; background: var(--bg, #1e1e1e); overflow-wrap: anywhere; }
.kanban-block.is-editable .kanban-card { cursor: grab; }
.kanban-block.is-editable .kanban-card:hover { border-color: var(--accent, #569cd6); border-left-color: var(--kanban-color, var(--accent, #569cd6)); }
.kanban-card:focus-visible, .kanban-btn:focus-visible, .kanban-column-menu:focus-visible { outline: 2px solid var(--accent, #569cd6); outline-offset: 1px; }
.kanban-card-memo { margin-top: 3px; font-size: 12px; color: var(--fg-muted, #aaa); white-space: pre-wrap; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.kanban-card-due { margin-top: 4px; font-size: 11px; color: var(--fg-muted, #aaa); }
.kanban-card-due.is-overdue { color: var(--danger-fg, #ff8a8a); font-weight: 600; }
.kanban-add { width: 100%; margin-top: 6px; min-height: 30px; border: 0; border-radius: 4px; background: transparent; color: var(--fg-muted, #aaa); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.kanban-add:hover { background: var(--hover-strong, rgba(127,127,127,0.18)); color: var(--fg, #ddd); }
.kanban-dragging { opacity: 0.35; }
.kanban-ghost { position: fixed; z-index: 1000; margin: 0; box-sizing: border-box; pointer-events: none; opacity: 0.92; box-shadow: 0 6px 18px var(--shadow, rgba(0,0,0,0.5)); font-size: 13px; line-height: 1.45; color: var(--fg, #ddd); }
.kanban-drop { flex: none; border-radius: 2px; background: var(--accent, #569cd6); }
.kanban-cards > .kanban-drop { height: 3px; }
.kanban-columns > .kanban-drop { width: 3px; align-self: stretch; }
.kanban-dialog { width: min(440px, 94vw); max-height: 92vh; box-sizing: border-box; padding: 18px 20px; border: 1px solid var(--border, #555); border-radius: 8px; background: var(--bg-elevated, #252526); color: var(--fg, #ddd); font-size: 13px; overflow: auto; }
.kanban-dialog::backdrop { background: var(--modal-backdrop, rgba(0,0,0,0.5)); }
.kanban-dialog h4 { margin: 0 0 12px; font-size: 14px; }
.kanban-field { display: block; margin-bottom: 10px; }
.kanban-field > span { display: block; margin-bottom: 3px; font-size: 12px; color: var(--fg-muted, #aaa); }
.kanban-field input, .kanban-field textarea, .kanban-field select { width: 100%; box-sizing: border-box; padding: 6px 8px; border: 1px solid var(--border, #555); border-radius: 4px; background: var(--bg, #1e1e1e); color: var(--fg, #ddd); font: inherit; }
.kanban-field textarea { min-height: 84px; resize: vertical; }
.kanban-field :is(input, textarea, select):focus { outline: none; border-color: var(--accent, #569cd6); }
.kanban-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.kanban-colors { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 14px; padding: 0; border: 0; }
.kanban-colors legend { margin-bottom: 4px; padding: 0; font-size: 12px; color: var(--fg-muted, #aaa); }
.kanban-colors label { cursor: pointer; }
.kanban-colors input { position: absolute; opacity: 0; pointer-events: none; }
.kanban-colors span { display: block; width: 24px; height: 24px; box-sizing: border-box; border-radius: 50%; border: 1px solid var(--border, #555); background: var(--kanban-color, linear-gradient(135deg, transparent 46%, var(--fg-muted, #888) 46% 54%, transparent 54%)); }
.kanban-colors input:checked + span { outline: 2px solid var(--fg, #ddd); outline-offset: 2px; }
.kanban-colors input:focus-visible + span { outline: 2px solid var(--accent, #569cd6); outline-offset: 2px; }
.kanban-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.kanban-actions .kanban-delete { margin-right: auto; color: var(--danger-fg, #ff8a8a); }
.kanban-actions .kanban-save { border-color: var(--accent, #569cd6); font-weight: 600; }
@media print {
  .kanban-columns { flex-wrap: wrap; overflow: visible; }
  .kanban-card { break-inside: avoid; }
  .kanban-card-memo { display: block; overflow: visible; }
  .kanban-head .kanban-btn, .kanban-add, .kanban-column-menu { display: none; }
}
`;
  document.head.append(style);
}

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  if (tag === 'button') el.type = 'button';
  return el;
}

/* ============================================================
 * 3. ドラッグ (マウスは少し動かすと開始、タッチは長押しで開始)
 * ============================================================ */

const DRAG_THRESHOLD = 5;
const LONG_PRESS_MS = 300;
const EDGE = 40;
let cancelDrag = null;

/** touchmove を止められるのは「指を置く前から付いている」リスナーだけなので常設する */
let touchDragging = false;
function blockTouchScroll(el) {
  el.addEventListener('touchmove', (e) => {
    if (touchDragging) e.preventDefault();
  }, { passive: false });
}

/**
 * @param handle 掴む要素
 * @param item   動かす要素 (カード / 列)
 * @param locate (x, y) => { list, before, value } | null 落とす場所
 * @param drop   (value) => void
 */
function makeDraggable(handle, item, scroller, locate, drop) {
  handle.addEventListener('pointerdown', (down) => {
    if (down.button !== 0 || !down.isPrimary || cancelDrag) return;
    if (down.target.closest('button')) return;
    const touch = down.pointerType === 'touch';
    const listeners = new AbortController();
    const { signal } = listeners;
    const marker = h('div', 'kanban-drop');
    let ghost = null;
    let target = null;
    let x = down.clientX;
    let y = down.clientY;
    let frame = 0;

    const finish = () => {
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
      listeners.abort();
      ghost?.remove();
      marker.remove();
      item.classList.remove('kanban-dragging');
      touchDragging = false;
      cancelDrag = null;
    };
    const update = () => {
      ghost.style.transform = `translate(${x - down.clientX}px, ${y - down.clientY}px)`;
      target = locate(x, y);
      if (target) target.list.insertBefore(marker, target.before);
      else marker.remove();
    };
    // 端に近づけている間は横スクロールし続ける
    const autoScroll = () => {
      const box = scroller.getBoundingClientRect();
      const speed = x < box.left + EDGE ? -8 : x > box.right - EDGE ? 8 : 0;
      if (speed) {
        scroller.scrollLeft += speed;
        update();
      }
      frame = window.requestAnimationFrame(autoScroll);
    };
    const start = () => {
      const box = item.getBoundingClientRect();
      ghost = item.cloneNode(true);
      ghost.classList.add('kanban-ghost');
      Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px` });
      document.body.append(ghost);
      item.classList.add('kanban-dragging');
      touchDragging = touch;
      update();
      frame = window.requestAnimationFrame(autoScroll);
    };
    const timer = touch ? window.setTimeout(start, LONG_PRESS_MS) : 0;
    cancelDrag = finish;

    const options = { capture: true, signal };
    window.addEventListener('pointermove', (e) => {
      if (e.pointerId !== down.pointerId) return;
      if (!item.isConnected || (!touch && !(e.buttons & 1))) return finish();
      x = e.clientX;
      y = e.clientY;
      if (!ghost) {
        if (Math.hypot(x - down.clientX, y - down.clientY) < DRAG_THRESHOLD) return;
        // 長押しが成立する前に動いた指はスクロール操作
        if (touch) return finish();
        start();
      }
      update();
    }, options);
    window.addEventListener('pointerup', (e) => {
      if (e.pointerId !== down.pointerId) return;
      const dragged = ghost !== null;
      const value = target?.value;
      finish();
      if (!dragged) return;
      // 離した直後の click で編集画面を開かせない
      const stop = (click) => {
        click.stopPropagation();
        click.preventDefault();
      };
      window.addEventListener('click', stop, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', stop, true), 0);
      if (value !== undefined && item.isConnected) drop(value);
    }, options);
    window.addEventListener('pointercancel', finish, options);
    window.addEventListener('blur', finish, { signal });
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !ghost) return;
      e.preventDefault();
      e.stopPropagation();
      finish();
    }, options);
  });
}

/* ============================================================
 * 4. 編集ダイアログ
 * ============================================================ */

/**
 * @param theme  日付や選択欄など、ブラウザ標準の部品の明暗
 * @param fields 入力欄の要素
 * @param save   () => string | null  エラー文。null なら閉じる
 * @param remove () => string | null  省略時は削除ボタンを出さない
 */
function openDialog({ theme, title, fields, save, remove, confirmRemove }) {
  const dialog = h('dialog', 'kanban-dialog');
  dialog.style.colorScheme = theme;
  const form = h('form');
  form.noValidate = true;
  const heading = h('h4', '', title);
  dialog.setAttribute('aria-label', title);
  const error = h('p', 'kanban-notice');
  error.setAttribute('role', 'alert');
  const actions = h('div', 'kanban-actions');
  const run = (action) => {
    const message = action();
    error.textContent = message ?? '';
    if (!message) dialog.close();
  };
  if (remove) {
    const button = h('button', 'kanban-btn kanban-delete', '削除');
    let confirmed = !confirmRemove;
    button.addEventListener('click', () => {
      if (confirmed) return run(remove);
      confirmed = true;
      error.textContent = confirmRemove;
      button.textContent = '本当に削除';
    });
    actions.append(button);
  }
  const cancel = h('button', 'kanban-btn', 'キャンセル');
  cancel.addEventListener('click', () => dialog.close());
  const submit = h('button', 'kanban-btn kanban-save', '保存');
  submit.type = 'submit';
  actions.append(cancel, submit);
  form.append(heading, ...fields, error, actions);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    run(save);
  });
  // 本文エディタやアプリのショートカットに入力を渡さない
  dialog.addEventListener('keydown', (e) => {
    e.stopPropagation();
    // 変換確定の Enter では保存しない
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      run(save);
    }
  });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  const first = form.querySelector('input, textarea');
  first?.focus({ preventScroll: true });
}

function field(label, input) {
  const wrap = h('label', 'kanban-field');
  wrap.append(h('span', '', label), input);
  return wrap;
}

function textInput(value) {
  const input = h('input');
  input.type = 'text';
  input.value = value;
  return input;
}

function selectInput(labels, selected) {
  const select = h('select');
  labels.forEach((label, i) => select.append(new Option(label, String(i), false, i === selected)));
  return select;
}

function colorInput(value) {
  const set = h('fieldset', 'kanban-colors');
  set.append(h('legend', '', '色'));
  let current = value;
  for (const [id, name, css] of [['', 'なし', ''], ...COLORS]) {
    const label = h('label');
    label.title = name;
    const radio = h('input');
    radio.type = 'radio';
    radio.name = 'kanban-color';
    radio.checked = id === value;
    radio.setAttribute('aria-label', name);
    radio.addEventListener('change', () => {
      current = id;
    });
    const swatch = h('span');
    if (css) swatch.style.setProperty('--kanban-color', css);
    label.append(radio, swatch);
    set.append(label);
  }
  // 手書きされた一覧に無い色は、選び直さない限りそのまま残す
  return { element: set, get: () => current };
}

/* ============================================================
 * 5. ボードの描画
 * ============================================================ */

const SAVE_ERROR = '本文が更新されたため保存できませんでした。閉じてからやり直してください。';
const isDate = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text);

function today() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const readSource = (el) => decodeURIComponent(el.getAttribute('data-kanban-source') ?? '');

// 書き戻しで DOM が作り直されても横スクロール位置を保つ
const scrollByScope = new WeakMap();

function renderBoard(blockEl, blockIndex, ctx, root) {
  const board = parseBoard(readSource(blockEl));
  const editable = typeof ctx?.setBody === 'function' && typeof ctx?.getBody === 'function';
  const theme = ctx?.theme === 'light' ? 'light' : 'dark';
  const scope = ctx?.stateScope ?? root;
  if (!scrollByScope.has(scope)) scrollByScope.set(scope, new Map());
  const scrolls = scrollByScope.get(scope);

  /** `change` を適用して本文へ書き戻す。書けなかったら false (ボードは元のまま) */
  const commit = (change) => {
    const source = readSource(blockEl);
    const next = parseBoard(source);
    change(next);
    const inner = serializeBoard(next);
    if (inner === serializeBoard(parseBoard(source))) return true;
    const same = [...root.querySelectorAll('.kanban-block')].filter((el) => readSource(el) === source);
    const body = blockEl.isConnected
      ? replaceBoard(ctx.getBody(), source, inner, same.indexOf(blockEl), same.length)
      : null;
    if (body === null) return false;
    ctx.setBody(body);
    // ホストの再描画を待つ間に古い内容を操作させない
    if (blockEl.isConnected) {
      blockEl.setAttribute('data-kanban-source', encodeURIComponent(inner));
      renderBoard(blockEl, blockIndex, ctx, root);
    }
    return true;
  };
  const notice = h('p', 'kanban-notice');
  notice.setAttribute('role', 'status');
  const commitDrop = (change) => {
    if (!commit(change)) notice.textContent = SAVE_ERROR;
  };

  const editCard = (columnIndex, cardIndex) => {
    const adding = cardIndex === null;
    const card = adding
      ? { title: '', memo: '', due: '', color: '', extra: [] }
      : board.columns[columnIndex].cards[cardIndex];
    const title = textInput(card.title);
    const memo = h('textarea');
    memo.value = card.memo;
    const due = h('input');
    // 日付として読めない手書きの期限は、消さずに文字のまま編集させる
    due.type = !card.due || isDate(card.due) ? 'date' : 'text';
    due.value = card.due;
    const column = selectInput(board.columns.map((c) => c.title || '(名前なし)'), columnIndex);
    const color = colorInput(card.color);
    const pair = h('div', 'kanban-pair');
    pair.append(field('期限', due), field('列', column));
    openDialog({
      theme,
      title: adding ? 'カードを追加' : 'カードを編集',
      fields: [field('タイトル', title), field('メモ', memo), pair, color.element],
      save: () => {
        if (!title.value.trim()) {
          title.focus();
          return 'タイトルを入力してください。';
        }
        const edited = { ...card, title: title.value, memo: memo.value, due: due.value, color: color.get() };
        const to = Number(column.value);
        return commit((next) => {
          if (!adding && to === columnIndex) {
            next.columns[to].cards[cardIndex] = edited;
            return;
          }
          if (!adding) next.columns[columnIndex].cards.splice(cardIndex, 1);
          next.columns[to].cards.push(edited);
        }) ? null : SAVE_ERROR;
      },
      remove: adding ? undefined : () =>
        commit((next) => next.columns[columnIndex].cards.splice(cardIndex, 1)) ? null : SAVE_ERROR,
    });
  };

  const editColumn = (index) => {
    const adding = index === null;
    const column = adding ? { title: '', cards: [], rest: [] } : board.columns[index];
    const title = textInput(column.title);
    const count = board.columns.length + (adding ? 1 : 0);
    const position = selectInput(
      Array.from({ length: count }, (_, i) => `左から ${i + 1} 番目`),
      adding ? count - 1 : index,
    );
    openDialog({
      theme,
      title: adding ? '列を追加' : '列を編集',
      fields: [field('列名', title), field('位置', position)],
      save: () => {
        if (!title.value.trim()) {
          title.focus();
          return '列名を入力してください。';
        }
        return commit((next) => {
          const moved = adding ? column : next.columns.splice(index, 1)[0];
          moved.title = title.value;
          next.columns.splice(Number(position.value), 0, moved);
        }) ? null : SAVE_ERROR;
      },
      remove: adding ? undefined : () =>
        commit((next) => next.columns.splice(index, 1)) ? null : SAVE_ERROR,
      confirmRemove: column.cards.length + column.rest.length > 0
        ? `この列のカード ${column.cards.length} 件も削除されます。`
        : undefined,
    });
  };

  // ----- DOM -----
  const total = board.columns.reduce((sum, column) => sum + column.cards.length, 0);
  const head = h('div', 'kanban-head');
  head.append(h('span', 'kanban-label', `カンバン ${total}件${editable ? '、クリックで編集、ドラッグで移動' : ''}`));
  if (editable) {
    const add = h('button', 'kanban-btn', '+ 列を追加');
    add.addEventListener('click', () => editColumn(null));
    head.append(add);
  }
  const columns = h('div', 'kanban-columns');

  /** カードの落とす場所: x から列、y から列内の順番を決める */
  const locateCard = (from, cardEl) => (x, y) => {
    const box = columns.getBoundingClientRect();
    if (y < box.top - EDGE || y > box.bottom + EDGE) return null;
    const all = [...columns.querySelectorAll('.kanban-column')];
    const distance = (el) => {
      const r = el.getBoundingClientRect();
      return Math.max(r.left - x, x - r.right, 0);
    };
    const to = all.reduce((best, el, i) => (distance(el) < distance(all[best]) ? i : best), 0);
    const list = all[to].querySelector('.kanban-cards');
    const others = [...list.querySelectorAll('.kanban-card')].filter((el) => el !== cardEl);
    let at = others.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    if (at < 0) at = others.length;
    return { list, before: others[at] ?? null, value: { from, to, at } };
  };
  const locateColumn = (columnEl) => (x, y) => {
    const box = columns.getBoundingClientRect();
    if (y < box.top - EDGE || y > box.bottom + EDGE) return null;
    const others = [...columns.querySelectorAll('.kanban-column')].filter((el) => el !== columnEl);
    let at = others.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return x < r.left + r.width / 2;
    });
    if (at < 0) at = others.length;
    return { list: columns, before: others[at] ?? null, value: at };
  };

  board.columns.forEach((column, columnIndex) => {
    const columnEl = h('div', 'kanban-column');
    const columnHead = h('div', 'kanban-column-head');
    const name = h('span', 'kanban-column-title', column.title || '(名前なし)');
    name.title = column.title;
    columnHead.append(name, h('span', 'kanban-count', String(column.cards.length)));
    const list = h('div', 'kanban-cards');
    columnEl.append(columnHead, list);

    column.cards.forEach((card, cardIndex) => {
      const el = h('div', 'kanban-card');
      const css = COLORS.find(([id]) => id === card.color)?.[2];
      if (css) el.style.setProperty('--kanban-color', css);
      el.append(h('div', 'kanban-card-title', card.title || '(無題)'));
      if (card.memo) el.append(h('div', 'kanban-card-memo', card.memo));
      if (card.due) {
        const due = h('div', 'kanban-card-due', `期限 ${card.due}`);
        // いちばん右の列は「終わったもの」とみなし、期限切れを強調しない
        const last = columnIndex === board.columns.length - 1;
        if (!last && isDate(card.due) && card.due < today()) {
          due.classList.add('is-overdue');
          due.textContent += ' (期限切れ)';
        }
        el.append(due);
      }
      if (editable) {
        el.tabIndex = 0;
        el.setAttribute('role', 'button');
        el.addEventListener('click', () => editCard(columnIndex, cardIndex));
        el.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          e.stopPropagation();
          editCard(columnIndex, cardIndex);
        });
        makeDraggable(el, el, columns, locateCard(cardIndex, el), ({ from, to, at }) =>
          commitDrop((next) => {
            const [moved] = next.columns[columnIndex].cards.splice(from, 1);
            next.columns[to].cards.splice(at, 0, moved);
          }));
      }
      list.append(el);
    });

    if (editable) {
      const menu = h('button', 'kanban-column-menu', '⋯');
      menu.title = '列を編集';
      menu.setAttribute('aria-label', `列「${column.title}」を編集`);
      menu.addEventListener('click', () => editColumn(columnIndex));
      columnHead.append(menu);
      makeDraggable(columnHead, columnEl, columns, locateColumn(columnEl), (at) =>
        commitDrop((next) => {
          const [moved] = next.columns.splice(columnIndex, 1);
          next.columns.splice(at, 0, moved);
        }));
      const add = h('button', 'kanban-add', '+ カードを追加');
      add.addEventListener('click', () => editCard(columnIndex, null));
      columnEl.append(add);
    }
    columns.append(columnEl);
  });

  blockEl.style.colorScheme = theme;
  blockEl.classList.toggle('is-editable', editable);
  blockEl.replaceChildren(head, notice, columns);
  columns.scrollLeft = scrolls.get(blockIndex) ?? 0;
  columns.addEventListener('scroll', () => scrolls.set(blockIndex, columns.scrollLeft));
}

/** ブロック要素自体への一度きりの設定 (再描画しても要素は同じ) */
const prepared = new WeakSet();
function prepareBlock(blockEl) {
  if (prepared.has(blockEl)) return;
  prepared.add(blockEl);
  blockTouchScroll(blockEl);
  // ダブルクリックで原文編集に、ホバーで原文表示に切り替わるのを防ぐ
  blockEl.addEventListener('dblclick', (e) => e.stopPropagation());
  blockEl.addEventListener('pointermove', (e) => e.stopPropagation());
  blockEl.addEventListener('pointerenter', () => {
    // 直前にホバーしていた行の原文表示は、エディタから出た扱いにして消す
    blockEl.closest('.cm-content')?.dispatchEvent(new PointerEvent('pointerleave'));
  });
}

/* ============================================================
 * 6. プラグイン export
 * ============================================================ */

export const manifest = {
  id: 'kanban',
  label: 'Kanban',
  description:
    '```kanban コードブロックをカンバンボードとして描画 / 編集。カードの追加、編集、削除、ドラッグでの列間移動ができます。',
};

export const renderFence = ({ code, lang }) => {
  if (lang.toLowerCase() !== 'kanban') return null;
  return `<div class="kanban-block" data-kanban-source="${encodeURIComponent(code)}"></div>`;
};

export const renderInPreview = (root, ctx) => {
  const blocks = root.querySelectorAll('.kanban-block');
  if (blocks.length === 0) return;
  ensureStyle();
  blocks.forEach((el, index) => {
    try {
      prepareBlock(el);
      renderBoard(el, index, ctx, root);
    } catch (err) {
      console.error('[kanban] render failed', err);
    }
  });
};

export const resetInPreview = (root) => {
  const blocks = root.querySelectorAll('.kanban-block');
  // 通常表示ではブロックごとに呼ばれるので、無関係な描画でドラッグを止めない
  if (blocks.length > 0) cancelDrag?.();
  blocks.forEach((el) => el.replaceChildren());
};

export const toolbarButtons = [
  {
    id: 'kanban-insert',
    label: 'カンバンを挿入',
    // 略号 KBN はアイコンに含める。本体側の対応表に無くても、公開済みの版で表示されるように。
    icon:
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="2" y="2.5" width="12" height="11" rx="1.5" />' +
      '<path d="M6 2.5v11M10 2.5v11" />' +
      '<path d="M3.6 5.2h.8M3.6 7.4h.8M7.6 5.2h.8M11.6 5.2h.8" />' +
      '</svg><span class="md-toolbar__btn-tag">KBN</span>',
    onClick({ insert }) {
      insert('\n```kanban\n[未着手]\n[進行中]\n[完了]\n```\n');
    },
  },
];
