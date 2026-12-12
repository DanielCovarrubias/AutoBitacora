import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
}

/**
 * Reconstruye líneas legibles agrupando los elementos de texto por coordenada Y
 * para preservar filas tabulares ("Cliente / Cuenta: ENERGAS", "Duración Efectiva: 02:30:00").
 */
function reconstructPageLines(items: unknown[]): string {
  const positioned: PositionedTextItem[] = [];

  for (const raw of items) {
    if (
      raw &&
      typeof raw === 'object' &&
      'str' in raw &&
      'transform' in raw &&
      Array.isArray((raw as { transform: unknown[] }).transform)
    ) {
      const str = String((raw as { str: string }).str || '').trim();
      if (!str) continue;
      const transform = (raw as { transform: number[] }).transform;
      positioned.push({
        str,
        x: Number(transform[4]) || 0,
        y: Number(transform[5]) || 0,
      });
    }
  }

  if (positioned.length === 0) return '';

  // Ordenar de arriba hacia abajo (Y descendente) y de izquierda a derecha (X ascendente)
  positioned.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  const rows: PositionedTextItem[][] = [];
  for (const item of positioned) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].y - item.y) <= 3.5) {
      lastRow.push(item);
    } else {
      rows.push([item]);
    }
  }

  const cleanLines = rows
    .map((row) => {
      row.sort((a, b) => a.x - b.x);
      return row
        .map((cell) => cell.str)
        .join(' ')
        .replace(/\s*\|\s*/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
    })
    .filter((line) => line.length > 0);

  return cleanLines.join('\n');
}

/**
 * Extrae el texto seleccionable completo de un archivo PDF en el navegador
 * limpiando saltos de línea excesivos y preservando pares clave-valor de tablas.
 */
export async function extractTextFromPdfFile(file: File): Promise<string> {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      useSystemFonts: true,
    });
    const pdfDoc = await loadingTask.promise;
    const pagesText: string[] = [];

    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const pageText = reconstructPageLines(textContent.items);
      if (pageText) {
        pagesText.push(pageText);
      }
    }

    await loadingTask.destroy();
    return pagesText
      .join('\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch (err) {
    console.warn('No se pudo extraer texto PDF en cliente, el servidor procesará el binario:', err);
    return '';
  }
}
