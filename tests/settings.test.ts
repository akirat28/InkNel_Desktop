import { describe, test, expect } from 'vitest';
import { buildCalendarGrid } from '../src/calendar/calendarGrid';
import { computeNotePathForDate } from '../src/calendar/dateClickHandler';
import {
  AI_HISTORY_TURNS,
  availableAiProviders,
  parseSettings,
  reuseUnchangedSettings,
  settingToRecord,
  DEFAULT_SETTINGS,
  isValidProtectionPassword,
  type AppSettings,
} from '../src/settings';

describe('parseSettings', () => {
  test('ChatGPT アカウントの設定は、保存して読み直しても残る', () => {
    const chatgpt = { token: '', endpoint: '', model: '', basePrompt: '', useAccount: true, accountModel: 'm' };
    const { key, value } = settingToRecord('aiProviderSettings', {
      ...DEFAULT_SETTINGS.aiProviderSettings,
      chatgpt,
    });
    expect(parseSettings({ [key]: value }).aiProviderSettings.chatgpt).toEqual(chatgpt);
  });

  test('Gemini の古い OpenAI 互換 Endpoint だけを既定に戻す', () => {
    const endpointOf = (endpoint: string) => parseSettings({
      'ai.providerSettings': JSON.stringify({ gemini: { token: 'g', endpoint, model: '', basePrompt: '' } }),
    }).aiProviderSettings.gemini.endpoint;
    expect(endpointOf('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions')).toBe('');
    expect(endpointOf('https://gateway.example/v1beta/models')).toBe('https://gateway.example/v1beta/models');
  });

  test('空レコードからはすべて既定値を返す', () => {
    expect(parseSettings({})).toEqual(DEFAULT_SETTINGS);
  });

  test('廃止した Copilot の接続設定は未設定の一般的なAIに引き継ぐ', () => {
    const copilot = { token: 'c', endpoint: 'https://gateway.example/v1/chat/completions', model: 'm', basePrompt: 'p' };
    const parse = (general: object) => parseSettings({
      'ai.provider': 'copilot',
      'ai.providerSettings': JSON.stringify({ general, copilot }),
    });
    const migrated = parse({ token: '', endpoint: '', model: '', basePrompt: '' });
    expect(migrated.aiProvider).toBe('general');
    expect(migrated.aiProviderSettings.general).toEqual(copilot);
    expect(migrated.aiProviderSettings).not.toHaveProperty('copilot');

    const own = { token: 'g', endpoint: '', model: 'x', basePrompt: '' };
    expect(parse(own).aiProviderSettings.general).toEqual(own);
  });

  test('既知の値を正しくパースする', () => {
    const parsed = parseSettings({
      'appearance.theme': 'light',
      'appearance.fontFamily': 'serif',
      'appearance.fontSize': '18',
      'editor.showInsertButtons': 'false',
      'protection.password': '9999',
      'search.historyLimit': '1000',
      'ui.sidebarWidth': '300',
      'share.provider': 'icloud',
      'template.folder': 'my-template',
    });
    expect(parsed.theme).toBe('light');
    expect(parseSettings({ 'appearance.theme': 'beige' }).theme).toBe('beige');
    expect(parsed.fontFamily).toBe('serif');
    expect(parsed.fontSize).toBe(18);
    expect(parsed.showInsertButtons).toBe(false);
    expect(parsed.protectionPassword).toBe('9999');
    expect(parsed.searchHistoryLimit).toBe(1000);
    expect(parsed.sidebarWidth).toBe(320);
    expect(parsed.shareProvider).toBe('icloud');
    expect(parsed.templateFolder).toBe('my-template');
  });

  test('不正な値は既定値にフォールバック', () => {
    const parsed = parseSettings({
      'appearance.theme': 'rainbow',
      'appearance.fontSize': '999',
      'protection.password': 'abcd',
      'share.provider': 'aws',
      'ui.sidebarWidth': 'not a number',
    });
    expect(parsed.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(parsed.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
    expect(parsed.protectionPassword).toBe(DEFAULT_SETTINGS.protectionPassword);
    expect(parsed.shareProvider).toBe(DEFAULT_SETTINGS.shareProvider);
    expect(parsed.sidebarWidth).toBe(DEFAULT_SETTINGS.sidebarWidth);
  });

  test.each([100, 1000] as const)('両方の履歴上限を %i 件で保存・復元できる', (limit) => {
    const search = settingToRecord('searchHistoryLimit', limit);
    const open = settingToRecord('historyLimit', limit);
    const settings = parseSettings({ [search.key]: search.value, [open.key]: open.value });
    expect(settings.searchHistoryLimit).toBe(limit);
    expect(settings.historyLimit).toBe(limit);
  });

  test.each(['', '101', 'invalid'])('不正な履歴上限 %j はそれぞれの既定値に戻る', (value) => {
    const settings = parseSettings({ 'search.historyLimit': value, 'history.limit': value });
    expect(settings.searchHistoryLimit).toBe(DEFAULT_SETTINGS.searchHistoryLimit);
    expect(settings.historyLimit).toBe(DEFAULT_SETTINGS.historyLimit);
  });

  test('sidebarWidth は min/max にクランプされる', () => {
    expect(parseSettings({ 'ui.sidebarWidth': '10' }).sidebarWidth).toBe(320);
    expect(parseSettings({ 'ui.sidebarWidth': '9999' }).sidebarWidth).toBe(480);
  });
});

describe('settingToRecord', () => {
  test('既定値はすべてラウンドトリップで復元できる', () => {
    const raw: Record<string, string> = {};
    const keys = Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[];
    for (const k of keys) {
      const { key, value } = settingToRecord(k, DEFAULT_SETTINGS[k]);
      raw[key] = value;
    }
    expect(parseSettings(raw)).toEqual(DEFAULT_SETTINGS);
  });

  test('未知のキーは例外を投げる', () => {
    expect(() =>
      // @ts-expect-error 意図的に不正なキー
      settingToRecord('unknown', 'x'),
    ).toThrow();
  });
});

describe('isValidProtectionPassword', () => {
  test.each([
    ['1234', true],
    ['0000', true],
    ['9999', true],
    ['12', false],
    ['12345', false],
    ['abcd', false],
    ['', false],
    ['1a2b', false],
  ])('"%s" → %s', (input, expected) => {
    expect(isValidProtectionPassword(input)).toBe(expected);
  });
});

describe('reuseUnchangedSettings', () => {
  const raw = { 'plugin.enabled': '["schedule"]', 'appearance.theme': 'dark' };

  test('内容が同じなら以前の設定をそのまま返す', () => {
    const prev = parseSettings(raw);
    expect(reuseUnchangedSettings(prev, parseSettings(raw))).toBe(prev);
  });

  test('変わった項目だけを差し替え、残りは以前の参照を保つ', () => {
    const prev = parseSettings(raw);
    const next = reuseUnchangedSettings(prev, parseSettings({ ...raw, 'plugin.enabled': '["schedule","math"]' }));
    expect(next.enabledPlugins).toEqual(['schedule', 'math']);
    expect(next.enabledHighlightLangs).toBe(prev.enabledHighlightLangs);
    expect(next.aiProviderSettings).toBe(prev.aiProviderSettings);
  });
});

test('AI の履歴の量は低・中・高から選び、それ以外の値は中にする', () => {
  expect(AI_HISTORY_TURNS).toEqual({
    low: { chat: 20, edit: 8 },
    medium: { chat: 30, edit: 15 },
    high: { chat: 40, edit: 20 },
  });
  expect(parseSettings({}).aiHistoryLevel).toBe('medium');
  expect(parseSettings({ 'ai.historyLevel': 'x' }).aiHistoryLevel).toBe('medium');
  const { key, value } = settingToRecord('aiHistoryLevel', 'high')!;
  expect(parseSettings({ [key]: value }).aiHistoryLevel).toBe('high');
});

test('カレンダーの YYYY/MM-DD は年だけをフォルダにし、作ったノートを日付と結び付ける', () => {
  const calendarPlugin = { folder: 'カレンダー', titleFormat: 'YYYY/MM-DD' };
  const { key, value } = settingToRecord('calendarPlugin', calendarPlugin)!;
  expect(parseSettings({ [key]: value }).calendarPlugin).toEqual(calendarPlugin);

  const date = new Date(2026, 4, 4);
  const note = computeNotePathForDate(date, calendarPlugin.folder, calendarPlugin.titleFormat);
  expect(note).toEqual({ folder: 'カレンダー/2026', title: '05-04' });

  const grid = buildCalendarGrid({
    year: 2026,
    month: 4,
    notes: [note],
    baseFolder: calendarPlugin.folder,
    titleFormat: calendarPlugin.titleFormat,
    todayRef: date,
  });
  expect(grid.filter((c) => c.hasNote).map((c) => c.ymd)).toEqual(['2026-05-04']);
});

describe('availableAiProviders', () => {
  const names = (changes: Partial<AppSettings['aiProviderSettings']>, accountReady = false) =>
    availableAiProviders(
      { ...DEFAULT_SETTINGS, aiProviderSettings: { ...DEFAULT_SETTINGS.aiProviderSettings, ...changes } },
      accountReady,
    ).map(({ value }) => value);
  const empty = { token: '', endpoint: '', model: '', basePrompt: '' };

  test('Token がある AI だけを返す', () => {
    expect(names({})).toEqual([]);
    expect(names({ gemini: { ...empty, token: 'g' }, claudeCode: { ...empty, token: ' ' } })).toEqual(['gemini']);
  });

  test('ChatGPT をアカウントで使う時は、Token ではなくログイン状態で決める', () => {
    const chatgpt = { ...empty, token: 'key', useAccount: true };
    expect(names({ chatgpt })).toEqual([]);
    expect(names({ chatgpt }, true)).toEqual(['chatgpt']);
    expect(names({}, true)).toEqual([]);
  });
});
