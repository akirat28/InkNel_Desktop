import * as pdfjsLib from 'pdfjs-dist';
// Vite の `?url` インポートで worker のバンドル URL を取得
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

class CMapReader {
  async fetch({ name }: { name: string }) {
    return { cMapData: await window.api.attachments.readPdfAsset('cmaps', `${name}.bcmap`), isCompressed: true };
  }
}

class StandardFontReader {
  fetch({ filename }: { filename: string }) {
    return window.api.attachments.readPdfAsset('standard_fonts', filename);
  }
}

/** PDF を開く。`data` の中身は pdf.js の worker へ移るので、呼び出し後は使えない。 */
export function loadPdf(data: Uint8Array): pdfjsLib.PDFDocumentLoadingTask {
  return pdfjsLib.getDocument({
    data,
    CMapReaderFactory: CMapReader,
    StandardFontDataFactory: StandardFontReader,
    useWorkerFetch: false,
    isEvalSupported: false,
  });
}
