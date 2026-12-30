/**
 * Response.body から `data: ...\n\n` 形式の SSE フレームを 1 件ずつ yield する。
 * fetch が返す ReadableStream<Uint8Array> を UTF-8 デコードしてバッファし、
 * 空行で終わるイベント境界で分割する。
 */
export async function* readSseEvents(
  body: ReadableStream<Uint8Array> | null,
): AsyncGenerator<string, void, void> {
  if (!body) return;
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  const reader = body.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    // SSE イベントは空行 (\n\n) で区切られる
    let sepIdx: number;
    while ((sepIdx = buffer.indexOf('\n\n')) >= 0) {
      const rawEvent = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      yield rawEvent;
    }
  }
  buffer += decoder.decode();
  if (buffer.length > 0) yield buffer;
}
