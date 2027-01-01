import { memo, type MouseEvent } from 'react';
import MarkdownIt from 'markdown-it';

// AI 応答の Markdown を HTML に変換するための markdown-it インスタンス。
// - html: false で生 HTML を弾き、AI 出力に紛れ込んだスクリプト等の XSS を防止
// - linkify: URL を自動リンク化
// - breaks: 改行を <br> に（チャット風の見た目）
const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

// コードブロックは、言語名とコピーボタンの付いた枠で囲む
const renderCode: NonNullable<typeof md.renderer.rules.fence> = (tokens, idx, _options, env) => {
  const { escapeHtml } = md.utils;
  const language = tokens[idx].info.trim().split(/\s+/)[0];
  return (
    '<div class="ai-chat__code"><div class="ai-chat__code-head">' +
    `<span>${escapeHtml(language)}</span>` +
    `<button type="button" class="ai-chat__code-copy">${escapeHtml(env.copyLabel)}</button>` +
    `</div><pre><code>${escapeHtml(tokens[idx].content)}</code></pre></div>\n`
  );
};
md.renderer.rules.fence = renderCode;
md.renderer.rules.code_block = renderCode;

/**
 * AI 応答 1 件分の Markdown 表示。
 *
 * AiChatPanel は閉じていてもマウントされたままで、ノート本文の編集・チャット入力・
 * ストリーミングのたびに再レンダリングされる。text が変わらない応答の Markdown 変換を
 * 省くため memo 化している。props を増やすときは参照が安定した値だけを渡すこと。
 */
export const AiMessageBody = memo(function AiMessageBody({
  text,
  copyLabel,
  copiedLabel,
}: {
  text: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const handleClick = (e: MouseEvent) => {
    const button = (e.target as Element).closest<HTMLButtonElement>('.ai-chat__code-copy');
    const code = button?.closest('.ai-chat__code')?.querySelector('code')?.textContent;
    if (!button || code == null) return;
    void navigator.clipboard.writeText(code).then(
      () => {
        button.textContent = copiedLabel;
        window.setTimeout(() => {
          button.textContent = copyLabel;
        }, 1500);
      },
      () => {},
    );
  };
  return (
    <div
      className="ai-chat__message ai-chat__message--assistant ai-chat__message--md"
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: md.render(text, { copyLabel }) }}
    />
  );
});
