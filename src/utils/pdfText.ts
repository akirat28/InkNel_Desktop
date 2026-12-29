import { loadPdf } from './pdfDocument';

interface PdfTextItem {
  str?: string;
}

export async function extractPdfText(pdfData: ArrayBuffer): Promise<string> {
  const doc = await loadPdf(new Uint8Array(pdfData)).promise;
  try {
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => (typeof (item as PdfTextItem).str === 'string' ? (item as PdfTextItem).str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) pages.push(`--- page ${pageNumber} ---\n${text}`);
    }
    return pages.join('\n\n');
  } finally {
    await doc.destroy();
  }
}
