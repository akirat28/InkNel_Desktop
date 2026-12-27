import type { AiProvider } from '../settings';

/**
 * OpenAI で提供中の汎用モデルのうち、Chat Completions に対応するもの (2026-12 時点)。
 * 先頭が既定値。最新世代、旧世代の順に並べる。
 * Responses API 専用の pro 系、用途限定の cyber 系、廃止予定のモデルは含めない。
 */
const CHATGPT_MODEL_OPTIONS: readonly string[] = [
  'gpt-6.2-sol',
  'gpt-6.3-astra',
  'gpt-6.1-terra',
  'gpt-6-luna',
  'gpt-6.2-astra',
  'gpt-6.1-sol',
  'gpt-6-astra',
  'gpt-6-sol',
  'gpt-5.6-sol',
  'gpt-5.6-terra',
  'gpt-5.6-luna',
  'gpt-5.5',
  'gpt-5.4',
  'gpt-5.4-mini',
  'gpt-5.2',
];

const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-6';

/**
 * Anthropic API で一般提供中のモデル (2026-12 時点)。
 * 先頭が既定値。最新世代、旧世代の順に並べる。
 * 認証済み組織限定の Mythos 系と、廃止予定のモデルは含めない。
 */
const CLAUDE_MODEL_OPTIONS: readonly string[] = [
  DEFAULT_CLAUDE_MODEL,
  'claude-opus-5-6',
  'claude-fable-5-2',
  'claude-haiku-5-5',
  'claude-sonnet-5-5',
  'claude-opus-5-5',
  'claude-fable-5-1',
  'claude-sonnet-5',
  'claude-opus-5',
  'claude-fable-5',
  'claude-opus-4-8',
  'claude-opus-4-7',
  'claude-opus-4-6',
  'claude-sonnet-4-6',
  'claude-haiku-4-5',
];

const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

/**
 * Gemini API で提供中の汎用テキストモデル (2026-12 時点)。先頭が既定値。
 * プレビュー版、音声・画像専用、終了日が決まっているモデルは含めない。
 */
const GEMINI_MODEL_OPTIONS: readonly string[] = [
  DEFAULT_GEMINI_MODEL,
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
];

export const AI_MODEL_OPTIONS: Partial<Record<AiProvider, readonly string[]>> = {
  chatgpt: CHATGPT_MODEL_OPTIONS,
  claudeCode: CLAUDE_MODEL_OPTIONS,
  gemini: GEMINI_MODEL_OPTIONS,
};

/** 公式の説明文に基づくモデルの位置づけ。表示名は i18n の modelTraits。 */
export type AiModelTrait = 'top' | 'advanced' | 'balanced' | 'fast' | 'economy';

export interface AiModelSpec {
  trait: AiModelTrait;
  /** コンテキスト長 (千トークン) */
  contextK: number;
  /** 最大出力 (千トークン) */
  maxOutputK: number;
  /** 標準料金 (USD / 100 万トークン)。長文入力の割増は含まない。 */
  inputUsd: number;
  outputUsd: number;
  /** 期間限定の割引料金。until (YYYY-MM-DD) 当日まで適用し、以後は通常料金に戻る。 */
  promo?: { until: string; inputUsd: number; outputUsd: number };
}

const GEMINI_FLASH_PROMO = { until: '2026-12-31', inputUsd: 0.75, outputUsd: 3.75 };

/**
 * OpenAI / Anthropic / Google 公式ドキュメントの仕様と標準料金 (2026-12 時点)。
 * モデル一覧を変更したらここも更新すること。
 */
