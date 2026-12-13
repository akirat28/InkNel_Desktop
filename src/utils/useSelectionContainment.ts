import { useEffect } from 'react';

/**
 * ドラッグでテキスト選択を始めた領域 (プレビュー本文など) の外へ
 * 選択範囲が広がらないようにする。
 *
 * ブラウザ標準では、本文からドラッグしてカーソルがウィンドウ上端などへ
 * 外れると、その間にあるサイドバーの見出しやノート名 / タグ入力欄まで
 * 選択されてしまう。特に <input> は祖先の user-select: none が効かないため、
 * CSS だけでは防げない。そこで:
 *   1. ドラッグ中は body にクラスを付け、CSS で選択元以外を選択不可にする
 *   2. selectionchange で選択の終点が選択元の外に出たら、選択元の
 *      先頭 / 末尾に詰め直す (input などの CSS が効かない要素の保険)
 */
const SELECTION_ROOT_SELECTOR = '.preview, .ai-chat__messages';
const DRAGGING_CLASS = 'is-selection-contained';
const ROOT_CLASS = 'is-selection-root';

export function useSelectionContainment(): void {
  useEffect(() => {
    let root: HTMLElement | null = null;

    // ドラッグ中の最新カーソル位置 (clientX / clientY)
    let pointer: { x: number; y: number } | null = null;

    /** カーソル位置から、選択元の中で選択の終点にすべき位置を求める */
    const targetFromPointer = (el: HTMLElement): [Node, number] | null => {
      if (!pointer) return null;
      const rect = el.getBoundingClientRect();
      const end: [Node, number] = [el, el.childNodes.length];
      // 選択元より上なら先頭、下なら末尾まで
      if (pointer.y < rect.top) return [el, 0];
      if (pointer.y > rect.bottom) return end;
      // 縦は範囲内で左右にはみ出した (サイドバー側など) 場合は、
      // x を選択元の内側に寄せた位置の文字で止める
      if (pointer.x < rect.left || pointer.x > rect.right) {
        const x = Math.min(Math.max(pointer.x, rect.left + 1), rect.right - 1);
        const caret = document.caretRangeFromPoint(x, pointer.y);
        if (caret && el.contains(caret.startContainer)) {
          return [caret.startContainer, caret.startOffset];
        }
      }
      return null;
    };

    const clamp = () => {
      if (!root) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !sel.focusNode) return;
      // user-select: none の領域上では、ブラウザがカーソルから離れた位置
      // (例: 下にはみ出したのに選択元の先頭) を終点にしてしまうことがあるため、
      // カーソルが選択元の外にあるときはカーソル位置を基準に終点を決め直す。
      let target = targetFromPointer(root);
      if (!target && !root.contains(sel.focusNode)) {
        // 終点が選択元より前 (上) にあれば先頭へ、後ろ (下) にあれば末尾へ。
        // 終点が祖先要素 (余白部分) の場合もあるので「位置」で比較する。
        const rootRange = document.createRange();
        rootRange.selectNodeContents(root);
        try {
          const before =
            rootRange.comparePoint(sel.focusNode, sel.focusOffset) < 0;
          target = [root, before ? 0 : root.childNodes.length];
        } catch {
          return;
        }
      }
      if (!target) return;
      if (sel.focusNode === target[0] && sel.focusOffset === target[1]) return;
      try {
        sel.extend(target[0], target[1]);
      } catch {
        /* anchor が選択元の外にある等で extend できない場合は何もしない */
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (root) pointer = { x: e.clientX, y: e.clientY };
    };

    const finish = () => {
      if (!root) return;
      clamp();
      // ドラッグ中に見えている選択範囲は、user-select: none によって選択元の中へ
      // 補正された「見かけ」の範囲で、内部の終点はカーソル位置 (選択元の外) の
      // まま残っている。そのままクラスを外すと外側まで選択が戻ってしまうので、
      // 見えている範囲で選択を確定し直してからクラスを外す。
      const sel = window.getSelection();
      const snapshot =
        sel && sel.rangeCount > 0 && sel.anchorNode && sel.focusNode
          ? ([sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset] as const)
          : null;
      root.classList.remove(ROOT_CLASS);
      document.body.classList.remove(DRAGGING_CLASS);
      root = null;
      pointer = null;
      if (sel && snapshot) {
        try {
          sel.setBaseAndExtent(...snapshot);
        } catch {
          /* ノードが DOM から外れている等 */
        }
      }
    };
    // mouseup の既定処理 (ブラウザによる選択範囲の確定) はリスナーの後に走るため、
    // その場でクラスを外すと確定時に選択元の外まで広がってしまう。1 tick 遅らせる。
    const end = () => {
      if (root) setTimeout(finish, 0);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Element | null;
      if (!target || !(target instanceof Element)) return;
      // 入力欄・エディタ内は各要素自身の選択処理に任せる
      if (target.closest('input, textarea, [contenteditable="true"]')) return;
      const found = target.closest<HTMLElement>(SELECTION_ROOT_SELECTOR);
      if (!found) return;
      finish();
      root = found;
      pointer = { x: e.clientX, y: e.clientY };
      root.classList.add(ROOT_CLASS);
      document.body.classList.add(DRAGGING_CLASS);
    };

    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('selectionchange', clamp);
    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('mouseup', end, true);
    window.addEventListener('blur', end);
    return () => {
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('selectionchange', clamp);
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('mouseup', end, true);
      window.removeEventListener('blur', end);
    };
  }, []);
}
