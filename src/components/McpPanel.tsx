import { useEffect, useState } from 'react';
import type { McpStatus } from '../global';
import { useT } from '../i18n';
import { ipcErrorMessage } from '../utils/ipcError';

/** ChatGPT や Claude などの AI アプリから、ノートを読み書きできるようにする設定 */
export default function McpPanel() {
  const t = useT();
  const s = t.settings.mcp;
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (task: () => Promise<McpStatus>, done: string | null = null) => {
    setBusy(true);
    setFailure(null);
    setNotice(null);
    try {
      const next = await task();
      setStatus(next);
      setNotice(done);
      if (next.pluginFailed) setFailure(s.pluginFailed);
    } catch (err) {
      setFailure(ipcErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void run(() => window.api.mcp.status());
  }, []);
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setNotice(s.copied);
  };
  const button = (label: string, onClick: () => void, ghost = true) => (
    <button
      type="button"
      className={`storage-panel__btn ${ghost ? 'storage-panel__btn--ghost' : ''}`}
      disabled={busy}
      onClick={onClick}
    >
      {label}
    </button>
  );

  return (
    <div className="prefs__section">
      <h3 className="prefs__section-title">{t.settings.categories.mcp}</h3>
      <p className="ai-panel__row-desc">{s.desc}</p>

      {status && (
        <>
          <label className="mcp-panel__toggle">
            <input
              type="checkbox"
              checked={status.enabled}
              disabled={busy}
              onChange={(e) => {
                const { checked } = e.target;
                void run(() => window.api.mcp.setEnabled(checked));
              }}
            />
            <span>{s.enable}</span>
          </label>
          <p className="ai-panel__row-desc ai-panel__row-desc--note">{s.privacy}</p>

          <h4 className="ai-panel__subhead-title mcp-panel__head">{s.appsTitle}</h4>
          {status.problem ? (
            <p className="share-methods__error">{status.problem}</p>
          ) : (
            <div className="ai-panel__group">
              {status.clients.map(({ id, state }) => (
                <div key={id} className="ai-panel__row mcp-panel__app">
                  <div>
                    <strong>{s.apps[id]}</strong>
                    <p className="ai-panel__row-desc">
                      {state === null
                        ? s.notInstalled
                        : state === 'registered'
                          ? s.registered
                          : state === 'outdated'
                            ? s.outdated
                            : s.notRegistered}
                    </p>
                  </div>
                  <div className="share-methods__actions">
                    {(state === 'none' || state === 'outdated') &&
                      button(
                        state === 'outdated' ? s.update : s.register,
                        () => void run(() => window.api.mcp.setClient(id, true), s.restart),
                        false,
                      )}
                    {(state === 'registered' || state === 'outdated') &&
                      button(s.unregister, () => void run(() => window.api.mcp.setClient(id, false), s.restart))}
                  </div>
                </div>
              ))}
              <div className="ai-panel__row mcp-panel__app">
                <div>
                  <strong>{s.others}</strong>
                  <p className="ai-panel__row-desc">{s.othersDesc}</p>
                </div>
                <div className="share-methods__actions">
                  {button(s.copyClaudeCode, () => void copy(status.claudeCode))}
                  {button(s.copyConfig, () => void copy(status.config))}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {notice && (
        <p className="chatgpt-account__notice" role="status">
          {notice}
        </p>
      )}
      {failure && (
        <p className="share-methods__error" role="alert">
          {failure}
        </p>
      )}

      <h4 id="mcp-guide-title" className="ai-panel__subhead-title mcp-panel__head">
        {s.guideTitle}
      </h4>
      {/* 長い説明なので枠の中だけをスクロールさせる。キーボードでも動かせるようフォーカスを受ける */}
      <div className="mcp-panel__guide" role="region" aria-labelledby="mcp-guide-title" tabIndex={0}>
        {s.guide.map(({ side, title, ordered, items }) => {
          const List = ordered ? 'ol' : 'ul';
          return (
            <section key={`${side}:${title}`}>
              <h5>
                {side && <span className={`mcp-panel__side mcp-panel__side--${side}`}>{s.sides[side]}</span>}
                {title}
              </h5>
              <List>
                {items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </List>
            </section>
          );
        })}
      </div>
      <p className="ai-panel__row-desc">{s.promptDesc}</p>
      <ul className="mcp-panel__places">
        {s.promptPlaces.map((place) => (
          <li key={place}>{place}</li>
        ))}
      </ul>
      <blockquote className="mcp-panel__prompt">{s.prompt}</blockquote>
      {button(s.copyPrompt, () => void copy(s.prompt))}
    </div>
  );
}