export const AI_MODEL_SPECS: Readonly<Record<string, AiModelSpec>> = {
  'gpt-6.2-sol': { trait: 'balanced', contextK: 1050, maxOutputK: 128, inputUsd: 2, outputUsd: 10 },
  'gpt-6.3-astra': { trait: 'top', contextK: 1050, maxOutputK: 128, inputUsd: 8, outputUsd: 40 },
  'gpt-6.1-terra': { trait: 'fast', contextK: 1050, maxOutputK: 128, inputUsd: 1, outputUsd: 5 },
  'gpt-6-luna': { trait: 'economy', contextK: 1050, maxOutputK: 128, inputUsd: 0.1, outputUsd: 0.5 },
  'gpt-6.2-astra': { trait: 'advanced', contextK: 1050, maxOutputK: 128, inputUsd: 8, outputUsd: 40 },
  'gpt-6.1-sol': { trait: 'balanced', contextK: 1050, maxOutputK: 128, inputUsd: 2, outputUsd: 10 },
  'gpt-6-astra': { trait: 'advanced', contextK: 1050, maxOutputK: 128, inputUsd: 10, outputUsd: 50 },
  'gpt-6-sol': { trait: 'advanced', contextK: 1050, maxOutputK: 128, inputUsd: 2, outputUsd: 10 },
  'gpt-5.6-sol': { trait: 'advanced', contextK: 1050, maxOutputK: 128, inputUsd: 5, outputUsd: 30 },
  'gpt-5.6-terra': { trait: 'balanced', contextK: 1050, maxOutputK: 128, inputUsd: 2, outputUsd: 12 },
  'gpt-5.6-luna': { trait: 'economy', contextK: 1050, maxOutputK: 128, inputUsd: 0.2, outputUsd: 1.2 },
  'gpt-5.5': { trait: 'advanced', contextK: 1050, maxOutputK: 128, inputUsd: 5, outputUsd: 30 },
  'gpt-5.4': { trait: 'balanced', contextK: 1050, maxOutputK: 128, inputUsd: 2.5, outputUsd: 15 },
  'gpt-5.4-mini': { trait: 'economy', contextK: 400, maxOutputK: 128, inputUsd: 0.75, outputUsd: 4.5 },
  'gpt-5.2': { trait: 'advanced', contextK: 400, maxOutputK: 128, inputUsd: 1.75, outputUsd: 14 },
  'claude-sonnet-5-6': { trait: 'balanced', contextK: 1000, maxOutputK: 128, inputUsd: 2, outputUsd: 10 },
  'claude-opus-5-6': { trait: 'advanced', contextK: 1000, maxOutputK: 128, inputUsd: 4, outputUsd: 20 },
  'claude-fable-5-2': { trait: 'top', contextK: 1000, maxOutputK: 128, inputUsd: 8, outputUsd: 40 },
  'claude-haiku-5-5': { trait: 'fast', contextK: 1000, maxOutputK: 128, inputUsd: 0.1, outputUsd: 0.5 },
  'claude-sonnet-5-5': { trait: 'balanced', contextK: 1000, maxOutputK: 128, inputUsd: 2, outputUsd: 10 },
  'claude-opus-5-5': { trait: 'advanced', contextK: 1000, maxOutputK: 128, inputUsd: 4, outputUsd: 20 },
  'claude-fable-5-1': { trait: 'top', contextK: 1000, maxOutputK: 128, inputUsd: 10, outputUsd: 50 },
  'claude-sonnet-5': { trait: 'balanced', contextK: 1000, maxOutputK: 128, inputUsd: 2, outputUsd: 10 },
  'claude-opus-5': { trait: 'advanced', contextK: 1000, maxOutputK: 128, inputUsd: 5, outputUsd: 25 },
  'claude-fable-5': { trait: 'top', contextK: 1000, maxOutputK: 128, inputUsd: 10, outputUsd: 50 },
  'claude-opus-4-8': { trait: 'advanced', contextK: 1000, maxOutputK: 128, inputUsd: 5, outputUsd: 25 },
  'claude-opus-4-7': { trait: 'advanced', contextK: 1000, maxOutputK: 128, inputUsd: 5, outputUsd: 25 },
  'claude-opus-4-6': { trait: 'advanced', contextK: 1000, maxOutputK: 128, inputUsd: 5, outputUsd: 25 },
  'claude-sonnet-4-6': { trait: 'balanced', contextK: 1000, maxOutputK: 128, inputUsd: 3, outputUsd: 15 },
  'claude-haiku-4-5': { trait: 'fast', contextK: 200, maxOutputK: 64, inputUsd: 1, outputUsd: 5 },
  'gemini-3.8-flash': { trait: 'fast', contextK: 1000, maxOutputK: 64, inputUsd: 1.5, outputUsd: 7.5, promo: GEMINI_FLASH_PROMO },
  'gemini-4-carbon': { trait: 'top', contextK: 1000, maxOutputK: 64, inputUsd: 4, outputUsd: 20 },
  'gemini-4-neon': { trait: 'advanced', contextK: 1000, maxOutputK: 64, inputUsd: 3, outputUsd: 15 },
  'gemini-helium': { trait: 'balanced', contextK: 1000, maxOutputK: 64, inputUsd: 1.5, outputUsd: 7.5 },
  'gemini-4-hydrogen': { trait: 'balanced', contextK: 1000, maxOutputK: 64, inputUsd: 1.5, outputUsd: 7.5 },
  'gemini-3.6-flash': { trait: 'fast', contextK: 1000, maxOutputK: 64, inputUsd: 1.5, outputUsd: 7.5, promo: GEMINI_FLASH_PROMO },
  'gemini-3.5-flash-lite': { trait: 'economy', contextK: 1000, maxOutputK: 64, inputUsd: 0.3, outputUsd: 2.5 },
};

