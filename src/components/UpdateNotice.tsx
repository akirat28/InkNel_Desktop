import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import type { AppUpdate } from '../utils/appUpdate';

/** 新しいバージョンがある時だけ、アクティビティバーに出るボタンと案内 */
export default function UpdateNotice() {
  const t = useT();
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const load = () => void window.api.update.get().then(setUpdate);
    load();
    const offChanged = window.api.update.onChanged(setUpdate);
    // 設定で自動確認をオフにしたら、すぐに消す
    const offSettings = window.api.onSettingsChanged(load);
    return () => {
      offChanged();
      offSettings();
    };
  }, []);

  useEffect(() => {
    if (!update) setOpen(false);
  }, [update]);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector('button')?.focus();
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!panelRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  if (!update) return null;

  const title = t.update.title.replace('{{version}}', update.version);
  const openPage = (target: 'download' | 'notes') => {
    void window.api.update.open(target);
    setOpen(false);
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="activity__btn"
        onClick={() => setOpen((v) => !v)}
        title={title}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />
        </svg>
        <span className="update-notice__dot" />
      </button>
      {open &&
        createPortal(
          <div ref={panelRef} className="update-notice" role="dialog" aria-label={title}>
            <p className="update-notice__title">{title}</p>
            <p className="update-notice__desc">{t.update.desc}</p>
            <button
              type="button"
              className="update-notice__btn update-notice__btn--primary"
              onClick={() => openPage('download')}
            >
              {t.update.download}
            </button>
            <button type="button" className="update-notice__btn" onClick={() => openPage('notes')}>
              {t.update.notes}
            </button>
            <button
              type="button"
              className="update-notice__btn update-notice__btn--quiet"
              onClick={() => void window.api.update.skip()}
            >
              {t.update.skip}
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
