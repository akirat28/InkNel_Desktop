/** MCP サーバー (server.ts) と InkNel 本体 (bridge.ts) の間のやり取り。1 接続で 1 件、JSON を 1 行ずつ送る。 */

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

export type BridgeRequest = { client: string } & (
  | { tool: 'find_knowledge'; args: FindArgs }
  | { tool: 'read_note'; args: ReadArgs }
  | { tool: 'save_conversation'; args: SaveArgs }
);

export type BridgeResponse = { ok: true; text: string } | { ok: false; error: string };

export const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