/** 指定日時点で適用される料金を返す。 */
export function getAiModelPrice(
  spec: AiModelSpec,
  now: Date = new Date(),
): { inputUsd: number; outputUsd: number } {
  return spec.promo && now <= new Date(`${spec.promo.until}T23:59:59.999`) ? spec.promo : spec;
}

export type AiModelSortKey = 'model' | 'trait' | 'context' | 'maxOutput' | 'input' | 'output';
export interface AiModelSort {
  key: AiModelSortKey;
  dir: 'asc' | 'desc';
}

const TRAIT_RANK: Record<AiModelTrait, number> = {
  economy: 0,
  fast: 1,
  balanced: 2,
  advanced: 3,
  top: 4,
};

/** 見出しクリック時の次の並び順。性能は高い順、名前と料金は昇順から始め、逆順 → 標準順 (null) と切り替える。 */
export function nextAiModelSort(current: AiModelSort | null, key: AiModelSortKey): AiModelSort | null {
  const first = key === 'trait' || key === 'context' || key === 'maxOutput' ? 'desc' : 'asc';
  if (current?.key !== key) return { key, dir: first };
  return current.dir === first ? { key, dir: first === 'asc' ? 'desc' : 'asc' } : null;
}

/** 仕様表の並べ替え。同じ値どうしは元の順を保つ。料金は now 時点の適用料金で比べる。 */
export function sortAiModels(
  ids: readonly string[],
  sort: AiModelSort | null,
  now: Date = new Date(),
): string[] {
  if (!sort) return [...ids];
  const { key, dir } = sort;
  const value = (id: string): number => {
    const spec = AI_MODEL_SPECS[id];
    if (key === 'trait') return TRAIT_RANK[spec.trait];
    if (key === 'context') return spec.contextK;
    if (key === 'maxOutput') return spec.maxOutputK;
    const price = getAiModelPrice(spec, now);
    return key === 'input' ? price.inputUsd : price.outputUsd;
  };
  const sign = dir === 'asc' ? 1 : -1;
  return [...ids].sort(
    (a, b) =>
      sign *
      (key === 'model' ? a.localeCompare(b, 'en', { numeric: true }) : value(a) - value(b)),
  );
}

/** 終了済みの旧モデルから移行し、それ以外の保存済みモデルは保持する。 */
export function resolveAiModel(provider: AiProvider, savedModel: string): string {
  const model = savedModel.trim();
  if (provider === 'claudeCode' && model === 'claude-3-5-sonnet-latest') {
    return DEFAULT_CLAUDE_MODEL;
  }
  if (provider === 'gemini') {
    if (model === 'gemini-4-argon') return 'gemini-4-carbon';
    if (model === 'gemini-2.0-flash-lite') return 'gemini-3.5-flash-lite';
    if (model === 'gemini-2.0-flash' || /^gemini-1\.5-(?:flash|pro)(?:-|$)/.test(model)) {
      return DEFAULT_GEMINI_MODEL;
    }
  }
  return model || AI_MODEL_OPTIONS[provider]?.[0] || 'gpt-4o-mini';
}
