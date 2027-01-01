import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import {
  availableAiProviders,
  getActiveAiSettings,
  usesChatGptAccount,
  type AiProviderSettings,
  type AppSettings,
} from '../settings';
import { useT } from '../i18n';
import { AI_MODEL_OPTIONS, AI_MODEL_SPECS, resolveAiModel } from '../utils/aiModels';
import { useChatGptModels } from './ChatGptAccount';

interface Props {
  settings: AppSettings;
  onChange: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
  /** ChatGPT アカウントでログイン済みか */
  accountReady: boolean;
  /** メニューを開閉するボタン。外側のクリックとして扱わない */
  buttonRef: RefObject<HTMLButtonElement>;
  /** モデルを選んだ後、すぐ続きを書けるようフォーカスを戻す入力欄 */
  inputRef: RefObject<HTMLTextAreaElement>;
  onClose: () => void;
}

interface ModelItem {
  value: string;
  label: string;
  note?: string;
}

/** チャットで使う AI とモデルを選ぶメニュー。選択は設定画面と AI 整形にも反映される。 */
export default function AiModelMenu({ settings, onChange, accountReady, buttonRef, inputRef, onClose }: Props) {
  const t = useT();
  const menuRef = useRef<HTMLDivElement>(null);
  const providers = availableAiProviders(settings, accountReady);
  const provider = settings.aiProvider;
  const isAvailable = providers.some((p) => p.value === provider);
  const useAccount = usesChatGptAccount(settings);
  const current = getActiveAiSettings(settings);

  const focusChecked = () => {
    const menu = menuRef.current;
    const target =
      menu?.querySelector<HTMLElement>('.ai-model-menu__model[aria-checked="true"]') ??
      menu?.querySelector<HTMLElement>('button');
    target?.focus();
  };
  useEffect(focusChecked, []);

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [buttonRef, onClose]);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      buttonRef.current?.focus();
      return;
    }
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const buttons = [...(menuRef.current?.querySelectorAll<HTMLElement>('button') ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLElement);
    buttons[(index + step + buttons.length) % buttons.length]?.focus();
  };

  // 1 回の操作で変える設定は 1 つだけにする。続けて変えると、後の変更が前の変更を打ち消す。
  const selectModel = (changes: Partial<AiProviderSettings>) => {
    onChange('aiProviderSettings', {
      ...settings.aiProviderSettings,
      [provider]: { ...current, ...changes },
    });
    onClose();
    inputRef.current?.focus();
  };

  const model = resolveAiModel(provider, current.model);
  const options = AI_MODEL_OPTIONS[provider] ?? [];
  const items: ModelItem[] = (options.includes(model) ? options : [model, ...options]).map((id) => {
    const spec = AI_MODEL_SPECS[id];
    return { value: id, label: id, note: spec && t.settings.ai.modelTraits[spec.trait] };
  });

  return (
    <div
      ref={menuRef}
      className="ai-model-menu"
      role="dialog"
      aria-label={t.aiChat.selectModel}
      onKeyDown={handleKeyDown}
    >
      {providers.length === 0 ? (
        <p className="ai-model-menu__message">{t.aiChat.noAiAvailable}</p>
      ) : (
        <div className="ai-model-menu__providers" role="radiogroup" aria-label={t.settings.ai.provider}>
          {providers.map((p) => (
            <button
              key={p.value}
              type="button"
              role="radio"
              aria-checked={p.value === provider}
              className="ai-model-menu__provider"
              onClick={() => onChange('aiProvider', p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}
      {isAvailable &&
        (useAccount ? (
          <AccountModels
            value={current.accountModel ?? ''}
            onSelect={(accountModel) => selectModel({ accountModel })}
          />
        ) : (
          <ModelList
            key={provider}
            items={items}
            value={model}
            onSelect={(id) => selectModel({ model: id })}
          />
        ))}
      <button
        type="button"
        className="ai-model-menu__settings"
        onClick={() => {
          onClose();
          void window.api.openPreferencesWindow();
        }}
      >
        {t.aiChat.openAiSettings}
      </button>
    </div>
  );
}

function AccountModels({ value, onSelect }: { value: string; onSelect: (value: string) => void }) {
  const t = useT();
  const { models, failure } = useChatGptModels();
  if (failure) {
    return (
      <p className="ai-model-menu__message" role="alert">
        {failure}
      </p>
    );
  }
  if (!models) {
    return (
      <p className="ai-model-menu__message" role="status">
        {t.aiChat.loadingModels}
      </p>
    );
  }
  return (
    <ModelList
      items={[
        { value: '', label: t.settings.ai.account.autoModel, note: models[0]?.name },
        ...models.map((m) => ({ value: m.slug, label: m.name })),
      ]}
      // 今のアカウントで選べないモデルが残っている時は、自動で選ばれる
      value={models.some((m) => m.slug === value) ? value : ''}
      onSelect={onSelect}
    />
  );
}

function ModelList({
  items,
  value,
  onSelect,
}: {
  items: ModelItem[];
  value: string;
  onSelect: (value: string) => void;
}) {
  const t = useT();
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' });
  }, []);
  return (
    <div ref={listRef} className="ai-model-menu__models" role="radiogroup" aria-label={t.settings.ai.model}>
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="radio"
          aria-checked={item.value === value}
          className="ai-model-menu__model"
          onClick={() => onSelect(item.value)}
        >
          <span className="ai-model-menu__check" aria-hidden="true">
            {item.value === value ? '✓' : ''}
          </span>
          <span className="ai-model-menu__name">{item.label}</span>
          {item.note && <span className="ai-model-menu__note">{item.note}</span>}
        </button>
      ))}
    </div>
  );
}
