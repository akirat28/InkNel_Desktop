/** MCP サーバー (server.ts) や InkClip と、InkNel 本体 (bridge.ts) の間のやり取り。1 接続で 1 件、JSON を 1 行ずつ送る。 */

export interface FindArgs {
  query: string;
}
export interface ReadArgs {
  id: string;
  offset?: number;
}
export interface SaveArgs {
  question: string;
  answer: string;
  title?: string;
  tags?: string[];
  used_note_ids?: string[];
  previous_record_id?: string;
}

/** InkClip (画面撮影アプリ) の画像を新しいノートにする。画像は大きいので場所だけを渡す */
export interface CaptureArgs {
  /** PNG の絶対パス */
  path: string;
  title: string;
  folder: string;
}

export type BridgeRequest = { client: string } & (
  | { tool: 'find_knowledge'; args: FindArgs }
  | { tool: 'read_note'; args: ReadArgs }
  | { tool: 'save_conversation'; args: SaveArgs }
  | { tool: 'save_capture'; args: CaptureArgs }
);

export type BridgeResponse = { ok: true; text: string } | { ok: false; error: string };

export const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
