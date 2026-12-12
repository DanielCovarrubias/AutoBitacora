import { createWorker } from 'tesseract.js';

/**
 * Preprocesa una imagen (captura de pantalla de chat o tablero Zoho Sprints) en un canvas
 * para mejorar la precisión del OCR:
 * - Escala imágenes pequeñas (< 1400px) para que el texto de interfaz sea nítido.
 * - Detecta capturas en modo oscuro (luminancia promedio baja) y las invierte a texto oscuro sobre fondo claro.
 * - Aplica escala de grises con ligero aumento de contraste.
 */
async function preprocessImageForOcr(dataUrl: string): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const origW = img.naturalWidth || img.width;
        const origH = img.naturalHeight || img.height;
        if (!origW || !origH) {
          resolve(dataUrl);
          return;
        }

        // Escalar suavemente capturas pequeñas para mejorar lectura de fuentes de 11-13px
        let scale = 1;
        if (origW < 1400) {
          scale = Math.min(2, 1600 / origW);
        }

        const width = Math.round(origW * scale);
        const height = Math.round(origH * scale);

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(dataUrl);
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        const imageData = ctx.getImageData(0, 0, width, height);
        const data = imageData.data;

        // Calcular luminancia media para detectar modo oscuro
        let lumSum = 0;
        const pixelCount = data.length / 4;
        const sampleStep = Math.max(1, Math.floor(pixelCount / 15000));
        let sampled = 0;
        for (let p = 0; p < pixelCount; p += sampleStep) {
          const i = p * 4;
          lumSum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          sampled++;
        }
        const avgLum = sampled > 0 ? lumSum / sampled : 200;
        const isDarkTheme = avgLum < 115;

        // Escala de grises + contraste moderado (+ inversión si es modo oscuro)
        const contrast = 1.28;
        const intercept = 128 * (1 - contrast);

        for (let i = 0; i < data.length; i += 4) {
          let gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (isDarkTheme) {
            gray = 255 - gray;
          }
          const adj = Math.max(0, Math.min(255, gray * contrast + intercept));
          data[i] = adj;
          data[i + 1] = adj;
          data[i + 2] = adj;
        }

        ctx.putImageData(imageData, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Extrae texto de una imagen en base64 utilizando Tesseract.js (español + inglés: 'spa+eng').
 * Se ejecuta en el navegador cuando opera el analizador local de respaldo.
 */
export async function extractTextFromImageBase64(
  base64: string,
  mimeType: string = 'image/png',
  onProgress?: (progress: number) => void
): Promise<string> {
  if (!base64) return '';

  const dataUrl = base64.startsWith('data:')
    ? base64
    : `data:${mimeType || 'image/png'};base64,${base64}`;

  const preparedImage = await preprocessImageForOcr(dataUrl);

  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  try {
    worker = await createWorker(['spa', 'eng'], 1, {
      logger: (m) => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number' && onProgress) {
          onProgress(Math.round(m.progress * 100));
        }
      },
    });

    const { data } = await worker.recognize(preparedImage);
    const rawText = (data?.text || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return rawText;
  } catch (err) {
    console.warn('Error ejecutando OCR en el navegador con tesseract.js:', err);
    return '';
  } finally {
    if (worker) {
      await worker.terminate().catch(() => {});
    }
  }
}
