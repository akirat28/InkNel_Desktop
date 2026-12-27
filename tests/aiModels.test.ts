import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { cleanupAllUserDataDirs, newUserDataDir } from './helpers';
import { ipcMain } from 'electron';
import { closeDb } from '../electron/db/index';
import { registerIpc } from '../electron/ipc';
import { AI_MODEL_OPTIONS, AI_MODEL_SPECS, getAiModelPrice, nextAiModelSort, resolveAiModel, sortAiModels } from '../src/utils/aiModels';

const handlers = new Map<Parameters<typeof ipcMain.handle>[0], Parameters<typeof ipcMain.handle>[1]>();

beforeAll(() => {
  newUserDataDir();
  const registration = vi.spyOn(ipcMain, 'handle');
  try {
    registerIpc();
    for (const [channel, handler] of registration.mock.calls) {
      handlers.set(channel, handler);
    }
  } finally {
    registration.mockRestore();
  }
});

afterEach(() => vi.unstubAllGlobals());
afterAll(() => {
  closeDb();
  cleanupAllUserDataDirs();
});

const event = {} as Electron.IpcMainInvokeEvent;
const input = { provider: 'chatgpt', token: 'test-token', endpoint: '' };

test('ChatGPT の変換は未設定時に GPT-6.2 Sol を使う', async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({ choices: [{ message: { content: '要約' } }] }),
  );
  vi.stubGlobal('fetch', fetchMock);

  await expect(handlers.get('ai:transform')!(event, {
    ...input, model: '', action: 'summarizeWhole', content: '本文',
  })).resolves.toBe('要約');

  const [url, request] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/chat/completions');
  const payload = JSON.parse(request?.body as string);
  expect(payload.model).toBe('gpt-6.2-sol');
  expect(payload).not.toHaveProperty('temperature');
});

test('ChatGPT のチャットは選択したモデルでストリーミングする', async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(
    'data: {"choices":[{"delta":{"content":"回答"}}]}\n\ndata: [DONE]\n\n',
    { headers: { 'Content-Type': 'text/event-stream' } },
  ));
  vi.stubGlobal('fetch', fetchMock);

  await expect(handlers.get('ai:chat')!(event, {
    ...input, model: 'gpt-6-luna', messages: [{ role: 'user', content: '質問' }],
  })).resolves.toBe('回答');

  const payload = JSON.parse(fetchMock.mock.calls[0][1]?.body as string);
  expect(payload).toMatchObject({ model: 'gpt-6-luna', stream: true });
  expect(payload).not.toHaveProperty('temperature');
});

test('Claude は廃止済みの旧既定モデルから Sonnet 5.6 に切り替える', async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({ content: [{ type: 'text', text: '要約' }] }),
  );
  vi.stubGlobal('fetch', fetchMock);

  await expect(handlers.get('ai:transform')!(event, {
    ...input, provider: 'claudeCode', model: 'claude-3-5-sonnet-latest',
    action: 'summarizeWhole', content: '本文',
  })).resolves.toBe('要約');

  const [url, request] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.anthropic.com/v1/messages');
  const payload = JSON.parse(request?.body as string);
  expect(payload.model).toBe('claude-sonnet-5-6');
  expect(payload).not.toHaveProperty('temperature');
});

test('Gemini は廃止済みの Flash を置き換え、思考パートを回答に含めない', async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({ candidates: [{ content: { parts: [
      { text: '思考', thought: true }, { text: '要約' },
    ] } }] }),
  );
  vi.stubGlobal('fetch', fetchMock);

  await expect(handlers.get('ai:transform')!(event, {
    ...input, provider: 'gemini', model: 'gemini-2.0-flash',
    action: 'summarizeWhole', content: '本文',
  })).resolves.toBe('要約');

  const [url, request] = fetchMock.mock.calls[0];
  expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=test-token');
  expect(JSON.parse(request?.body as string)).not.toHaveProperty('generationConfig');
});

test('すべての選択肢には性能と料金が過不足なく登録されている', () => {
  const options = Object.values(AI_MODEL_OPTIONS).flat();
  expect(Object.keys(AI_MODEL_SPECS).sort()).toEqual([...options].sort());
});

test('Gemini Flash の割引料金は期限後に通常料金へ戻る', () => {
  const spec = AI_MODEL_SPECS['gemini-3.8-flash'];
  expect(getAiModelPrice(spec, new Date(2026, 11, 31, 12))).toMatchObject({ inputUsd: 0.75, outputUsd: 3.75 });
  expect(getAiModelPrice(spec, new Date(2027, 0, 1))).toMatchObject({ inputUsd: 1.5, outputUsd: 7.5 });
});

test('廃止された Gemini 4 Argon は Carbon に置き換える', () => {
  expect(resolveAiModel('gemini', 'gemini-4-argon')).toBe('gemini-4-carbon');
});

test('仕様表の見出しは初回の向き → 逆順 → 標準順と切り替わる', () => {
  const asc = nextAiModelSort(null, 'input');
  expect(asc).toEqual({ key: 'input', dir: 'asc' });
  const desc = nextAiModelSort(asc, 'input');
  expect(desc).toEqual({ key: 'input', dir: 'desc' });
  expect(nextAiModelSort(desc, 'input')).toBeNull();
  expect(nextAiModelSort(desc, 'trait')).toEqual({ key: 'trait', dir: 'desc' });
});

test('仕様表は数値・性能順で並び、同じ値は元の順を保つ', () => {
  const ids = ['gpt-6.2-sol', 'gpt-6-astra', 'gpt-6.3-astra', 'gpt-6-luna', 'gpt-6.1-sol'];
  expect(sortAiModels(ids, null)).toEqual(ids);
  expect(sortAiModels(ids, { key: 'input', dir: 'asc' }))
    .toEqual(['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6.3-astra', 'gpt-6-astra']);
  expect(sortAiModels(ids, { key: 'input', dir: 'desc' }))
    .toEqual(['gpt-6-astra', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-luna']);
  expect(sortAiModels(ids, { key: 'trait', dir: 'desc' }))
    .toEqual(['gpt-6.3-astra', 'gpt-6-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-luna']);
});

test('料金の並べ替えには割引期間を反映する', () => {
  const ids = ['gemini-helium', 'gemini-3.8-flash'];
  const sort = { key: 'input', dir: 'asc' } as const;
  expect(sortAiModels(ids, sort, new Date(2026, 11, 31))).toEqual(['gemini-3.8-flash', 'gemini-helium']);
  expect(sortAiModels(ids, sort, new Date(2027, 0, 1))).toEqual(ids);
});
