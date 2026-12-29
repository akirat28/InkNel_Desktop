import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { LocaleProvider, useT } from '../i18n';
import { applyTheme, parseSettings, type AppSettings } from '../settings';
import { loadPdf } from '../utils/pdfDocument';

/** 100% (幅に合わせる) に対する倍率 */
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** 1 ページの描画に使う画素数の上限。拡大時にメモリを使いすぎないようにする */
const MAX_PIXELS = 16_000_000;

interface Size {
  width: number;
  height: number;
}

/** 1 ページ分。画面に近づいた時だけ描画し、離れたら描画を捨てる。 */
function PdfPage({ doc, number, width, density, initial }: {
  doc: PDFDocumentProxy;
  number: number;
  width: number;
  density: number;
  initial: Size;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [page, setPage] = useState<PDFPageProxy | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      root: host.closest('.pdf-viewer__scroll'),
      rootMargin: '100% 0px',
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!near || page) return;
    let cancelled = false;
    doc.getPage(number).then((next) => {
      if (!cancelled) setPage(next);
    }).catch((err) => console.warn('PDF page load failed:', err));
    return () => {
      cancelled = true;
    };
  }, [doc, number, near, page]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !page) return;
    if (!near) {
      host.replaceChildren();
      page.cleanup();
      return;
    }
    const base = page.getViewport({ scale: 1 });
    const height = (width * base.height) / base.width;
    const ratio = Math.min(density, Math.sqrt(MAX_PIXELS / (width * height)));
    const viewport = page.getViewport({ scale: (width / base.width) * ratio });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const canvasContext = canvas.getContext('2d');
    if (!canvasContext) return;
    const task = page.render({ canvasContext, viewport });
    // 描き終えてから差し替え、倍率を変えた時に白く光らないようにする
    task.promise.then(() => host.replaceChildren(canvas)).catch((err) => {
      if (err?.name !== 'RenderingCancelledException') console.warn('PDF render failed:', err);
    });
    return () => task.cancel();
  }, [page, near, width, density]);

  const size = page ? page.getViewport({ scale: 1 }) : initial;
  return (
    <div
      ref={hostRef}
      className="pdf-viewer__page"
      data-page={number}
      style={{ width, height: (width * size.height) / size.width }}
    />
  );
}

/** 画面の画素密度。別のディスプレイへ動かしても鮮明に描き直せるようにする。 */
function usePixelDensity(): number {
  const [density, setDensity] = useState(window.devicePixelRatio);
  useEffect(() => {
    const query = window.matchMedia(`(resolution: ${density}dppx)`);
    const update = () => setDensity(window.devicePixelRatio);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [density]);
  return density;
}

function PdfViewer({ filename }: { filename: string }) {
  const text = useT().pdfViewer;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<{ doc: PDFDocumentProxy; first: Size } | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fitWidth, setFitWidth] = useState(0);
  const [current, setCurrent] = useState(1);
  const density = usePixelDensity();

  useEffect(() => {
    scrollRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void window.api.closeCurrentWindow();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let task: ReturnType<typeof loadPdf> | undefined;
    (async () => {
      try {
        const data = await window.api.attachments.read(filename);
        if (cancelled) return;
        task = loadPdf(data);
        const doc = await task.promise;
        const { width, height } = (await doc.getPage(1)).getViewport({ scale: 1 });
        if (!cancelled) setPdf({ doc, first: { width, height } });
      } catch (err) {
        if (cancelled) return;
        console.warn('PDF load failed:', err);
        setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [filename]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const observer = new ResizeObserver(() => setFitWidth(Math.max(200, scroller.clientWidth - 48)));
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  const width = Math.round(fitWidth * zoom);
  // 倍率やウィンドウ幅が変わっても、見ていた位置を保つ
  const previousWidth = useRef(0);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller && previousWidth.current && width) {
      const ratio = width / previousWidth.current;
      const { clientWidth, clientHeight } = scroller;
      scroller.scrollTop = (scroller.scrollTop + clientHeight / 2) * ratio - clientHeight / 2;
      scroller.scrollLeft = (scroller.scrollLeft + clientWidth / 2) * ratio - clientWidth / 2;
    }
    previousWidth.current = width;
  }, [width]);

  const updateCurrent = () => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const middle = scroller.scrollTop + scroller.clientHeight / 2;
    const pages = scroller.querySelectorAll<HTMLElement>('.pdf-viewer__page');
    let page = 1;
    pages.forEach((element, index) => {
      if (element.offsetTop <= middle) page = index + 1;
    });
    setCurrent(page);
  };

  const index = ZOOMS.indexOf(zoom);
  return (
    <div className="pdf-viewer">
      <div className="pdf-viewer__header">
        {pdf && (
          <>
            <span className="pdf-viewer__count">{current} / {pdf.doc.numPages}</span>
            <span className="pdf-viewer__zoom">
              <button type="button" disabled={index === 0} onClick={() => setZoom(ZOOMS[index - 1])} title={text.zoomOut} aria-label={text.zoomOut}>−</button>
              <button type="button" onClick={() => setZoom(1)} title={text.fitWidth}>{Math.round(zoom * 100)}%</button>
              <button type="button" disabled={index === ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[index + 1])} title={text.zoomIn} aria-label={text.zoomIn}>+</button>
            </span>
          </>
        )}
        <button
          type="button"
          className="pdf-viewer__external"
          onClick={() => {
            void window.api.attachments.open(filename).catch((err: Error) => window.alert(err.message));
          }}
        >
          {text.openExternal}
        </button>
      </div>
      <div className="pdf-viewer__scroll" ref={scrollRef} tabIndex={0} onScroll={updateCurrent}>
        {pdf && width > 0
          ? Array.from({ length: pdf.doc.numPages }, (_, i) => (
              <PdfPage key={i} doc={pdf.doc} number={i + 1} width={width} density={density} initial={pdf.first} />
            ))
          : <p className="pdf-viewer__message" role="status">{failed ? text.failed : text.loading}</p>}
      </div>
    </div>
  );
}

/** 添付された PDF を表示する専用ウィンドウ。 */
export default function PdfWindow({ query }: { query: string }) {
  const params = new URLSearchParams(query);
  const title = params.get('title') || 'PDF';
  const [settings, setSettings] = useState<AppSettings | null>(null);

  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(() => {
    const load = async () => {
      const next = parseSettings(await window.api.settings.getAll());
      applyTheme(next.theme);
      setSettings(next);
    };
    void load();
    return window.api.onSettingsChanged(() => void load());
  }, []);

  return settings && (
    <LocaleProvider language={settings.language}>
      <PdfViewer filename={params.get('filename') ?? ''} />
    </LocaleProvider>
  );
}
