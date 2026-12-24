import { memo } from 'react';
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

/**
 * AI 応答 1 件分の Markdown 表示。
 *
 * AiChatPanel は閉じていてもマウントされたままで、ノート本文の編集・チャット入力・
 * ストリーミングのたびに再レンダリングされる。text が変わらない応答の Markdown 変換を
 * 省くため memo 化している。props を増やすときは参照が安定した値だけを渡すこと。
 */
export const AiMessageBody = memo(function AiMessageBody({ text }: { text: string }) {
  return (
    <div
      className="ai-chat__message ai-chat__message--assistant ai-chat__message--md"
      dangerouslySetInnerHTML={{ __html: md.render(text) }}
    />
  );
});
