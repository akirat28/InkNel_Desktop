import { useEffect, useState } from 'react';
import type { ChatGptStatus } from '../global';
import { useT } from '../i18n';
import { ipcErrorMessage } from '../utils/ipcError';

/** 使用量と、上限到達後にクレジットを使うかを設定する ChatGPT のページ */
export const CHATGPT_USAGE_URL = 'https://chatgpt.com/settings/usage';

export function useChatGptStatus(): ChatGptStatus | null {
  const [status, setStatus] = useState<ChatGptStatus | null>(null);
  useEffect(() => {
    window.api.chatgpt.status().then(setStatus, () => undefined);
    return window.api.chatgpt.onStatus(setStatus);
  }, []);
  return status;
}

/** ログイン済みで、ChatGPT プランを使える状態か */
export function isChatGptReady(status: ChatGptStatus | null): boolean {
  return Boolean(status?.active && !status.needsLogin && status.planAllowed);
}

export function ChatGptUsageLink() {
  const t = useT();
  return (
    <button
      type="button"
      className="chatgpt-usage-link"
      onClick={() => void window.api.shell.openExternal(CHATGPT_USAGE_URL)}
    >
      {t.settings.ai.account.manageUsage}
    </button>
  );
}

/** ChatGPT アカウントのログインとログアウト */
export function ChatGptAccount({ status }: { status: ChatGptStatus }) {
  const s = useT().settings.ai.account;
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const { active, accounts, needsLogin, planAllowed, loggingIn } = status;

  const run = async (task: () => Promise<string | null>) => {
    setNotice(null);
    setFailure(null);
    try {
      setNotice(await task());
    } catch (err) {
      setFailure(ipcErrorMessage(err));
    }
  };
  const login = (accountId?: string, askConsent = false) =>
    run(async () =>
      (await window.api.chatgpt.login(accountId, askConsent)) === 'first' ? s.welcome : null,
    );
  const logout = () =>
    run(async () => ((await window.api.chatgpt.logout()) ? null : s.logoutUnconfirmed));

  return (
    <div className="ai-panel__row">
      {active ? (
        <p className="chatgpt-account__line">
          {needsLogin ? s.expired : planAllowed ? s.inUse : s.notAllowed}
          {': '}
          <strong>{active.label}</strong>
        </p>
      ) : (
        <p className="ai-panel__row-desc">{s.desc}</p>
      )}

      {loggingIn ? (
        <>
          <p className="chatgpt-account__line" role="status">
            {s.waiting}
          </p>
          <div className="share-methods__actions">
            <button
              type="button"
              className="storage-panel__btn storage-panel__btn--ghost"
              onClick={() => void window.api.chatgpt.cancelLogin()}
            >
              {s.cancel}
            </button>
          </div>
        </>
      ) : (
        <div className="share-methods__actions">
          {active && needsLogin && (
            <button type="button" className="chatgpt-login" onClick={() => void login(active.id)}>
              {s.login}
            </button>
          )}
          {active && !needsLogin && !planAllowed && (
            <button type="button" className="chatgpt-login" onClick={() => void login(active.id, true)}>
              {s.allow}
            </button>
          )}
          {!active &&
            accounts.map((a) => (
              <button key={a.id} type="button" className="chatgpt-login" onClick={() => void login(a.id)}>
                {s.loginAs.replace('{{account}}', a.label)}
              </button>
            ))}
          {!active && (
            <button
              type="button"
              className={accounts.length ? 'storage-panel__btn storage-panel__btn--ghost' : 'chatgpt-login'}
              onClick={() => void login()}
            >
              {accounts.length ? s.loginOther : s.login}
            </button>
          )}
          {active && (
            <button
              type="button"
              className="storage-panel__btn storage-panel__btn--ghost"
              onClick={() => void logout()}
            >
              {s.logout}
            </button>
          )}
        </div>
      )}

      {notice && (
        <div className="chatgpt-account__notice" role="status">
          <span>{notice}</span>
          <button
            type="button"
            className="storage-panel__btn storage-panel__btn--ghost"
            onClick={() => setNotice(null)}
          >
            {s.gotIt}
          </button>
        </div>
      )}
      {failure && (
        <p className="share-methods__error" role="alert">
          {failure}
        </p>
      )}
      <p className="ai-panel__row-desc">
        {s.billing} <ChatGptUsageLink />
      </p>
    </div>
  );
}

/** ログイン中のアカウントで使えるモデル。取得が終わるまで `models` は null */
export function useChatGptModels(): {
  models: Array<{ slug: string; name: string }> | null;
  failure: string | null;
} {
  const [models, setModels] = useState<Array<{ slug: string; name: string }> | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    window.api.chatgpt.models().then(
      (list) => alive && setModels(list),
      (err) => alive && setFailure(ipcErrorMessage(err)),
    );
    return () => {
      alive = false;
    };
  }, []);
  return { models, failure };
}

/** ログイン中のアカウントで使えるモデルの選択 */
export function ChatGptModelSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (model: string) => void;
}) {
  const t = useT();
  const s = t.settings.ai.account;
  const { models, failure } = useChatGptModels();

  return (
    <>
      <select
        id="prefs-ai-account-model"
        className="ai-panel__row-select"
        aria-label={t.settings.ai.model}
        value={models?.some((m) => m.slug === value) === false ? '' : value}
        disabled={!models}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">
          {s.autoModel}
          {models?.[0] ? ` (${models[0].name})` : ''}
        </option>
        {!models && value && <option value={value}>{value}</option>}
        {models?.map((m) => (
          <option key={m.slug} value={m.slug}>
            {m.name}
          </option>
        ))}
      </select>
      <p className="ai-panel__row-desc">
        {t.settings.ai.modelIsDefault} {t.settings.ai.modelInChat}
      </p>
      {failure ? (
        <p className="share-methods__error" role="alert">
          {failure}
        </p>
      ) : (
        <p className="ai-panel__row-desc">{s.modelDesc}</p>
      )}
    </>
  );
}
