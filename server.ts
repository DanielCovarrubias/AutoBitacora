import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';
import zlib from 'node:zlib';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Extrae texto legible de un archivo DOCX comprimido en base64 sin dependencias externas.
 * Inspecciona el archivo ZIP interno en busca de word/document.xml y descomprime los párrafos.
 */
function tryExtractTextFromDocxBase64(base64: string): string {
  try {
    const buf = Buffer.from(base64, 'base64');
    const filename = Buffer.from('word/document.xml');
    const idx = buf.indexOf(filename);
    if (idx !== -1) {
      const headerIdx = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), idx);
      if (headerIdx !== -1) {
        const compressionMethod = buf.readUInt16LE(headerIdx + 8);
        const compressedSize = buf.readUInt32LE(headerIdx + 18);
        const fileNameLength = buf.readUInt16LE(headerIdx + 26);
        const extraFieldLength = buf.readUInt16LE(headerIdx + 28);
        const dataStart = headerIdx + 30 + fileNameLength + extraFieldLength;

        let xmlContent = '';
        if (compressionMethod === 0) {
          xmlContent = buf.subarray(dataStart, dataStart + compressedSize).toString('utf-8');
        } else if (compressionMethod === 8) {
          const compressedData = buf.subarray(dataStart, dataStart + compressedSize);
          const decompressed = zlib.inflateRawSync(compressedData);
          xmlContent = decompressed.toString('utf-8');
        }

        if (xmlContent) {
          return xmlContent
            .replace(/<\/w:p>/gi, '\n\n')
            .replace(/<w:tab\/>/gi, '\t')
            .replace(/<[^>]+>/g, '')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&amp;/g, '&')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .replace(/\n{3,}/g, '\n\n')
            .trim();
        }
      }
    }
  } catch (err) {
    console.warn('No se pudo extraer texto plano del buffer DOCX:', err);
  }
  return '';
}

/**
 * Extrae el texto seleccionable completo de un PDF en base64 en el servidor usando pdfjs-dist (legacy Node build),
 * reconstruyendo filas tabulares por coordenada Y para preservar pares clave-valor ("Cliente / Cuenta: ENERGAS").
 */
async function tryExtractTextFromPdfBase64(base64: string): Promise<string> {
  try {
    const buf = Buffer.from(base64, 'base64');
    const pdfjsLib: any = await import('pdfjs-dist/legacy/build/pdf.mjs');

    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buf),
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
    });

    const pdfDoc = await loadingTask.promise;
    const pagesText: string[] = [];

    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const positioned: Array<{ str: string; x: number; y: number }> = [];

      for (const raw of textContent.items || []) {
        if (raw && typeof raw === 'object' && 'str' in raw && Array.isArray((raw as any).transform)) {
          const str = String((raw as any).str || '').trim();
          if (!str) continue;
          const t = (raw as any).transform;
          positioned.push({
            str,
            x: Number(t[4]) || 0,
            y: Number(t[5]) || 0,
          });
        }
      }

      if (positioned.length === 0) continue;

      positioned.sort((a, b) => {
        if (Math.abs(b.y - a.y) > 3.5) return b.y - a.y;
        return a.x - b.x;
      });

      const rows: Array<Array<{ str: string; x: number; y: number }>> = [];
      for (const item of positioned) {
        const lastRow = rows[rows.length - 1];
        if (lastRow && Math.abs(lastRow[0].y - item.y) <= 3.5) {
          lastRow.push(item);
        } else {
          rows.push([item]);
        }
      }

      const pageLines = rows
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

      if (pageLines.length > 0) {
        pagesText.push(pageLines.join('\n'));
      }
    }

    await loadingTask.destroy();
    return pagesText
      .join('\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch (err) {
    console.warn('Error extrayendo texto del PDF en servidor con pdfjs-dist:', err);
    return '';
  }
}

/**
 * Extrae texto de una imagen (.png, .jpg, .jpeg) en base64 en el servidor usando Tesseract.js (spa+eng)
 * cuando el cliente no envió texto OCR y no hay Gemini API Key disponible.
 */
async function tryExtractTextFromImageBase64(base64: string): Promise<string> {
  let worker: any = null;
  try {
    const buf = Buffer.from(base64, 'base64');
    const tesseract: any = await import('tesseract.js');
    const createWorkerFn = tesseract.createWorker || tesseract.default?.createWorker;
    if (!createWorkerFn) return '';

    worker = await createWorkerFn(['spa', 'eng']);
    const result = await worker.recognize(buf);
    const rawText = String(result?.data?.text || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return rawText;
  } catch (err) {
    console.warn('Error ejecutando OCR en servidor con tesseract.js:', err);
    return '';
  } finally {
    if (worker) {
      await worker.terminate().catch(() => {});
    }
  }
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '50mb' }));

// Inicialización de Google GenAI en el servidor
const apiKey = process.env.GEMINI_API_KEY;
let ai: GoogleGenAI | null = null;
if (apiKey) {
  ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/**
 * PROTOCOLO UNIVERSAL DE RESOLUCIÓN TEMPORAL (Minado de Procesos e Inferencia Temporal)
 *
 * PRIORIDAD 1: Intervalo por Envolvente Temporal (Inicio y Fin del Hilo/Sesión)
 *   Resta matemática: Duración = Timestamp_Fin - Timestamp_Inicio
 *   (Ejemplo: 09:10 a 11:48 = 2 horas y 38 minutos -> "02:38:00")
 *   Consolida todo el hilo de mensajes o intercambio en UNA SOLA actividad.
 *
 * PRIORIDAD 2: Declaración Explícita de Tiempo en el Texto
 *   Toma directamente horas/minutos declarados ("se dedicaron 45 minutos", "3 horas con el DBA").
 *
 * PRIORIDAD 3: Atención Atómica Sin Marca de Cierre (Fallback Conservador)
 *   Infiere una duración operativa estándar conservadora (15 a 30 minutos).
 *
 * REGLA 4: Transparencia y No Alucinación
 *   Registra estrictamente el cálculo matemático real. CERO forzado a 8 horas.
 */
interface TemporalResolutionResult {
  durationSec: number;
  timeFormatted: string;
  hoursDecimal: number;
  method: 'envolvente_temporal' | 'tiempo_declarado' | 'accion_atomica';
}

function formatSecToTemporalResult(
  durationSec: number,
  method: TemporalResolutionResult['method']
): TemporalResolutionResult {
  const safeSec = Math.max(0, Math.round(durationSec));
  const h = Math.floor(safeSec / 3600);
  const m = Math.floor((safeSec % 3600) / 60);
  const s = safeSec % 60;
  return {
    durationSec: safeSec,
    timeFormatted: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
    hoursDecimal: Number((safeSec / 3600).toFixed(4)),
    method,
  };
}

function parseSpanishNumberToken(token: string): number {
  const norm = token
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(',', '.');
  const wordMap: Record<string, number> = {
    un: 1,
    una: 1,
    uno: 1,
    dos: 2,
    tres: 3,
    cuatro: 4,
    cinco: 5,
    seis: 6,
    siete: 7,
    ocho: 8,
    nueve: 9,
    diez: 10,
  };
  if (norm in wordMap) return wordMap[norm];
  const parsed = parseFloat(norm);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Comprueba si un texto contiene alguna referencia temporal explícita (rango, timestamps o duración).
 */
function hasExplicitTemporalReference(text: string): boolean {
  if (/\b\d{1,2}:\d{2}\b/.test(text)) return true;
  if (/\b(?:media\s+hora|hora\s+y\s+media|hora\s+y\s+(?:un\s+)?cuarto|tres\s+cuartos\s+de\s+hora|un\s+cuarto\s+de\s+hora)\b/i.test(text)) {
    return true;
  }
  if (
    /\b(?:\d+(?:[.,]\d+)?|una?|dos|tres|cuatro|cinco|seis|siete|ocho)\s*(?:hrs?\.?|horas?|mins?\.?|minutos?)\b/i.test(
      text
    )
  ) {
    return true;
  }
  // Duraciones compactas de tablero: "3h 30m", "2h", "30m"
  if (/(?<![a-zA-Z0-9_-])\d+\s*h(?:\s*\d{1,2}\s*m?)?\b/i.test(text)) {
    return true;
  }
  if (/(?<![a-zA-Z0-9_.-])\d{1,3}\s*m(?![a-zA-Z0-9])/i.test(text)) {
    return true;
  }
  return false;
}

/**
 * Resuelve únicamente declaraciones explícitas de duración en el texto
 * (fracciones en español, formato compacto de tableros "3h 30m" / "30m", horas o minutos).
 * Retorna null si no existe duración declarada explícitamente.
 */
function resolveExplicitNarratedDuration(text: string): TemporalResolutionResult | null {
  const normalizedForTime = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  // 2A. Duraciones compuestas fraccionadas: "3 horas y media", "1 hora y media", "una hora y media", "hora y media"
  const hourAndHalfWithNum = normalizedForTime.match(
    /\b(\d+|una?|dos|tres|cuatro|cinco|seis|siete|ocho)\s*(?:hrs?\.?|horas?|h\b)\s*(?:y\s+)?media\b/i
  );
  if (hourAndHalfWithNum) {
    const baseHours = parseSpanishNumberToken(hourAndHalfWithNum[1]);
    if (baseHours > 0) {
      return formatSecToTemporalResult(Math.round((baseHours + 0.5) * 3600), 'tiempo_declarado');
    }
  }

  if (/\bhora\s+y\s+media\b/i.test(normalizedForTime)) {
    return formatSecToTemporalResult(Math.round(1.5 * 3600), 'tiempo_declarado');
  }

  // 2B. "1 hora y tres cuartos", "2 horas y tres cuartos"
  const hourAndThreeQuarters = normalizedForTime.match(
    /\b(\d+|una?|dos|tres|cuatro|cinco|seis|siete|ocho)\s*(?:hrs?\.?|horas?|h\b)\s*(?:y\s+)?tres\s+cuartos\b/i
  );
  if (hourAndThreeQuarters) {
    const baseHours = parseSpanishNumberToken(hourAndThreeQuarters[1]);
    if (baseHours > 0) {
      return formatSecToTemporalResult(Math.round((baseHours + 0.75) * 3600), 'tiempo_declarado');
    }
  }

  // 2C. "1 hora y cuarto", "2 horas y cuarto", "hora y cuarto", "una hora y un cuarto"
  const hourAndQuarterWithNum = normalizedForTime.match(
    /\b(\d+|una?|dos|tres|cuatro|cinco|seis|siete|ocho)\s*(?:hrs?\.?|horas?|h\b)\s*(?:y\s+)?(?:un\s+)?cuarto\b/i
  );
  if (hourAndQuarterWithNum) {
    const baseHours = parseSpanishNumberToken(hourAndQuarterWithNum[1]);
    if (baseHours > 0) {
      return formatSecToTemporalResult(Math.round((baseHours + 0.25) * 3600), 'tiempo_declarado');
    }
  }

  if (/\bhora\s+y\s+(?:un\s+)?cuarto\b/i.test(normalizedForTime)) {
    return formatSecToTemporalResult(Math.round(1.25 * 3600), 'tiempo_declarado');
  }

  // 2D. Horas + minutos explícitos o compactos de tablero: "3h 30m", "1h 30m", "2h 30m", "1 hora y 20 minutos", "1 hr 45 min"
  const explicitHourAndMin = normalizedForTime.match(
    /(?<![a-zA-Z0-9_-])(\d+|una?|dos|tres|cuatro|cinco|seis|siete|ocho)\s*(?:hrs?\.?|horas?|h)\s*(?:y\s+|con\s+)?(\d{1,2})\s*(?:mins?\.?|minutos?|m(?![a-zA-Z0-9]))/i
  );
  if (explicitHourAndMin) {
    const hours = parseSpanishNumberToken(explicitHourAndMin[1]);
    const mins = parseInt(explicitHourAndMin[2], 10) || 0;
    if (hours > 0 || mins > 0) {
      return formatSecToTemporalResult(Math.round(hours * 3600 + mins * 60), 'tiempo_declarado');
    }
  }

  // 2E. Fracciones independientes de hora: "tres cuartos de hora", "media hora", "un cuarto de hora"
  if (/\btres\s+cuartos\s+de\s+hora\b/i.test(normalizedForTime)) {
    return formatSecToTemporalResult(45 * 60, 'tiempo_declarado');
  }
  if (/\bmedia\s+hora\b/i.test(normalizedForTime)) {
    return formatSecToTemporalResult(30 * 60, 'tiempo_declarado');
  }
  if (/\bun\s+cuarto\s+de\s+hora\b/i.test(normalizedForTime)) {
    return formatSecToTemporalResult(15 * 60, 'tiempo_declarado');
  }

  // 2F. Horas decimales o enteras (dígitos o palabras): "3 horas", "1.5 hrs", "2,5 horas", "una hora", "3h"
  const explicitHoursRegex =
    /(?<![a-zA-Z0-9_-])(\d+(?:[.,]\d+)?|una|dos|tres|cuatro|cinco|seis|siete|ocho)\s*(?:hrs?\.?|horas?|h(?![a-zA-Z0-9]))/i;
  const hExplicit = normalizedForTime.match(explicitHoursRegex);
  if (hExplicit) {
    const hours = parseSpanishNumberToken(hExplicit[1]);
    if (hours > 0 && hours <= 16) {
      return formatSecToTemporalResult(Math.round(hours * 3600), 'tiempo_declarado');
    }
  }

  // 2G. Minutos independientes o formato compacto de tablero: "45 minutos", "30 mins", "20 min", "30m"
  const explicitMinRegex = /(?<![a-zA-Z0-9_.-])(\d{1,3})\s*(?:mins?\.?|minutos?|m(?![a-zA-Z0-9]))/i;
  const mExplicit = normalizedForTime.match(explicitMinRegex);
  if (mExplicit && parseInt(mExplicit[1], 10) > 0) {
    const mins = parseInt(mExplicit[1], 10);
    if (mins >= 5 && mins <= 600) {
      return formatSecToTemporalResult(mins * 60, 'tiempo_declarado');
    }
  }

  return null;
}

function resolveActivityDurationUniversal(text: string): TemporalResolutionResult {
  // =========================================================================
  // PRIORIDAD 1A: RANGO HORARIO EXPLÍCITO DE TRABAJO (ej. "de 09:00 a 10:30", "12:00 - 14:30")
  // =========================================================================
  const directRangeRegex =
    /(?:\bde\s+(?:las?\s+)?)?(\b\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?\s*(?:-|–|—|\ba\s+(?:las?\s+)?|\bal\b|\bto\b|\bhasta\s+(?:las?\s+)?)\s*(\b\d{1,2})(?::(\d{2})(?::\d{2})?)?\s*(am|pm)?(?!\s*(?:hrs?|horas?|mins?|minutos?))/i;
  const directMatch = text.match(directRangeRegex);
  if (directMatch) {
    let h1 = parseInt(directMatch[1], 10);
    const m1 = parseInt(directMatch[2], 10);
    const ampm1 = directMatch[3]?.toLowerCase();
    let h2 = parseInt(directMatch[4], 10);
    const m2 = directMatch[5] ? parseInt(directMatch[5], 10) : 0;
    const ampm2 = directMatch[6]?.toLowerCase();

    if (ampm1 === 'pm' && h1 < 12) h1 += 12;
    if (ampm1 === 'am' && h1 === 12) h1 = 0;
    if (ampm2 === 'pm' && h2 < 12) h2 += 12;
    if (ampm2 === 'am' && h2 === 12) h2 = 0;

    if (h2 < h1 && h1 >= 8 && h2 < 12) {
      h2 += 12;
    }

    const sec1 = h1 * 3600 + m1 * 60;
    const sec2 = h2 * 3600 + m2 * 60;
    const diffSec = sec2 - sec1;

    if (diffSec > 0 && diffSec <= 14 * 3600) {
      return formatSecToTemporalResult(diffSec, 'envolvente_temporal');
    }
  }

  // Caso 1A-bis: Rango donde la hora inicial no lleva minutos pero la final sí (ej. "de 9 a 10:30")
  const partialStartRangeRegex =
    /\bde\s+(?:las?\s+)?(\d{1,2})\s*(am|pm)?\s*(?:a\s+(?:las?\s+)?|hasta\s+(?:las?\s+)?|-|–)\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i;
  const partialStartMatch = text.match(partialStartRangeRegex);
  if (partialStartMatch) {
    let h1 = parseInt(partialStartMatch[1], 10);
    const ampm1 = partialStartMatch[2]?.toLowerCase();
    let h2 = parseInt(partialStartMatch[3], 10);
    const m2 = parseInt(partialStartMatch[4], 10);
    const ampm2 = partialStartMatch[5]?.toLowerCase();

    if (ampm1 === 'pm' && h1 < 12) h1 += 12;
    if (ampm1 === 'am' && h1 === 12) h1 = 0;
    if (ampm2 === 'pm' && h2 < 12) h2 += 12;
    if (ampm2 === 'am' && h2 === 12) h2 = 0;
    if (h2 < h1 && h1 >= 8 && h2 < 12) h2 += 12;

    const diffSec = h2 * 3600 + m2 * 60 - h1 * 3600;
    if (diffSec > 0 && diffSec <= 14 * 3600) {
      return formatSecToTemporalResult(diffSec, 'envolvente_temporal');
    }
  }

  // =========================================================================
  // PRIORIDAD 2 (PRECEDENCIA SOBRE HORAS DE ENVÍO DE CHAT):
  // DECLARACIÓN EXPLÍCITA DE TIEMPO NARRADO O COMPACTO DE TABLERO
  // Distingue horas de envío de chat ("11:38", "11:40", "11:41") de duraciones
  // narradas reales ("Estuve como 3 horas y media..." -> 03:30:00, "3h 30m" -> 03:30:00).
  // =========================================================================
  const narrated = resolveExplicitNarratedDuration(text);
  if (narrated) {
    return narrated;
  }

  // =========================================================================
  // PRIORIDAD 1B: ENVOLVENTE CRONOLÓGICA DE HILOS DE TRABAJO (Timestamp_Fin - Timestamp_Inicio)
  // Solo aplica cuando no hubo duración narrada explícita y el hilo abarca >= 10 minutos.
  // =========================================================================
  const timestampRegex = /(?:\[|\()?\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?(?:\]|\))?/gi;
  const timestamps: Array<{ secondsOfDay: number; raw: string }> = [];
  let tsMatch: RegExpExecArray | null;

  while ((tsMatch = timestampRegex.exec(text)) !== null) {
    let hh = parseInt(tsMatch[1], 10);
    const mm = parseInt(tsMatch[2], 10);
    const ampm = tsMatch[3]?.toLowerCase();

    if (hh > 23 || mm > 59) continue;
    if (ampm === 'pm' && hh < 12) hh += 12;
    if (ampm === 'am' && hh === 12) hh = 0;

    timestamps.push({
      secondsOfDay: hh * 3600 + mm * 60,
      raw: tsMatch[0],
    });
  }

  if (timestamps.length >= 2) {
    const firstSec = timestamps[0].secondsOfDay;
    let lastSec = timestamps[timestamps.length - 1].secondsOfDay;

    if (lastSec < firstSec && firstSec >= 8 * 3600 && lastSec < 12 * 3600) {
      lastSec += 12 * 3600;
    }

    const envelopeSec = lastSec - firstSec;
    if (envelopeSec >= 10 * 60 && envelopeSec <= 14 * 3600) {
      return formatSecToTemporalResult(envelopeSec, 'envolvente_temporal');
    }
  }

  // =========================================================================
  // PRIORIDAD 3: ATENCIÓN ATÓMICA SIN MARCA DE CIERRE (FALLBACK CONSERVADOR)
  // =========================================================================
  const lower = text.toLowerCase();
  let fallbackSec = 1800; // 30 minutos conservador por defecto

  if (
    lower.includes('visto bueno') ||
    lower.includes('vobo') ||
    lower.includes('aprob') ||
    lower.includes('pase express') ||
    lower.includes('check') ||
    lower.includes('merge rapido') ||
    lower.includes('confirmac')
  ) {
    fallbackSec = 900; // 15 minutos para acciones atómicas de visto bueno / confirmación
  } else if (
    lower.includes('standup') ||
    lower.includes('daily') ||
    lower.includes('sincroniz') ||
    lower.includes('reunion corta') ||
    lower.includes('llamada breve')
  ) {
    fallbackSec = 1800; // 30 minutos
  }

  return formatSecToTemporalResult(fallbackSec, 'accion_atomica');
}

function stripAccentsLower(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Elimina prefijos internos de envoltura de archivos o fuentes agregados por el servidor
 * (ej. "--- Archivo: notas.txt ---", "[Documento Word ...]:", "[Notas]:").
 */
function stripInternalWrapperLines(text: string): string {
  return text
    .replace(/^\s*-{2,}\s*(?:Archivo(?:\s+adjunto)?|Documento\s+(?:Word|PDF)|Captura\s*\/\s*Imagen)\s*:[^\r\n]*-{2,}\s*$/gim, '')
    .replace(/^\s*\[(?:Notas|Zoho\s+Cliq|Archivo\s+[^\]]+|Documento\s+(?:Word|PDF)\s+[^\]]+|Captura\s*\/\s*Imagen\s+[^\]]+)\]\s*:?\s*$/gim, '')
    .trim();
}

const UI_CHROME_STOPWORDS = new Set([
  'zoho', 'sprints', 'cliq', 'jira', 'trello', 'asana', 'tablero', 'backlog', 'sprint',
  'cronograma', 'epicas', 'epica', 'reportes', 'reporte', 'informes', 'panel', 'dashboard',
  'proyectos', 'proyecto', 'elementos', 'elemento', 'usuarios', 'configuracion', 'ajustes',
  'buscar', 'filtros', 'filtro', 'filtrar', 'agrupar', 'nuevo', 'crear', 'vista', 'lista',
  'kanban', 'timeline', 'estado', 'estatus', 'prioridad', 'responsable', 'asignado',
  'duracion', 'tiempo', 'estimacion', 'horas', 'puntos', 'fecha', 'inicio', 'fin', 'tarea',
  'tareas', 'titulo', 'completada', 'completado', 'completadas', 'progreso', 'curso',
  'pendiente', 'hacer', 'abierto', 'cerrado', 'resuelto', 'bloqueado', 'alta', 'media',
  'baja', 'critica', 'urgente', 'normal', 'done', 'progress', 'todo', 'high', 'medium', 'low',
  'hoy', 'ayer', 'todos', 'todas', 'activo', 'activa', 'ver', 'editar', 'archivo', 'historial',
  'marcadores', 'ventana', 'ayuda', 'enviar', 'adjuntar', 'escribir', 'mensaje', 'canal',
  'canales', 'mensajes', 'directos', 'hilos', 'notificaciones', 'perfil', 'salir', 'menu',
  'de', 'del', 'la', 'las', 'el', 'los', 'en', 'por', 'con', 'para', 'y', 'o', 'a', 'al', 'un', 'una',
]);

const NON_TICKET_PREFIXES = new Set([
  'UTF', 'ISO', 'SHA', 'MD', 'TLS', 'SSL', 'HTTP', 'HTTPS', 'TCP', 'UDP', 'AES', 'RSA',
  'CSS', 'HTML', 'XML', 'JSON', 'SQL', 'API', 'URL', 'VPN', 'SSH', 'DNS', 'FTP', 'SFTP',
  'JWT', 'PDF', 'DOC', 'DOCX', 'PNG', 'JPG', 'JPEG', 'TXT', 'CSV', 'EXT', 'TEL', 'CEL',
  'CP', 'SA', 'CV', 'SAPI', 'SFP', 'ENR', 'AM', 'PM', 'HRS', 'MIN', 'SEG', 'NUM', 'NO',
  'DEL', 'LAS', 'LOS', 'CON', 'POR', 'SIN', 'UNA', 'UNO', 'DIA', 'MES', 'ANO',
  'ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC',
]);

const KNOWN_TECH_ACRONYMS = new Set([
  'SSL', 'TLS', 'SQL', 'HTML', 'HTTP', 'HTTPS', 'XML', 'CSV', 'PDF', 'DOCX', 'TXT',
  'PNG', 'JPG', 'JPEG', 'JSON', 'YAML', 'VPN', 'SSH', 'DNS', 'FTP', 'SFTP', 'JWT',
  'NPM', 'PHP', 'GRPC', 'SCRUM', 'SPRINT', 'SPRINTS', 'SYNC', 'CTRL', 'PROD', 'STG',
  'DEV', 'QA', 'PR', 'RFC', 'SDK', 'CLI', 'CDN', 'WAF', 'IAM', 'KMS', 'RDS', 'ECS',
  'EKS', 'GCP', 'AWS', 'CRM', 'ERP', 'POS', 'SPEI', 'CFDI', 'CLABE', 'CURP', 'URL',
  'API', 'DB', 'DBA', 'UI', 'UX', 'OCR', 'SACE', 'VOBO', 'TCP', 'UDP', 'LDAP', 'SSO',
  'MFA', 'OTP', 'SLA', 'KPI', 'REST', 'SOAP', 'CRUD', 'LOGS', 'HTTPS', 'GZIP', 'BZIP',
]);

/**
 * Normaliza cualquier identificador técnico (folio numérico de >= 3-4 dígitos o código alfanumérico PREFIJO-NUMERO)
 * eliminando prefijos redundantes y evitando duplicaciones internas o finales (ej. "XX-1234-1234" -> "XX-1234").
 */
function normalizeTicketReference(raw: string | undefined | null): string {
  if (!raw) return '0';
  let clean = String(raw)
    .trim()
    .replace(/^#+/, '')
    .replace(/^(?:TICKET|FOLIO|CASO|SOLICITUD|NO\.?|NUM\.?|ID\.?)\s*[:#-]?\s*(?=[A-Z]{2,6}[-_ ]\d)/i, '')
    .replace(/^(?:TICKET|NO\.?|NUM\.?|ID\.?)\s*[:#-]?\s*/i, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
    .toUpperCase();

  if (!clean || clean === '0' || clean === 'N/A' || clean === 'NA' || clean === 'NINGUNO' || clean === 'NONE') {
    return '0';
  }

  // Eliminar prefijo redundante FOLIO-FOLIO-1234 -> FOLIO-1234 o FOLIO-FS-7628 -> FS-7628
  clean = clean
    .replace(/^(?:FOLIO-)+([A-Z]{2,6}-\d{3,})$/i, '$1')
    .replace(/^(?:FOLIO-){2,}(\d{3,})$/i, 'FOLIO-$1');

  // Colapsar duplicaciones internas o finales: "XX-1234-1234" -> "XX-1234", "XX-1234-XX-1234" -> "XX-1234"
  clean = clean
    .replace(/^([A-Z]{2,6}-\d{2,})(?:-\1)+$/i, '$1')
    .replace(/^([A-Z]{2,6})-(\d{2,})(?:-\2)+$/i, '$1-$2')
    .replace(/^(\d{3,})(?:-\1)+$/i, '$1');

  const prefixCheck = clean.match(/^([A-Z]{2,6})-\d+$/);
  if (prefixCheck && NON_TICKET_PREFIXES.has(prefixCheck[1])) {
    return '0';
  }

  return clean || '0';
}

/**
 * Extrae el identificador técnico principal de cualquier texto usando patrones generales
 * (códigos alfanuméricos PREFIJO-NUMERO o folios/tickets numéricos de 3-4+ dígitos), sin prefijos hardcodeados.
 */
function extractPrimaryTicketRef(text: string): string {
  if (!text) return '0';

  // 1. Código alfanumérico estructurado general: PREFIJO-NUMERO (2-6 letras + guion/guion bajo + 3+ dígitos)
  const structuredRegex = /#?\b([A-Z]{2,6})[-_](\d{3,}(?:-\d{3,})?)\b/g;
  let m: RegExpExecArray | null;
  while ((m = structuredRegex.exec(text)) !== null) {
    const prefix = m[1].toUpperCase();
    if (NON_TICKET_PREFIXES.has(prefix)) continue;
    const normalized = normalizeTicketReference(`${prefix}-${m[2]}`);
    if (normalized !== '0') return normalized;
  }

  // 2. Identificador explícitamente etiquetado ("Folio 7628", "Ticket #9045", "Caso DEV 2190", "Incidencia INC-4108")
  const labeledMatch = text.match(
    /\b(?:folio|ticket|caso|solicitud|incidencia|reporte|requerimiento)\s*(?:#|no\.?|num\.?|id\.?)?\s*[:#-]?\s*([A-Z]{2,6}[-_ ]?\d{3,}(?:-\d{3,})?|\d{3,})\b/i
  );
  if (labeledMatch && labeledMatch[1]) {
    const candidate = labeledMatch[1].trim();
    if (/^\d{3,}$/.test(candidate)) {
      return normalizeTicketReference(`FOLIO-${candidate}`);
    }
    const normalized = normalizeTicketReference(candidate);
    if (normalized !== '0') return normalized;
  }

  // 3. Código con espacio tras contexto técnico ("hotfix DEV 2190", "#FS 7628")
  const spacedCodeMatch = text.match(/(?:#|\bhotfix\s+|\bpr\s+)([A-Z]{2,6})\s+(\d{3,})\b/i);
  if (spacedCodeMatch) {
    const prefix = spacedCodeMatch[1].toUpperCase();
    if (!NON_TICKET_PREFIXES.has(prefix)) {
      const normalized = normalizeTicketReference(`${prefix}-${spacedCodeMatch[2]}`);
      if (normalized !== '0') return normalized;
    }
  }

  // 4. Folio numérico precedido de numeral (#7628, #12345 de >= 4 dígitos)
  const hashNumericMatch = text.match(/(?:^|[\s(])#(\d{4,})\b/);
  if (hashNumericMatch && hashNumericMatch[1]) {
    return normalizeTicketReference(`FOLIO-${hashNumericMatch[1]}`);
  }

  return '0';
}

function hasTechnicalIdentifier(text: string): boolean {
  return extractPrimaryTicketRef(text) !== '0';
}

/**
 * Limpia códigos duplicados accidentales dentro de títulos o descripciones (ej. "XX-1234-1234" -> "XX-1234").
 */
function deduplicateTicketCodeInText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\b([A-Z]{2,6})-(\d{2,})(?:-\2)+\b/gi, '$1-$2')
    .replace(/\b([A-Z]{2,6}-\d{2,})\s*[-–—]?\s*\1\b/gi, '$1')
    .replace(/\bFolio\s+(?:FOLIO[- ])+(\d{3,})\b/gi, 'Folio $1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Heurística general para detectar URLs, dominios web o rutas de navegador en texto OCR
 * (excluyendo direcciones de correo electrónico válidas como "usuario@empresa.com").
 */
function containsWebUrlOrPath(text: string): boolean {
  // Enmascarar correos electrónicos para no confundir "De: soporte@cliente.com" con una barra de navegador
  const withoutEmails = text.replace(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g, ' ');

  if (/(?:https?:\/\/|ftp:\/\/|\bwww\.)/i.test(withoutEmails)) {
    return true;
  }

  // Dominio con TLD estándar en barra de direcciones o fragmento web
  if (/\b[a-z0-9][a-z0-9-]{1,}\.(?:com|net|org|io|app|dev|co|mx|es|gov|edu|cloud|ai|tech|biz|info)(?:[\/#?\s:]|$)/i.test(withoutEmails)) {
    return true;
  }

  // Ruta web con segmentos (/portal/..., /workspace/...) típica de barra de direcciones o breadcrumb web
  const hasSlashPath = /(?:^|[\s|])\/[a-z0-9_-]{2,}(?:\/[a-z0-9_#?&.%=-]*)+/i.test(withoutEmails) ||
    /(?:^|[\s|])\/[a-z0-9_-]{3,}[#?][a-z0-9_=&%-]*/i.test(withoutEmails);
  if (hasSlashPath) {
    const proseWords = withoutEmails
      .replace(/\/[a-z0-9_#?&.%=/@-]+/gi, ' ')
      .replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    // Descartar si es una barra de navegación/URL o carece de oración técnica real
    if (proseWords.length < 5) {
      return true;
    }
  }

  return false;
}

/**
 * Evalúa la calidad léxica de un fragmento para detectar basura de OCR:
 * > 30% de tokens de 1 solo carácter, símbolos aislados o combinaciones de consonantes sin estructura léxica.
 */
function hasLowLexicalQuality(text: string): boolean {
  const rawTokens = text.trim().split(/\s+/).filter(Boolean);
  if (rawTokens.length < 3) return false;

  const validSingleConnectors = new Set(['a', 'e', 'o', 'u', 'y']);
  let badTokens = 0;
  let evaluatedTokens = 0;
  let validWords = 0;

  for (const token of rawTokens) {
    // Excluir números limpios, horas (10:30), duraciones compactas (3h, 30m) e identificadores de ticket
    if (/^\d+(?:[.,:/-]\d+)*$/.test(token)) continue;
    if (/^\d{1,2}h$|^\d{1,3}m$/i.test(token)) continue;
    if (/^#?[A-Z]{2,6}-\d{3,}$/i.test(token)) {
      validWords++;
      evaluatedTokens++;
      continue;
    }

    evaluatedTokens++;
    const strippedPunct = token.replace(/^[.,;:()\[\]{}"'¿¡!?-]+|[.,;:()\[\]{}"'¿¡!?-]+$/g, '');
    const lowerStripped = strippedPunct.toLowerCase();

    // 1. Símbolo aislado o pura puntuación
    if (!strippedPunct || /^[^a-zA-ZáéíóúñÁÉÍÓÚÑ0-9]+$/.test(strippedPunct)) {
      badTokens++;
      continue;
    }

    // 2. Token de 1 solo carácter (salvo conectores comunes en español dentro de texto normal)
    if (strippedPunct.length === 1) {
      if (!validSingleConnectors.has(lowerStripped)) {
        badTokens++;
      } else {
        // Contar incluso conectores si no hay palabras reales suficientes
        badTokens += 0.5;
      }
      continue;
    }

    // 3. Mezcla corrupta de símbolos no lingüísticos dentro de un token
    if (/[^a-zA-ZáéíóúñÁÉÍÓÚÑ0-9.,:;()\-/#@&%+]/.test(token)) {
      badTokens++;
      continue;
    }

    // 4. Combinaciones de consonantes sin estructura de palabra en español/inglés
    const alphaOnly = strippedPunct.replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ]/g, '');
    if (alphaOnly.length >= 4) {
      const upper = alphaOnly.toUpperCase();
      const hasVowel = /[aeiouáéíóúüAEIOUÁÉÍÓÚÜyY]/.test(alphaOnly);
      const hasExtremeConsonantRun = /[bcdfghjklmnpqrstvwxzñBCDFGHJKLMNPQRSTVWXZÑ]{5,}/.test(alphaOnly);
      if ((!hasVowel || hasExtremeConsonantRun) && !KNOWN_TECH_ACRONYMS.has(upper)) {
        badTokens++;
        continue;
      }
    }

    if (alphaOnly.length >= 3) {
      validWords++;
    }
  }

  if (evaluatedTokens < 3) return false;
  const badRatio = badTokens / evaluatedTokens;
  if (badRatio > 0.30 && !(hasTechnicalIdentifier(text) && validWords >= 3)) {
    return true;
  }

  return false;
}

/**
 * Detecta si una línea o bloque contiene artefactos visuales de OCR (URLs, escalas horarias,
 * tooltips flotantes de interfaz o baja calidad léxica).
 */
function isCorruptedOcrOrNoiseBlock(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length < 4) return true;

  // 1. URLs, dominios o rutas web
  if (containsWebUrlOrPath(trimmed)) {
    return true;
  }

  // 2. Escala horaria de cronograma / Gantt (3 o más horas tipo 08:00 09:00 ... en una línea sin prosa de tarea)
  const lines = trimmed.split(/\r?\n/);
  for (const line of lines) {
    const clockMatches = line.match(/\b\d{1,2}:\d{2}\b/g) || [];
    if (clockMatches.length >= 3) {
      const alphaWordsInLine = line
        .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
        .replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3);
      if (clockMatches.length >= 5 || alphaWordsInLine.length < 5) {
        return true;
      }
    }
  }

  const norm = stripAccentsLower(trimmed);

  // 3. Tooltips flotantes o fichas clave-valor de UI (excluyendo "Duración Efectiva:" de minutas y encabezados de correo)
  const withoutLeadingOcrNoise = norm
    .replace(/^[^a-z0-9]{0,8}(?:[a-z0-9]{1,2}[\s\-–—:|/.,]+){0,3}/i, '')
    .trim();
  if (
    /^(?:durac[il1][oe0]n(?!\s+efectiva)|duration|asignado\s+a|assigned\s+to|responsable|propietario|owner|estimacion|creado\s+por)\s*:/i.test(
      withoutLeadingOcrNoise
    )
  ) {
    return true;
  }
  if (/\b(?:asignado\s+a|assigned\s+to)\s*:/i.test(norm) && !/\b(?:reunion|minuta|objetivo|acuerdos)\b/i.test(norm)) {
    return true;
  }

  // 4. Baja calidad léxica (> 30% tokens de 1 carácter, símbolos aislados o clusters consonánticos inválidos)
  if (hasLowLexicalQuality(trimmed)) {
    return true;
  }

  return false;
}

/**
 * Detecta si una línea proveniente de OCR corresponde a ruido de interfaz de navegador,
 * barra superior, escala horaria, tooltips flotantes, menú de navegación o etiquetas puras de estado/prioridad.
 */
function isUiChromeOrMetadataLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length <= 2) return true;

  // Conservar encabezados estándar de correspondencia (De:, Para:, CC:, Asunto:, Fecha:, Seguimiento:)
  if (/^(?:de|from|para|to|cc|asunto|subject|enviado|sent|seguimiento|resoluci[oó]n|cierre)\s*:/i.test(trimmed)) {
    return false;
  }

  // 1. URLs, dominios web o rutas de navegador
  if (containsWebUrlOrPath(trimmed)) {
    return true;
  }

  // 2. Escala horaria de cronograma / Gantt (ej. "08:00 09:00 10:00 ... 18:00")
  const clockMatches = trimmed.match(/\b\d{1,2}:\d{2}\b/g) || [];
  if (clockMatches.length >= 3) {
    const alphaWordsInLine = trimmed
      .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
      .replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    if (clockMatches.length >= 5 || alphaWordsInLine.length < 5) {
      return true;
    }
  }

  const norm = stripAccentsLower(trimmed);

  // 3. Encabezados de días de la semana en cuadrícula de calendario
  const dayMatches = norm.match(/\b(?:lun|mar|mie|jue|vie|sab|dom|lunes|martes|miercoles|jueves|viernes|mon|tue|wed|thu|fri)\b/g) || [];
  if (dayMatches.length >= 3) {
    return true;
  }

  // 4. Tooltips flotantes / metadatos de interfaz (ANTES de evaluar duraciones para no emitir tooltips como actividad)
  const withoutOcrPrefix = norm
    .replace(/^[^a-z0-9]{0,8}(?:[a-z0-9]{1,2}[\s\-–—:|/.,]+){0,3}/i, '')
    .trim();
  if (
    /^(?:durac[il1][oe0]n(?!\s+efectiva)|duration|asignado\s+a|assigned\s+to|responsable|propietario|owner|estado|estatus|status|prioridad|priority|creado\s+por|estimacion|fecha\s+de\s+(?:inicio|fin)|inicio|fin)\s*:/i.test(
      withoutOcrPrefix
    )
  ) {
    return true;
  }
  if (/\b(?:asignado\s+a|assigned\s+to)\s*:/i.test(norm) && !/\b(?:reunion|minuta|objetivo|acuerdos)\b/i.test(norm)) {
    return true;
  }

  // 5. Barra de búsqueda o caja de entrada de mensajería
  if (/^(?:buscar\s+en\b|search\s+in\b|escribir\s+(?:un\s+)?mensaje|escribe\s+(?:un\s+)?mensaje|type\s+a\s+message|responder\s+en\s+hilo|agregar\s+comentario)/i.test(norm)) {
    return true;
  }

  // 6. Si contiene identificador técnico válido (código estructurado o folio), conservar la línea
  if (hasTechnicalIdentifier(trimmed)) {
    return false;
  }

  // 7. Si contiene duración explícita o compacta (y no era tooltip/escala horaria), conservarla
  if (resolveExplicitNarratedDuration(trimmed)) {
    return false;
  }

  // 8. Encabezado puro de canal de mensajería (ej. "#canal-soporte | 12 miembros")
  if (/^#[a-z0-9_-]{3,}(?:\s*[|·•-]\s*\d+\s*(?:miembros?|usuarios?|members?))?$/i.test(norm)) {
    return true;
  }

  // 9. Reloj puro del sistema operativo o marca horaria solitaria
  if (/^(?:\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?)$/i.test(norm)) {
    return true;
  }

  // 10. Listas de navegación o etiquetas puras de estado/UI sin verbos de acción ni folio/tiempo
  const alphaWords = norm
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !/^\d+$/.test(w));

  if (alphaWords.length === 0) return true;

  const uiMatches = alphaWords.filter((w) => UI_CHROME_STOPWORDS.has(w)).length;
  if (uiMatches === alphaWords.length) {
    return true;
  }
  if (alphaWords.length >= 3 && uiMatches / alphaWords.length >= 0.72) {
    return true;
  }

  // 11. Baja calidad léxica / basura OCR (> 30% tokens de 1 carácter, símbolos o clusters consonánticos)
  if (hasLowLexicalQuality(trimmed)) {
    return true;
  }

  return false;
}

/**
 * Elimina badges inline de tableros (Completada, Alta/Media/Baja, URLs, tooltips) para limpiar texto de tareas.
 */
function stripBoardUiMetadata(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    .replace(
      /\b(?:durac[il1][oóeé0]n(?!\s+efectiva)\s*:[^|\n]*|duration\s*:[^|\n]*|asignado\s+a\s*:[^|\n]*|assigned\s+to\s*:[^|\n]*|prioridad\s*:[^|\n]*|priority\s*:[^|\n]*|estado\s*:[^|\n]*|status\s*:[^|\n]*)/gi,
      ' '
    )
    .replace(
      /(?:^|\s|\|)(?:completad[ao]s?|en\s+progreso|en\s+curso|por\s+hacer|pendiente|en\s+revisi[oó]n|bloquead[ao]s?|done|completed|in\s+progress|to\s+do|in\s+review|blocked|alta|(?<!\by\s+)media(?!\s+hora\b)|baja|cr[ií]tica|high|medium|low|critical)(?=$|\s|\||[,.;:])/gi,
      ' '
    )
    .replace(/[|•▪▸►]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Detecta si un texto OCR proviene de un tablero o cronograma visual (ej. Zoho Sprints / Kanban).
 */
function isBoardOrScheduleText(text: string): boolean {
  const norm = stripAccentsLower(text);
  let boardSignals = 0;

  if (/\b(?:backlog|epicas|cronograma|tablero|kanban|board|timeline)\b/.test(norm)) boardSignals += 2;
  if (/\bsprint\s*(?:\d+|activo)?\b/.test(norm)) boardSignals++;
  if (/\b(?:completad[ao]|en\s+progreso|por\s+hacer|done|in\s+progress)\b/.test(norm)) boardSignals++;
  if (/\b(?:alta|media|baja|high|medium|low)\b/.test(norm) && /\b(?:completad[ao]|prioridad|sprint|tablero|folio)\b/.test(norm)) {
    boardSignals++;
  }

  const compactDurations = text.match(/(?<![a-zA-Z0-9_-])(?:\d+\s*h(?:\s*\d{1,2}\s*m)?|\d{1,3}\s*m)(?![a-zA-Z0-9])/gi) || [];
  if (compactDurations.length >= 2) boardSignals += 2;
  else if (compactDurations.length === 1) boardSignals += 1;

  const boardTickets = (text.match(/#?\b[A-Z]{2,6}[-_]\d{3,}\b/g) || []).filter(
    (code) => normalizeTicketReference(code) !== '0'
  );
  if (boardTickets.length >= 2) boardSignals += 2;

  return boardSignals >= 3;
}

/**
 * Extrae bloques limpios de tareas desde texto OCR de cronogramas / tableros visuales,
 * manejando tanto filas de una sola línea como tarjetas divididas en múltiples líneas.
 */
function extractBoardScheduleBlocks(rawText: string, clients: string[]): string[] {
  const cleanedRaw = stripInternalWrapperLines(rawText);
  const rawLines = cleanedRaw
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•▪▸►\s]+/, '').trim())
    .filter((l) => l.length > 0 && !isUiChromeOrMetadataLine(l));

  if (rawLines.length === 0) return [];

  const hasCompactOrExplicitDur = (l: string) => resolveExplicitNarratedDuration(l) !== null;
  const isDurationOrBadgeOnlyLine = (l: string) => {
    const stripped = stripBoardUiMetadata(l)
      .replace(/(?<![a-zA-Z0-9_-])\d+\s*h(?:\s*\d{1,2}\s*m?)?(?![a-zA-Z0-9])/gi, '')
      .replace(/(?<![a-zA-Z0-9_.-])\d{1,3}\s*(?:mins?\.?|minutos?|m)(?![a-zA-Z0-9])/gi, '')
      .replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ0-9]/g, '')
      .trim();
    return stripped.length < 4;
  };
  const isTicketOnlyLine = (l: string) => {
    const t = l.trim();
    return /^#?(?:[A-Z]{2,6}[-_ ]\d{3,}(?:-\d{3,})?|(?:FOLIO|TICKET)[-_ #]*\d{3,})\s*$/i.test(t) && hasTechnicalIdentifier(t);
  };

  const hasMeaningfulTaskText = (l: string) => {
    const cleaned = stripBoardUiMetadata(l)
      .replace(/(?<![a-zA-Z0-9_-])\d+\s*h(?:\s*\d{1,2}\s*m?)?(?![a-zA-Z0-9])/gi, '')
      .replace(/(?<![a-zA-Z0-9_.-])\d{1,3}\s*(?:mins?\.?|minutos?|m)(?![a-zA-Z0-9])/gi, '')
      .replace(/#?\b[A-Z]{2,6}[-_]\d{3,}(?:-\d{3,})?\b/g, '')
      .trim();
    return cleaned.split(/\s+/).filter((w) => w.length > 1).length >= 2;
  };

  // Caso A: Múltiples filas autosuficientes (cada línea tiene texto de tarea + duración)
  const selfContainedRows = rawLines.filter((l) => hasMeaningfulTaskText(l) && hasCompactOrExplicitDur(l));
  if (selfContainedRows.length >= 2 && selfContainedRows.length >= rawLines.length * 0.6) {
    return selfContainedRows
      .map((l) => stripBoardUiMetadata(l))
      .filter((l) => l.length > 4 && !isCorruptedOcrOrNoiseBlock(l) && !isUiChromeOrMetadataLine(l));
  }

  // Caso B: Tarjetas multi-línea (ID en línea 1, Cliente/Título en línea 2, Estado/Duración en línea 3)
  const cards: string[] = [];
  let currentParts: string[] = [];
  let currentHasTitle = false;
  let currentHasDuration = false;

  const flushCard = () => {
    if (currentParts.length === 0) return;
    const joined = stripBoardUiMetadata(currentParts.join(' ')).trim();
    if (
      joined.length >= 6 &&
      hasMeaningfulTaskText(joined) &&
      !isCorruptedOcrOrNoiseBlock(joined) &&
      !isUiChromeOrMetadataLine(joined)
    ) {
      cards.push(joined);
    }
    currentParts = [];
    currentHasTitle = false;
    currentHasDuration = false;
  };

  for (const line of rawLines) {
    const lineHasDur = hasCompactOrExplicitDur(line);
    const lineIsDurOnly = lineHasDur && isDurationOrBadgeOnlyLine(line);
    const lineIsTicketOnly = isTicketOnlyLine(line);
    const lineHasTitle = hasMeaningfulTaskText(line);
    const lineStartsClient = matchClientFromCatalog(line.split(/[-–—:]/)[0] || '', clients) !== 'SIN CLIENTE';

    if (lineIsTicketOnly) {
      if (currentHasTitle || currentHasDuration) {
        flushCard();
      }
      currentParts.push(line);
      continue;
    }

    if (lineIsDurOnly) {
      currentParts.push(line);
      currentHasDuration = true;
      if (currentHasTitle) {
        flushCard();
      }
      continue;
    }

    // Si la línea actual ya contiene título + duración y ya tenemos una tarjeta previa abierta, cerrar la previa
    if (lineHasTitle && lineHasDur) {
      if (currentHasTitle || currentHasDuration) {
        flushCard();
      }
      currentParts.push(line);
      currentHasTitle = true;
      currentHasDuration = true;
      flushCard();
      continue;
    }

    // Si la tarjeta actual ya tenía título y duración (o la nueva línea arranca con otro cliente), iniciar nueva tarjeta
    if ((currentHasTitle && currentHasDuration) || (currentHasTitle && lineStartsClient)) {
      flushCard();
    }

    currentParts.push(line);
    if (lineHasTitle) currentHasTitle = true;
    if (lineHasDur) currentHasDuration = true;
  }

  flushCard();
  return cards;
}

/**
 * Detecta si un texto OCR proviene de una captura de chat casual (ej. #soporte-qa-release con horas de envío 11:38, 11:40).
 */
function isCasualChatOcrText(text: string): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return false;

  const hasChannelHeader = lines.some((l) => /^#[a-z0-9_-]{3,}/i.test(l) || /buscar\s+en\s+#/i.test(l));
  const senderTimeRegex =
    /^(?:[A-Za-zÁÉÍÓÚáéíóúñÑ][A-Za-zÁÉÍÓÚáéíóúñÑ0-9._ -]{1,32}\s+\d{1,2}:\d{2}(?:\s*(?:am|pm|a\.m\.|p\.m\.))?|\d{1,2}:\d{2}(?:\s*(?:am|pm))?\s+[A-Za-zÁÉÍÓÚáéíóúñÑ][A-Za-zÁÉÍÓÚáéíóúñÑ0-9._ -]{1,32}|(?:\[\d{1,2}:\d{2}\]|\(\d{1,2}:\d{2}\))\s*[A-Za-zÁÉÍÓÚáéíóúñÑ]+)/i;

  const senderTimeMatches = lines.filter((l) => senderTimeRegex.test(l)).length;
  const standaloneTimeLines = lines.filter((l) => /^\d{1,2}:\d{2}(?:\s*(?:am|pm|a\.m\.|p\.m\.))?$/i.test(l)).length;

  // Si ya es un hilo cronológico formal con corchetes [09:10] SIN duración narrada explícita, dejar que el segmentador clásico use Envolvente Temporal
  const bracketedChatLines = lines.filter((l) => /^\[\d{1,2}:\d{2}(?::\d{2})?\]/.test(l)).length;
  if (bracketedChatLines >= 2 && !resolveExplicitNarratedDuration(text)) {
    return false;
  }

  return (hasChannelHeader && (senderTimeMatches >= 1 || standaloneTimeLines >= 1)) || senderTimeMatches >= 2;
}

/**
 * Consolida mensajes consecutivos de una captura de chat casual en bloques temáticos formales,
 * ignorando encabezados de canal, barras de búsqueda, saludos y marcas de hora de envío (11:38, 11:40, 11:41).
 */
function extractCasualChatBlocks(rawText: string, clients: string[]): string[] {
  const cleanedRaw = stripInternalWrapperLines(rawText);
  const rawLines = cleanedRaw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !isUiChromeOrMetadataLine(l));

  if (rawLines.length === 0) return [];

  const senderHeaderOnlyRegex =
    /^(?:[A-Za-zÁÉÍÓÚáéíóúñÑ][A-Za-zÁÉÍÓÚáéíóúñÑ0-9._ -]{1,30}\s+\d{1,2}:\d{2}(?:\s*(?:am|pm|a\.m\.|p\.m\.))?|\d{1,2}:\d{2}(?:\s*(?:am|pm))?\s+[A-Za-zÁÉÍÓÚáéíóúñÑ][A-Za-zÁÉÍÓÚáéíóúñÑ0-9._ -]{1,30})\s*:?$/i;
  const inlineSenderPrefixRegex =
    /^(?:(?:\[\d{1,2}:\d{2}(?::\d{2})?\]|\(\d{1,2}:\d{2}\))\s*)?(?:[A-Za-zÁÉÍÓÚáéíóúñÑ][A-Za-zÁÉÍÓÚáéíóúñÑ0-9._ -]{1,26})\s*(?:\[\d{1,2}:\d{2}\]|\(\d{1,2}:\d{2}\)|\d{1,2}:\d{2}(?:\s*(?:am|pm))?)\s*:?\s*/i;

  // 1. Reconstruir turnos de mensaje sin los headers de autor/hora de envío
  const turns: string[] = [];
  let currentTurnLines: string[] = [];

  const pushTurn = () => {
    const joined = currentTurnLines.join(' ').replace(/\s{2,}/g, ' ').trim();
    if (joined) turns.push(joined);
    currentTurnLines = [];
  };

  for (const line of rawLines) {
    if (senderHeaderOnlyRegex.test(line)) {
      pushTurn();
      continue;
    }
    const strippedInline = line.replace(inlineSenderPrefixRegex, '').trim();
    if (strippedInline !== line && strippedInline.length > 0) {
      pushTurn();
      currentTurnLines.push(strippedInline);
      continue;
    }
    currentTurnLines.push(line);
  }
  pushTurn();

  if (turns.length === 0) return [];

  // 2. Descartar mensajes puramente sociales / de cortesía sin carga técnica ni duración
  const pureSmallTalkRegex =
    /^(?:hola(?:\s+(?:equipo|a\s+todos|buen\s+dia|buenos\s+dias|buenas\s+tardes))?|buen(?:os)?\s+d[ií]as?|buenas\s+tardes|gracias|muchas\s+gracias|mil\s+gracias|perfecto(?:\s+gracias)?|excelente(?:\s+trabajo)?|s[uú]per|genial|enterado|entendido|ok(?:ey|ay)?|listo|va|de\s+acuerdo|sale|claro|sin\s+problema|confirmado|saludos|te\s+aviso|quedo\s+atento)[!.,?\s]*$/i;

  const filteredTurns = turns.filter((t) => {
    const norm = stripAccentsLower(t).replace(/[¿¡!?.,]/g, '').trim();
    if (!norm || norm.length < 4) return false;
    if (pureSmallTalkRegex.test(norm)) return false;
    return true;
  });

  if (filteredTurns.length === 0) return [];

  // 3. Agrupar turnos consecutivos del mismo tema en UNA sola actividad
  // Solo separar si un turno trae su propia duración explícita Y cambia de cliente o folio respecto al cluster actual
  const getTopicSig = (t: string) => {
    const client = matchClientFromCatalog(t, clients);
    const extractedRef = extractPrimaryTicketRef(t);
    const digitsMatch = extractedRef !== '0' ? extractedRef.match(/(\d{3,})$/) : null;
    const ticketNum = digitsMatch ? digitsMatch[1] : '';
    const hasDur = resolveExplicitNarratedDuration(t) !== null;
    return { client, ticketNum, hasDur };
  };

  const clusters: Array<{ texts: string[]; client: string; ticketNum: string; hasDur: boolean }> = [];

  for (const turn of filteredTurns) {
    const sig = getTopicSig(turn);
    const prev = clusters[clusters.length - 1];

    if (!prev) {
      clusters.push({
        texts: [turn],
        client: sig.client,
        ticketNum: sig.ticketNum,
        hasDur: sig.hasDur,
      });
      continue;
    }

    const differentClient =
      sig.client !== 'SIN CLIENTE' && prev.client !== 'SIN CLIENTE' && sig.client !== prev.client;
    const differentTicket =
      sig.ticketNum !== '' && prev.ticketNum !== '' && sig.ticketNum !== prev.ticketNum;

    // Separar únicamente si el cluster previo ya tiene duración Y el nuevo turno también tiene duración propia de otro tema/cliente/folio
    if (prev.hasDur && sig.hasDur && (differentClient || differentTicket || (!sig.ticketNum && !prev.ticketNum))) {
      clusters.push({
        texts: [turn],
        client: sig.client,
        ticketNum: sig.ticketNum,
        hasDur: sig.hasDur,
      });
    } else {
      prev.texts.push(turn);
      if (prev.client === 'SIN CLIENTE' && sig.client !== 'SIN CLIENTE') prev.client = sig.client;
      if (!prev.ticketNum && sig.ticketNum) prev.ticketNum = sig.ticketNum;
      if (sig.hasDur) prev.hasDur = true;
    }
  }

  return clusters
    .map((c) => {
      // Si hay preguntas breves introductorias ("Oye cómo vas con el folio 7628?") junto con la respuesta detallada,
      // conservar las afirmaciones técnicas y omitir preguntas redundantes al sintetizar el bloque
      const substantive = c.texts.filter((t) => !/^[¿?].*\?$/.test(t.trim()) && !/^(?:oye|hola|como\s+vas|como\s+vamos|me\s+compartes)/i.test(stripAccentsLower(t)));
      const chosen = substantive.length > 0 ? substantive : c.texts;
      return chosen.join('. ');
    })
    .filter((b) => b.trim().length > 6 && !isNonActionableHeaderOrTitle(b));
}

/**
 * Detecta si una línea o bloque es un encabezado de documento, preámbulo meta-documental, fecha o divisor
 * sin referencia temporal, identificador técnico ni acción laboral concreta (heurística estructural general).
 */
function isNonActionableHeaderOrTitle(text: string): boolean {
  const cleaned = text
    .replace(/^[-*•=_#\s]+/, '')
    .replace(/[-*•=_#\s]+$/, '')
    .trim();

  if (!cleaned || cleaned.length < 4) return true;

  // Líneas puramente decorativas / divisoras
  if (/^[-=_*~#.:/|\\]+$/.test(cleaned)) return true;

  // Si contiene referencia temporal explícita o identificador técnico estructurado, es accionable
  if (hasExplicitTemporalReference(cleaned)) return false;
  if (hasTechnicalIdentifier(cleaned)) return false;

  const norm = stripAccentsLower(cleaned);

  // Verbos y sustantivos generales de acción laboral/ingeniería (independientes del texto de prueba)
  const actionVerbsRegex =
    /\b(?:revis\w*|integr\w*|despleg\w*|despliegue|deploy|liber\w*|prob\w*|pruebas?|correg\w*|correccion|atend\w*|atencion|resolv\w*|resolucion|valid\w*|configur\w*|actualiz\w*|llamada|sesion|reunion|junta|apoy\w*|soporte|visto\s+bueno|vobo|aprob\w*|elabor\w*|gener\w*|document\w*|investig\w*|capacit\w*|planeaci\w*|scrum|daily|standup|hotfix|certificado|ssl|tls|parche|merge|incidencia|error|bug|conciliaci\w*|migraci\w*|optimiz\w*|monitore\w*|auditor\w*|analisis|diagnostico|desarroll\w*|implement\w*|ejecut\w*)\b/i;

  if (actionVerbsRegex.test(norm)) {
    return false;
  }

  // Heurística estructural de preámbulo documental: verbo/sustantivo contenedor + tipo de insumo sin acción técnica
  const framingTokenRegex =
    /\b(?:recopilaci\w*|listado|relacion|resumen|introducci\w*|anexo|borrador|referencia|dejo|pego|pegad[oa]s?|adjunt[oa]s?|comparto|incluy\w*|a\s+continuaci\w*|evidencias?|bitacora|registro|reporte|diario|agenda|apuntes|notas)\b/i;
  const containerNounRegex =
    /\b(?:correos?|mensajes?|notas|apuntes|pendientes|evidencias?|archivos?|capturas?|actividades|documentos?|hilos?|jornada|dia)\b/i;

  if (framingTokenRegex.test(norm) && containerNounRegex.test(norm)) {
    return true;
  }

  // Títulos que inician como etiqueta documental sin verbo laboral
  const headerPrefixRegex =
    /^(?:apuntes|notas|minuta|bitacora|registro|reporte|resumen|pendientes|agenda|actividades|diario|log|seguimiento|borrador|archivo|documento|recopilacion|evidencias|correos|listado|relacion|introduccion|ejemplos?)\b/i;
  if (headerPrefixRegex.test(norm)) {
    return true;
  }

  // Encabezado puro de fecha (ej. "Viernes 15 de mayo de 2026", "Fecha: 2026-05-15", "15/05/2026")
  const pureDateHeaderRegex =
    /^(?:fecha\s*:?\s*)?(?:(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b[\s,.-]*)?(?:\d{1,2}\s*(?:de\s+)?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s*(?:de|del)\s*\d{2,4})?|\d{1,4}[-/]\d{1,2}[-/]\d{1,4})(?:\s*[-–—|:]\s*[a-z0-9\s]{0,30})?$/i;
  if (pureDateHeaderRegex.test(norm)) {
    return true;
  }

  // Encabezados breves tipo etiqueta sin acción (ej. "PRUEBAS QA:", "SECCIÓN GENERAL:")
  if (cleaned.endsWith(':') && cleaned.split(/\s+/).length <= 5 && !/\d/.test(cleaned)) {
    return true;
  }

  // Bloque muy corto (<= 4 palabras) sin verbo laboral ni identificador técnico
  const wordCount = norm.split(/\s+/).filter(Boolean).length;
  if (wordCount <= 4) {
    return true;
  }

  return false;
}

/**
 * Extrae el identificador técnico normalizado de una línea individual (para evitar mezclar líneas de tickets distintos).
 */
function extractLineTicketCore(line: string): string {
  const ref = extractPrimaryTicketRef(line);
  return ref === '0' ? '' : ref;
}

/**
 * Detecta si una línea inicia una sección numerada de documento (ej. "1. Incidencia...", "2) Correo de cliente...").
 * Excluye fechas ("15. Mayo") o cantidades decimales.
 */
function isNumberedSectionHeaderLine(line: string): boolean {
  const trimmed = line.trim();
  const m = trimmed.match(/^(?:\*\*|__)?(\d{1,2})\s*[\.\)]\s+([A-Za-zÁÉÍÓÚáéíóúñÑ#\[].+)$/);
  if (!m) return false;
  const num = parseInt(m[1], 10);
  if (num <= 0 || num > 50) return false;
  // Descartar fechas tipo "15. Mayo 2026"
  if (/^(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/i.test(m[2])) {
    return false;
  }
  return true;
}

/**
 * Detecta si un párrafo contiene metadatos de correo/mensajería ("De:", "Para:", "Asunto:", "Enviado:").
 */
function isEmailMetadataParagraph(paragraph: string): boolean {
  const lines = paragraph.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.some((l) => /^(?:de|from|para|to|cc|asunto|subject|enviado|sent)\s*:/i.test(l));
}

/**
 * Detecta si un párrafo es un comentario de seguimiento, resolución o cierre que pertenece al bloque previo.
 */
function isFollowUpOrClosureParagraph(paragraph: string): boolean {
  const trimmed = paragraph.trim();
  if (
    /^(?:seguimiento|resoluci[oó]n|cierre|respuesta|comentario|nota|notas|resultado|conclusi[oó]n|estatus|estado\s+final|actualizaci[oó]n|acci[oó]n(?:\s+tomada)?|tiempo(?:\s+invertido|\s+dedicado)?|duraci[oó]n(?:\s+total|\s+estimada)?|atenci[oó]n|soluci[oó]n)\s*[:\-–—]/i.test(
      trimmed
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Segmentación jerárquica de bloques documentales (Principio de Fidelidad Biunívoca):
 * 1. Nivel 1A: Si el documento está estructurado en secciones numeradas (/^\d+[\.\)]\s+/), mantiene cada sección
 *    completa (título + metadatos De:/Para:/Asunto: + cuerpo + seguimiento/cierre) unificada como UNA sola unidad.
 * 2. Nivel 1B: Si el documento contiene bloques compuestos de correo/mensajería (De:/Asunto:/[HH:MM]) + seguimiento/cierre,
 *    consolida cada bloque compuesto como UNA sola unidad sin separar encabezado, cuerpo ni cierre.
 * 3. Nivel 2: En ausencia de secciones numeradas o bloques compuestos, segmenta por doble salto de línea (\n\n)
 *    conservando párrafos con acción laboral o referencia temporal, y evitando mezclar líneas de clientes/tickets distintos.
 */
function segmentIntoRealBlocks(rawText: string, clients: string[] = []): string[] {
  const sanitizedRaw = stripInternalWrapperLines(rawText);
  if (!sanitizedRaw) return [];

  const pushIfActionable = (target: string[], candidate: string) => {
    const trimmed = candidate.trim();
    if (!trimmed) return;
    if (isCorruptedOcrOrNoiseBlock(trimmed)) return;
    if (isNonActionableHeaderOrTitle(trimmed)) return;
    target.push(trimmed);
  };

  // =========================================================================
  // NIVEL 1A: DETECCIÓN DE SECCIONES NUMERADAS (ej. "1. ...", "2. ...", "3) ...")
  // Mantiene toda la sección numerada unificada (encabezado + correo/chat + cuerpo + cierre)
  // =========================================================================
  const allLines = sanitizedRaw.split(/\r?\n/);
  const numberedIndices: number[] = [];
  for (let i = 0; i < allLines.length; i++) {
    if (isNumberedSectionHeaderLine(allLines[i])) {
      numberedIndices.push(i);
    }
  }

  if (numberedIndices.length >= 2) {
    const sectionedBlocks: string[] = [];

    // Evaluar posible texto previo a la primera sección numerada (descartar preámbulos introductorios)
    if (numberedIndices[0] > 0) {
      const preamble = allLines.slice(0, numberedIndices[0]).join('\n').trim();
      if (preamble && !isNonActionableHeaderOrTitle(preamble) && !isCorruptedOcrOrNoiseBlock(preamble)) {
        // Solo conservar el preámbulo si tiene acción temporal o técnica propia
        if (hasExplicitTemporalReference(preamble) || hasTechnicalIdentifier(preamble)) {
          sectionedBlocks.push(preamble);
        }
      }
    }

    for (let s = 0; s < numberedIndices.length; s++) {
      const startIdx = numberedIndices[s];
      const endIdx = s + 1 < numberedIndices.length ? numberedIndices[s + 1] : allLines.length;
      const sectionLines = allLines
        .slice(startIdx, endIdx)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !isUiChromeOrMetadataLine(l));

      if (sectionLines.length === 0) continue;
      // Quitar el prefijo numérico inicial ("1. " o "2) ") para limpiar la unidad sin perder su título
      sectionLines[0] = sectionLines[0].replace(/^(?:\*\*|__)?\d{1,2}\s*[\.\)]\s+/, '').trim();
      const unifiedSection = sectionLines.join('\n').trim();
      pushIfActionable(sectionedBlocks, unifiedSection);
    }

    if (sectionedBlocks.length > 0) {
      return sectionedBlocks;
    }
  }

  // =========================================================================
  // NIVEL 1B: CONSOLIDACIÓN DE BLOQUES COMPUESTOS (ENCABEZADO + CORREO/CHAT + SEGUIMIENTO/CIERRE)
  // =========================================================================
  const rawParagraphs = sanitizedRaw
    .split(/\r?\n\s*\r?\n|(?=\n*\[(?:Canal|HILO|SESI[OÓ]N)[^\]\n]+\]:?)/i)
    .map((s) => stripInternalWrapperLines(s))
    .filter((s) => s.length > 0 && !s.startsWith('//') && !s.startsWith('# '));

  if (rawParagraphs.length === 0) return [];

  const chatLineRegex =
    /^(?:\[\d{1,2}:\d{2}(?::\d{2})?\]|\(\d{1,2}:\d{2}\)|[A-Za-zÁÉÍÓÚáéíóúñÑ0-9_ .-]{2,28}\[\d{1,2}:\d{2}\]:)/;
  const hasAnyEmailOrFollowUp = rawParagraphs.some(
    (p) => isEmailMetadataParagraph(p) || isFollowUpOrClosureParagraph(p)
  );

  let workingSections: string[] = rawParagraphs;

  if (hasAnyEmailOrFollowUp && rawParagraphs.length >= 2) {
    const groupedUnits: string[] = [];
    let currentUnitParts: string[] = [];
    let currentIsEmailUnit = false;
    let currentHasBody = false;
    let currentClient = 'SIN CLIENTE';
    let currentTicket = '';

    const flushUnit = () => {
      if (currentUnitParts.length === 0) return;
      const joined = currentUnitParts.join('\n').trim();
      if (joined) groupedUnits.push(joined);
      currentUnitParts = [];
      currentIsEmailUnit = false;
      currentHasBody = false;
      currentClient = 'SIN CLIENTE';
      currentTicket = '';
    };

    for (let i = 0; i < rawParagraphs.length; i++) {
      const para = rawParagraphs[i];
      const nextPara = i + 1 < rawParagraphs.length ? rawParagraphs[i + 1] : '';
      const isEmailMeta = isEmailMetadataParagraph(para);
      const isFollowUp = isFollowUpOrClosureParagraph(para);
      const paraClient = clients.length > 0 ? matchClientFromCatalog(para, clients) : 'SIN CLIENTE';
      const paraTicket = extractLineTicketCore(para);

      // Si es un encabezado breve/título inmediatamente anterior a un bloque de correo o chat, iniciarlo como cabecera de ese bloque
      const isShortHeadingBeforeEmail =
        !isEmailMeta &&
        !isFollowUp &&
        !hasExplicitTemporalReference(para) &&
        para.split(/\r?\n/).length <= 2 &&
        para.split(/\s+/).length <= 14 &&
        nextPara.length > 0 &&
        (isEmailMetadataParagraph(nextPara) || chatLineRegex.test(nextPara.trim()));

      if (isShortHeadingBeforeEmail) {
        // Si es el encabezado general del archivo (preámbulo no accionable), omitirlo; si nombra un asunto/cliente/ticket, adjuntarlo al bloque
        if (isNonActionableHeaderOrTitle(para) && paraClient === 'SIN CLIENTE' && !paraTicket) {
          continue;
        }
        flushUnit();
        currentUnitParts.push(para);
        currentClient = paraClient;
        currentTicket = paraTicket;
        continue;
      }

      if (isEmailMeta) {
        // Si ya veníamos construyendo otro bloque con cuerpo, cerrarlo antes de abrir el nuevo correo
        if (currentUnitParts.length > 0 && (currentHasBody || currentIsEmailUnit)) {
          flushUnit();
        }
        currentUnitParts.push(para);
        currentIsEmailUnit = true;
        if (para.split(/\r?\n/).length > 3) currentHasBody = true;
        if (currentClient === 'SIN CLIENTE' && paraClient !== 'SIN CLIENTE') currentClient = paraClient;
        if (!currentTicket && paraTicket) currentTicket = paraTicket;
        continue;
      }

      if (isFollowUp && currentUnitParts.length > 0) {
        const differentClient =
          paraClient !== 'SIN CLIENTE' && currentClient !== 'SIN CLIENTE' && paraClient !== currentClient;
        const differentTicket =
          paraTicket !== '' && currentTicket !== '' && paraTicket !== currentTicket;
        if (!differentClient && !differentTicket) {
          currentUnitParts.push(para);
          currentHasBody = true;
          if (currentClient === 'SIN CLIENTE' && paraClient !== 'SIN CLIENTE') currentClient = paraClient;
          if (!currentTicket && paraTicket) currentTicket = paraTicket;
          continue;
        }
      }

      // Si estamos dentro de un correo que aún no tiene cuerpo/cierre y el siguiente párrafo no abre otro cliente/ticket
      if (currentIsEmailUnit && currentUnitParts.length > 0) {
        const differentClient =
          paraClient !== 'SIN CLIENTE' && currentClient !== 'SIN CLIENTE' && paraClient !== currentClient;
        const differentTicket =
          paraTicket !== '' && currentTicket !== '' && paraTicket !== currentTicket;
        const currentAlreadyHasDuration = hasExplicitTemporalReference(currentUnitParts.join('\n'));
        const paraHasOwnDuration = hasExplicitTemporalReference(para);

        if (!differentClient && !differentTicket && (!currentHasBody || (!currentAlreadyHasDuration && paraHasOwnDuration))) {
          currentUnitParts.push(para);
          currentHasBody = true;
          if (currentClient === 'SIN CLIENTE' && paraClient !== 'SIN CLIENTE') currentClient = paraClient;
          if (!currentTicket && paraTicket) currentTicket = paraTicket;
          continue;
        }
      }

      flushUnit();
      currentUnitParts.push(para);
      currentHasBody = true;
      currentClient = paraClient;
      currentTicket = paraTicket;
    }

    flushUnit();
    workingSections = groupedUnits;
  }

  // =========================================================================
  // NIVEL 2: PROCESAMIENTO DE CADA SECCIÓN / PÁRRAFO CON AISLAMIENTO ESTRICTO
  // =========================================================================
  const finalBlocks: string[] = [];
  const completeRangeRegex =
    /(?:\bde\s+(?:las?\s+)?)?\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:-|–|—|\ba\s+(?:las?\s+)?|\bal\b|\bto\b|\bhasta\s+(?:las?\s+)?)\s*\b\d{1,2}:\d{2}\s*(?:am|pm)?/i;
  const bulletLineRegex = /^\s*(?:[-*•▪▸►]|\d+[.)])\s+/;

  for (const section of workingSections) {
    const rawLines = section
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !isUiChromeOrMetadataLine(l));

    // Eliminar encabezados o preámbulos de documento sueltos al inicio si hay contenido accionable debajo
    const lines = [...rawLines];
    while (lines.length > 1 && isNonActionableHeaderOrTitle(lines[0])) {
      if (hasTechnicalIdentifier(lines[0]) || isEmailMetadataParagraph(lines[0])) {
        break;
      }
      lines.shift();
    }

    if (lines.length === 0) continue;

    if (lines.length === 1) {
      pushIfActionable(finalBlocks, lines[0]);
      continue;
    }

    // Si es un bloque compuesto de correo/solicitud + seguimiento, conservarlo unificado como 1 sola actividad
    if (isEmailMetadataParagraph(section) || lines.some((l) => isFollowUpOrClosureParagraph(l))) {
      pushIfActionable(finalBlocks, lines.join('\n'));
      continue;
    }

    const chatLinesCount = lines.filter((l) => chatLineRegex.test(l)).length;
    const bulletLinesCount = lines.filter((l) => bulletLineRegex.test(l)).length;
    const linesWithTemporalRef = lines.filter(
      (l) => completeRangeRegex.test(l) || hasExplicitTemporalReference(l)
    ).length;

    // Caso A: Hilo de chat con marcas de tiempo por mensaje -> mantener consolidado en 1 bloque (Envolvente Temporal)
    if (chatLinesCount >= 2) {
      pushIfActionable(finalBlocks, lines.join('\n'));
      continue;
    }

    // Caso B: Lista con viñetas (•, -, *, 1.) -> cada viñeta inicia una actividad independiente
    if (bulletLinesCount >= 2) {
      let currentAcc: string[] = [];
      for (const line of lines) {
        if (bulletLineRegex.test(line) && currentAcc.length > 0) {
          pushIfActionable(finalBlocks, currentAcc.join(' '));
          currentAcc = [line];
        } else {
          currentAcc.push(line);
        }
      }
      if (currentAcc.length > 0) {
        pushIfActionable(finalBlocks, currentAcc.join(' '));
      }
      continue;
    }

    // Caso C: Múltiples líneas independientes con su propio rango/duración o con cambio de cliente/ticket
    const linesWithCompleteRanges = lines.filter((l) => completeRangeRegex.test(l));
    const hasDistinctClientOrTicketBoundary = (() => {
      if (lines.length < 2) return false;
      const seenClients = new Set<string>();
      const seenTickets = new Set<string>();
      for (const l of lines) {
        const c = clients.length > 0 ? matchClientFromCatalog(l, clients) : 'SIN CLIENTE';
        if (c !== 'SIN CLIENTE') seenClients.add(c);
        const t = extractLineTicketCore(l);
        if (t) seenTickets.add(t);
      }
      return seenClients.size >= 2 || seenTickets.size >= 2;
    })();

    if (
      linesWithCompleteRanges.length >= 2 ||
      (linesWithTemporalRef >= 2 && chatLinesCount === 0) ||
      hasDistinctClientOrTicketBoundary
    ) {
      let currentAcc: string[] = [];
      let currentClient = 'SIN CLIENTE';
      let currentTicket = '';

      for (const line of lines) {
        const lineClient = clients.length > 0 ? matchClientFromCatalog(line, clients) : 'SIN CLIENTE';
        const lineTicket = extractLineTicketCore(line);
        const clientChanged =
          lineClient !== 'SIN CLIENTE' && currentClient !== 'SIN CLIENTE' && lineClient !== currentClient;
        const ticketChanged =
          lineTicket !== '' && currentTicket !== '' && lineTicket !== currentTicket;

        const startsNew =
          completeRangeRegex.test(line) ||
          (linesWithTemporalRef >= 2 && hasExplicitTemporalReference(line)) ||
          clientChanged ||
          ticketChanged;

        if (startsNew && currentAcc.length > 0) {
          pushIfActionable(finalBlocks, currentAcc.join(' '));
          currentAcc = [line];
          currentClient = lineClient;
          currentTicket = lineTicket;
        } else {
          currentAcc.push(line);
          if (currentClient === 'SIN CLIENTE' && lineClient !== 'SIN CLIENTE') currentClient = lineClient;
          if (!currentTicket && lineTicket) currentTicket = lineTicket;
        }
      }
      if (currentAcc.length > 0) {
        pushIfActionable(finalBlocks, currentAcc.join(' '));
      }
    } else {
      // Párrafo o bloque continuo de una sola actividad
      pushIfActionable(finalBlocks, lines.join('\n'));
    }
  }

  return finalBlocks;
}

/**
 * Formatea el nombre del cliente para uso elegante en títulos ejecutivos
 * (mantiene el nombre exacto del catálogo en el campo `client` para el <select>).
 */
function formatClientForTitle(clientName: string): string {
  if (!clientName || clientName === 'SIN CLIENTE' || clientName === 'TODOS') return '';
  // Si ya mezcla mayúsculas y minúsculas (ej. "Alborada Finanzas", "Finnovar"), conservar tal cual
  if (clientName !== clientName.toUpperCase()) return clientName;
  // Acrónimos cortos (ej. "BVA", "VLR")
  if (clientName.length <= 3) return clientName;

  const lowercaseParticles = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'en', 'para', 'a', 'tu', 'tus']);
  const preserveUpper = new Set(['SA', 'CV', 'SAPI', 'SFP', 'SOFOM', 'ENR', 'E.N.R.', 'S.A.', 'C.V.', 'A.C.', 'S.A.P.I', 'ZN', 'KMF', 'MR', 'BVA', 'VLR']);

  return clientName
    .split(/\s+/)
    .map((word, idx) => {
      const cleanUpper = word.replace(/[.,()]/g, '').toUpperCase();
      if (preserveUpper.has(cleanUpper)) return word;
      const lower = word.toLowerCase();
      if (idx > 0 && lowercaseParticles.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/**
 * Encuentra el cliente correspondiente del catálogo usando búsqueda insensible a acentos,
 * respetando límites de palabra y priorizando nombres más largos.
 */
function matchClientFromCatalog(block: string, clients: string[]): string {
  const normBlock = stripAccentsLower(block);
  const candidates = clients
    .filter((c) => c !== 'SIN CLIENTE' && c !== 'TODOS' && c.trim().length > 0)
    .sort((a, b) => b.length - a.length);

  // 1. Coincidencia exacta normalizada con límites de palabra
  for (const c of candidates) {
    const normClient = stripAccentsLower(c).trim();
    const escaped = normClient.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const wordBoundaryRegex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
    if (wordBoundaryRegex.test(normBlock)) {
      return c;
    }
  }

  // 2. Coincidencia sin razón social (ej. "Altiplano Pagos Digitales" -> "Altiplano Pagos Digitales SA de CV")
  for (const c of candidates) {
    const stripped = stripAccentsLower(c)
      .replace(/\b(?:s\.?a\.?p\.?i\.?|s\.?a\.?|de\s+c\.?v\.?|s\.?f\.?p\.?|sofom|e\.?n\.?r\.?|a\.?c\.?|s\s+a\s+s|sacv)\b/gi, '')
      .replace(/[(),.]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (stripped.length >= 6 && stripped.split(/\s+/).length >= 2) {
      const escaped = stripped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const wordBoundaryRegex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
      if (wordBoundaryRegex.test(normBlock)) {
        return c;
      }
    }
  }

  return 'SIN CLIENTE';
}

/**
 * Corrige acentuación y ortografía técnica corporativa en español (preservando mayúsculas iniciales).
 */
function fixTechnicalSpanishAccents(text: string): string {
  const accentMap: Array<[RegExp, string]> = [
    [/\brevision\b/gi, 'revisión'],
    [/\bconciliacion\b/gi, 'conciliación'],
    [/\bintegracion\b/gi, 'integración'],
    [/\bliberacion\b/gi, 'liberación'],
    [/\bvalidacion\b/gi, 'validación'],
    [/\bdispersion\b/gi, 'dispersión'],
    [/\bconfiguracion\b/gi, 'configuración'],
    [/\bpre[- ]?produccion\b/gi, 'Pre-Producción'],
    [/\bproduccion\b/gi, 'producción'],
    [/\bactualizacion\b/gi, 'actualización'],
    [/\bdocumentacion\b/gi, 'documentación'],
    [/\bverificacion\b/gi, 'verificación'],
    [/\bautenticacion\b/gi, 'autenticación'],
    [/\bimplementacion\b/gi, 'implementación'],
    [/\bcorreccion\b/gi, 'corrección'],
    [/\bresolucion\b/gi, 'resolución'],
    [/\bsincronizacion\b/gi, 'sincronización'],
    [/\binvestigacion\b/gi, 'investigación'],
    [/\bcapacitacion\b/gi, 'capacitación'],
    [/\binduccion\b/gi, 'inducción'],
    [/\bplaneacion\b/gi, 'planeación'],
    [/\bregresion\b/gi, 'regresión'],
    [/\bsesion\b/gi, 'sesión'],
    [/\breunion\b/gi, 'reunión'],
    [/\btecnico\b/gi, 'técnico'],
    [/\btecnica\b/gi, 'técnica'],
    [/\btecnicos\b/gi, 'técnicos'],
    [/\btecnicas\b/gi, 'técnicas'],
    [/\blider\b/gi, 'líder'],
    [/\bcodigo\b/gi, 'código'],
    [/\bmodulo\b/gi, 'módulo'],
    [/\bbitacora\b/gi, 'bitácora'],
    [/\blinea\b/gi, 'línea'],
    [/\barea\b/gi, 'área'],
    [/\bareas\b/gi, 'áreas'],
    [/\bdia\b/gi, 'día'],
    [/\bversion\b/gi, 'versión'],
    [/\bpagina\b/gi, 'página'],
    [/\banalisis\b/gi, 'análisis'],
    [/\bdiagnostico\b/gi, 'diagnóstico'],
    [/\bparametro\b/gi, 'parámetro'],
    [/\bparametros\b/gi, 'parámetros'],
    [/\boperacion\b/gi, 'operación'],
    [/\bcomunicacion\b/gi, 'comunicación'],
    [/\btransaccion\b/gi, 'transacción'],
    [/\bgeneracion\b/gi, 'generación'],
    [/\bejecucion\b/gi, 'ejecución'],
    [/\batencion\b/gi, 'atención'],
    [/\bgestion\b/gi, 'gestión'],
    [/\bconexion\b/gi, 'conexión'],
    [/\beliminacion\b/gi, 'eliminación'],
    [/\bcreacion\b/gi, 'creación'],
    [/\bmigracion\b/gi, 'migración'],
    [/\bestabilizacion\b/gi, 'estabilización'],
    [/\bidentificacion\b/gi, 'identificación'],
    [/\btambien\b/gi, 'también'],
    [/\bdespues\b/gi, 'después'],
    [/\brapido\b/gi, 'rápido'],
    [/\brapida\b/gi, 'rápida'],
    [/\bmas\b/gi, 'más'],
    [/\bse\s+documento\b/gi, 'se documentó'],
    [/\bse\s+identifico\b/gi, 'se identificó'],
    [/\bse\s+valido\b/gi, 'se validó'],
    [/\bse\s+reviso\b/gi, 'se revisó'],
    [/\bse\s+actualizo\b/gi, 'se actualizó'],
    [/\bse\s+realizo\b/gi, 'se realizó'],
    [/\bse\s+ejecuto\b/gi, 'se ejecutó'],
    [/\bse\s+integro\b/gi, 'se integró'],
    [/\bse\s+resolvio\b/gi, 'se resolvió'],
    [/\bse\s+desplego\b/gi, 'se desplegó'],
    [/\bse\s+libero\b/gi, 'se liberó'],
    [/\bse\s+aplico\b/gi, 'se aplicó'],
    [/\bse\s+genero\b/gi, 'se generó'],
    [/\bse\s+completo\b/gi, 'se completó'],
    [/\bse\s+verifico\b/gi, 'se verificó'],
    [/\bse\s+atendio\b/gi, 'se atendió'],
    [/\bse\s+corrigio\b/gi, 'se corrigió'],
    [/\bse\s+envio\b/gi, 'se envió'],
    [/\bse\s+aprobo\b/gi, 'se aprobó'],
    [/\bse\s+dio\b/gi, 'se otorgó'],
  ];

  let out = text;
  for (const [regex, replacement] of accentMap) {
    out = out.replace(regex, (match) => {
      if (replacement === 'Pre-Producción') return replacement;
      if (match.charAt(0) === match.charAt(0).toUpperCase() && match.charAt(0) !== match.charAt(0).toLowerCase()) {
        return replacement.charAt(0).toUpperCase() + replacement.slice(1);
      }
      return replacement;
    });
  }
  return out;
}

/**
 * Elimina ruido temporal (horas, rangos, duraciones textuales), marcas de chat y muletillas coloquiales.
 */
function stripTemporalAndColloquialNoise(text: string): string {
  let s = stripBoardUiMetadata(stripInternalWrapperLines(text))
    .split(/\r?\n/)
    .filter((l) => !/^\s*(?:de|from|para|to|cc|enviado|sent|fecha|date)\s*:/i.test(l))
    .map((l) =>
      l
        .replace(/^[-*•▪▸►\s]+/, '')
        .replace(/^(?:\*\*|__)?\d{1,2}\s*[\.\)]\s+/, '')
        .replace(/^(?:asunto|subject|seguimiento|resoluci[oó]n|cierre|respuesta|comentario|nota|notas|resultado|actualizaci[oó]n|atenci[oó]n|soluci[oó]n)\s*[:\-–—]\s*/i, '')
        .replace(/^(?:\[\d{1,2}:\d{2}(?::\d{2})?\]|\(\d{1,2}:\d{2}\))\s*/g, '')
        .replace(/^[A-Za-zÁÉÍÓÚáéíóúñÑ0-9_ .-]{2,26}\[\d{1,2}:\d{2}\]:\s*/g, '')
        .replace(/^(?!(?:de|desde|entre|hasta|como)\s+\d{1,2}:\d{2}\b)[A-Za-zÁÉÍÓÚáéíóúñÑ][A-Za-zÁÉÍÓÚáéíóúñÑ0-9._ -]{1,26}\s+\d{1,2}:\d{2}(?:\s*(?:am|pm))?\s*:?\s*/i, '')
        .replace(/^(?:Líder|Lider|Ingeniero|DevOps|QA|Desarrollador|Usuario|Soporte|Admin|Enrique):\s*/i, '')
        .replace(/^#[a-z0-9_-]{3,}\s*:?\s*/i, '')
        .trim()
    )
    .filter((l) => l.length > 0 && !/^HILO\s+DE\s+SOPORTE\b/i.test(l) && !isUiChromeOrMetadataLine(l))
    .join('. ');

  // 1. Eliminar rangos horarios explícitos ("de 9:00 a 10:30", "12:30 - 13:30", "de 15:00 a 17:00", "de las 9 a las 11")
  s = s.replace(
    /(?:^|[\s,;])(?:de\s+(?:las?\s+)?)?\b\d{1,2}(?::\d{2})?(?::\d{2})?\s*(?:am|pm)?\s*(?:-|–|—|a\s+(?:las?\s+)?|hasta\s+(?:las?\s+)?)\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\s*[-–—:|,]?/gi,
    ' '
  );
  s = s.replace(
    /(?:^|[\s,;])(?:de\s+(?:las?\s+)?)?\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\s*(?:-|–|—|a\s+(?:las?\s+)?|hasta\s+(?:las?\s+)?)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*[-–—:|,]?/gi,
    ' '
  );
  // Horas puntuales sueltas ("a las 11:00", "como a las 14:30", "[14:00]")
  s = s.replace(/(?:^|[\s,;])(?:como\s+)?a\s+las?\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b,?/gi, ' ');
  s = s.replace(/(?:\[|\()?\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?(?:\]|\))?\s*[-–—:|]?/gi, ' ');

  // 2. Eliminar declaraciones de duración incrustadas en la redacción (incl. paréntesis y formato compacto de tablero "3h 30m", "30m")
  s = s.replace(
    /\(\s*(?:aprox\.?\s*|aproximadamente\s+)?(?:(?:\d+(?:[.,]\d+)?|una?|dos|tres|cuatro|cinco|seis|siete|ocho)\s*(?:hrs?\.?|horas?|mins?\.?|minutos?)(?:\s*(?:y\s+|con\s+)?(?:media|(?:un\s+)?cuarto|tres\s+cuartos|\d+\s*(?:mins?\.?|minutos?)))?|\d+\s*h(?:\s*\d{1,2}\s*m?)?|\d{1,3}\s*m|media\s+hora|hora\s+y\s+media|hora\s+y\s+(?:un\s+)?cuarto|tres\s+cuartos\s+de\s+hora|un\s+cuarto\s+de\s+hora)\s*\)/gi,
    ' '
  );
  s = s.replace(
    /,?\s*(?:y\s+)?(?:nos\s+echamos|tard[eéó]|dur[oó]|invert[ií]|invirtiendo|dediqu[eé]|se\s+dedicaron|estuve|estuvimos|tom[oó]|durante|por|en)\s+(?:como\s+|aprox\.?\s*|aproximadamente\s+|unos?\s+)?(?:\d+(?:[.,]\d+)?|una?|dos|tres|cuatro|cinco|seis|siete|ocho)\s*(?:hrs?\.?|horas?|mins?\.?|minutos?)(?:\s*(?:y\s+|con\s+)?(?:media|(?:un\s+)?cuarto|tres\s+cuartos|\d+\s*(?:mins?\.?|minutos?)))?\b,?/gi,
    ' '
  );
  s = s.replace(
    /,?\s*(?:y\s+)?(?:nos\s+echamos|tard[eéó]|dur[oó]|estuve|durante|por|de|en)?\s*(?:como\s+)?(?:hora\s+y\s+media|hora\s+y\s+(?:un\s+)?cuarto|media\s+hora|tres\s+cuartos\s+de\s+hora|un\s+cuarto\s+de\s+hora)\b,?/gi,
    ' '
  );
  s = s.replace(
    /\bde\s+(?:\d+(?:[.,]\d+)?|una?|dos|tres|cuatro|cinco|seis|siete|ocho)\s*(?:hrs?\.?|horas?|mins?\.?|minutos?)(?:\s*(?:y\s+)?(?:media|(?:un\s+)?cuarto))?\b/gi,
    ' '
  );
  // Duraciones compactas de tablero: "3h 30m", "1h 30m", "2h", "30m"
  s = s.replace(/(?<![a-zA-Z0-9_-])\d+\s*h(?:\s*\d{1,2}\s*m?)?(?![a-zA-Z0-9])/gi, ' ');
  s = s.replace(/(?<![a-zA-Z0-9_.-])\d{1,3}\s*m(?![a-zA-Z0-9])/gi, ' ');

  // 3. Eliminar muletillas personales, temporales y coloquiales
  const colloquialPatterns: RegExp[] = [
    /\ben\s+la\s+(?:ma[ñn]ana|tarde|noche)(?:\s*,?\s*despu[eé]s\s+de\s+comer)?\b,?/gi,
    /\bpor\s+la\s+(?:ma[ñn]ana|tarde|noche)\b,?/gi,
    /\b(?:despu[eé]s|luego)\s+de\s+comer\b,?/gi,
    /\b(?:despu[eé]s|luego)\s+me\s+fui\s+por\s+un\s+caf[eé](?:\s+y)?\b,?/gi,
    /\bme\s+fui\s+por\s+un\s+caf[eé](?:\s+y)?\b,?/gi,
    /\bal\s+final\s+del\s+d[ií]a\b,?/gi,
    /\bal\s+final(?:\s*,|\s+s[ií])?\b/gi,
    /\bcierre\s+r[aá]pido\s+del\s+d[ií]a\b/gi,
    /\b(?:despu[eé]s|luego)\s*,?\s+(?=(?:integr|revis|entr|tuve|hice|arm|valid|prob|actualic))/gi,
    /\bestuve\s+d[aá]ndole\s+a\b/gi,
    /\bnos\s+echamos\b/gi,
    /\bla\s+verdad\b,?/gi,
    /\bb[aá]sicamente\b,?/gi,
    /\b(?:y\s+)?(?:pues\s+nada|o\s+sea)\b,?/gi,
  ];

  for (const p of colloquialPatterns) {
    s = s.replace(p, ' ');
  }

  return s
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/([,.;:])\s*([,.;:])+/g, '$1')
    .replace(/^[\s,.;:\-–—|]+/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Convierte frases en primera persona e informales a estilo técnico impersonal corporativo.
 */
function impersonalizeTechnicalSpanish(text: string): string {
  let s = text;

  const replacements: Array<[RegExp, string]> = [
    [/\bestuve\s+metid[oa]\s+en\s+/gi, 'se atendieron actividades técnicas en '],
    [/\bmetid[oa]\s+en\s+/gi, 'se atendieron actividades técnicas en '],
    [/\bestuve\s+revisando\s+(?:lo\s+del\s+|lo\s+de\s+)?/gi, 'se realizó la revisión técnica de '],
    [/\bestuve\s+validando\s+/gi, 'se ejecutó la validación técnica de '],
    [/\bestuve\s+probando\s+/gi, 'se ejecutaron pruebas sobre '],
    [/\bestuve\s+haciendo\s+/gi, 'se ejecutó '],
    [/\bestuve\s+trabajando\s+en\s+/gi, 'se atendieron actividades técnicas en '],
    [/\bestuve\s+apoyando\s+(?:en\s+)?/gi, 'se brindó apoyo técnico en '],
    [/\bestuve\s+analizando\s+/gi, 'se realizó el análisis técnico de '],
    [/\bestuve\s+viendo\s+/gi, 'se analizó '],
    [/\bentr[eé]\s+a\s+la\s+llamada\s+de\s+seguimiento/gi, 'se realizó sesión de seguimiento técnico'],
    [/\btuve\s+(?:una\s+)?llamada\s+de\s+seguimiento/gi, 'se realizó sesión de seguimiento técnico'],
    [/\btuve\s+(?:una\s+)?llamada/gi, 'se realizó llamada técnica'],
    [/\btuve\s+(?:una\s+)?sesi[oó]n\s+de\s+seguimiento/gi, 'se realizó sesión de seguimiento técnico'],
    [/\btuve\s+(?:una\s+)?sesi[oó]n/gi, 'se llevó a cabo sesión técnica'],
    [/\btuve\s+que\s+reiniciar\s+/gi, 'se realizó el reinicio de '],
    [/\btuve\s+que\s+corregir\s+/gi, 'se aplicó corrección en '],
    [/\btuve\s+que\s+ajustar\s+/gi, 'se realizó ajuste en '],
    [/\btuve\s+que\s+actualizar\s+/gi, 'se realizó la actualización de '],
    [/\btuve\s+que\s+validar\s+/gi, 'se efectuó la validación de '],
    [/\btuve\s+que\s+revisar\s+/gi, 'se efectuó la revisión de '],
    [/\btuve\s+que\s+/gi, 'se procedió a '],
    [/\bintegr[eé]\s+(?:la\s+rama\s+del\s+|la\s+rama\s+de\s+)?/gi, 'se realizó la integración de '],
    [/\brevis[eé]\s+(?:lo\s+del\s+|lo\s+de\s+)?/gi, 'se realizó la revisión técnica de '],
    [/\bvalid[eé]\s+/gi, 'se validó '],
    [/\bprob[eé]\s+/gi, 'se ejecutaron pruebas en '],
    [/\barm[eé]\s+(?:la\s+)?/gi, 'se elaboró la '],
    [/\bhice\s+(?:el\s+)?cierre\s+de\s+jornada/gi, 'se ejecutó el cierre operativo de jornada'],
    [/\bhice\s+(?:el\s+)?/gi, 'se ejecutó '],
    [/\bresolv[ií]\s+/gi, 'se resolvieron '],
    [/\bcorreg[ií]\s+/gi, 'se corrigieron '],
    [/\bencontramos\s+/gi, 'se identificó '],
    [/\bencontr[eé]\s+/gi, 'se identificó '],
    [/\bidentificamos\s+/gi, 'se identificó '],
    [/\bidentifiqu[eé]\s+/gi, 'se identificó '],
    [/\bdocumentamos\s+/gi, 'se documentó '],
    [/\bdocument[eé]\s+/gi, 'se documentó '],
    [/\bactualizamos\s+/gi, 'se actualizó '],
    [/\bactualic[eé]\s+/gi, 'se actualizó '],
    [/\bdesplegamos\s+/gi, 'se desplegó '],
    [/\bdesplegu[eé]\s+/gi, 'se desplegó '],
    [/\bliberamos\s+/gi, 'se liberó '],
    [/\bliber[eé]\s+/gi, 'se liberó '],
    [/\bapoy[eé]\s+/gi, 'se brindó apoyo técnico en '],
    [/\bme\s+puse\s+a\s+/gi, 'se procedió a '],
    [/\bestaba\s+lent[ií]simo/gi, 'presentó alta latencia'],
    [/\bviendo\s+por\s*qu[eé]\s+no\s+les\s+cuadraba\s+/gi, 'para el análisis de diferencias en '],
    [/\bno\s+les\s+cuadraba\s+/gi, 'presentaba diferencias en '],
    [/\bpara\s+que\s+pasaran\s+las\s+pruebas/gi, 'para estabilizar el entorno y completar satisfactoriamente las pruebas'],
    [/\b(?:s[ií]\s+)?qued[oó]\s+validado\s+/gi, 'se completó satisfactoriamente la validación de '],
    [/\bya\s+qued[oó]\s+integrado\s+y\s+desplegado(?:\s+satisfactoriamente)?/gi, 'concluyendo satisfactoriamente la integración y el despliegue'],
    [/\bya\s+qued[oó]\s+estable/gi, 'restableciendo la estabilidad operativa del servicio'],
    [/\bya\s+qued[oó]\s+listo/gi, 'concluyendo la atención satisfactoriamente'],
    [/\bya\s+quedaron\s+listas?\s+/gi, 'se completaron satisfactoriamente '],
    [/\bya\s+qued[oó]\s+/gi, 'quedó '],
    [/\blo\s+del\s+/gi, 'el '],
    [/\bde\s+ayer\b/gi, 'correspondiente'],
    [/\bse\s+resolvieron\s+un\s+/gi, 'se resolvió un '],
    [/\bse\s+resolvieron\s+el\s+/gi, 'se resolvió el '],
    [/\bse\s+resolvieron\s+la\s+/gi, 'se resolvió la '],
    [/\bse\s+corrigieron\s+el\s+/gi, 'se corrigió el '],
    [/\bse\s+corrigieron\s+la\s+/gi, 'se corrigió la '],
    [/\bse\s+corrigieron\s+un\s+/gi, 'se corrigió un '],
    [/\bde\s+el\s+/gi, 'del '],
    [/\bse\s+realiz[oó]\s+la\s+revisi[oó]n\s+t[eé]cnica\s+de\s+el\s+/gi, 'se realizó la revisión técnica del '],
    [/\bse\s+realiz[oó]\s+la\s+integraci[oó]n\s+de\s+el\s+/gi, 'se realizó la integración del '],
    [/\bse\s+realiz[oó]\s+el\s+reinicio\s+de\s+el\s+/gi, 'se realizó el reinicio del '],
  ];

  for (const [regex, replacement] of replacements) {
    s = s.replace(regex, replacement);
  }

  return fixTechnicalSpanishAccents(s)
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,.;:\-–—]+/, '')
    .trim();
}

/**
 * Redacta una descripción ejecutiva formal, técnica e impersonal (Acción + Contexto Técnico + Resultado)
 * para el campo CP001_DESCRIPCION_ACTIVIDAD_INPUT.
 * PROHIBIDO volcar el texto informal crudo de entrada.
 */
function synthesizeFormalDescription(
  block: string,
  matchedClient: string,
  matchedTask: string,
  ticketRef: string
): string {
  const norm = stripAccentsLower(block);
  const clientLabel = formatClientForTitle(matchedClient);
  const forClient = clientLabel ? ` para ${clientLabel}` : '';
  const withClient = clientLabel ? ` con el equipo de ${clientLabel}` : '';

  // Extraer identificador técnico normalizado (general para cualquier PREFIJO-NUMERO o Folio >= 3-4 dígitos)
  const primaryRef = ticketRef && ticketRef !== '0' ? normalizeTicketReference(ticketRef) : extractPrimaryTicketRef(block);
  const isStructuredPrefix = /^[A-Z]{2,6}-\d{3,}$/.test(primaryRef) && !primaryRef.startsWith('FOLIO-');
  const folioDigits = primaryRef.startsWith('FOLIO-') ? primaryRef.replace(/^FOLIO-/, '') : '';
  let techLabel = '';
  if (primaryRef !== '0') {
    if (/\bhotfix\b/i.test(norm) && isStructuredPrefix) {
      techLabel = `hotfix ${primaryRef}`;
    } else if (folioDigits) {
      techLabel = `Folio ${folioDigits}`;
    } else if (isStructuredPrefix) {
      techLabel = /\bticket\b/i.test(norm) ? `ticket ${primaryRef}` : primaryRef;
    } else {
      techLabel = primaryRef;
    }
  }

  // Extraer ambiente técnico
  let envPhrase = '';
  if (/\bpre[- ]?prod(?:uccion)?\b/i.test(norm)) {
    envPhrase = ' en ambiente Pre-Producción';
  } else if (/\bstaging\b/i.test(norm)) {
    envPhrase = ' en ambiente Staging';
  } else if (/\bambiente\s+de\s+qa\b|\bambiente\s+qa\b|\ben\s+qa\b/i.test(norm)) {
    envPhrase = ' en ambiente QA';
  } else if (/\bprod(?:uccion)?\b/i.test(norm) && !/\bpre[- ]?prod/i.test(norm)) {
    envPhrase = ' en ambiente de Producción';
  }

  // =========================================================================
  // PLANTILLAS EJECUTIVAS COMPUESTAS POR DOMINIO (ACCIÓN + CONTEXTO + RESULTADO)
  // =========================================================================

  // Caso 1: Revisión/Validación de Folio con pruebas de dispersión / reinicio de servicio
  if (/\bdispersi/i.test(norm) && (techLabel || /\bprueba|qa\b/i.test(norm))) {
    const subj = techLabel ? `del ${techLabel}` : 'del flujo de dispersión';
    const sentence1 = `Revisión técnica y validación ${subj}${forClient}${envPhrase || ' en ambiente QA'}.`;
    const details: string[] = [];
    if (/\breinici\w*\b/.test(norm) && /\bcolas?\b/.test(norm)) {
      details.push('Se realizó el reinicio del servicio de colas para estabilizar el entorno');
    } else if (/\breinici\w*\b/.test(norm)) {
      details.push('Se realizó el reinicio de servicios para estabilizar el entorno');
    } else if (/\blent\w*\b/.test(norm)) {
      details.push('Se atendió la latencia detectada en el entorno');
    }
    const flowOutcome = /\bflujo\s+principal\b/.test(norm)
      ? 'completar satisfactoriamente las pruebas del flujo principal de dispersión'
      : 'completar satisfactoriamente las pruebas de dispersión';
    const sentence2 =
      details.length > 0
        ? `${details.join(' ')} y ${flowOutcome}.`
        : `Se ejecutaron y validaron satisfactoriamente las pruebas de dispersión.`;
    return `${sentence1} ${sentence2}`;
  }

  // Caso 2: Llamada / Sesión de seguimiento con análisis de conciliación
  if (/\bconciliaci/i.test(norm) && /\b(?:llamada|sesion|reunion|seguimiento)\b/i.test(norm)) {
    const sentence1 = `Sesión de seguimiento técnico${withClient || forClient} para el análisis de diferencias en el reporte de conciliación.`;
    const findings: string[] = [];
    if (/\bfiltro\s+de\s+fechas?\b/.test(norm)) {
      findings.push('Se identificó un error en el filtro de fechas de la consulta');
    } else if (/\b(?:error|incidencia|diferencia|fallo)\b/.test(norm)) {
      findings.push('Se analizaron las incidencias detectadas en la consulta de conciliación');
    }
    if (/\b(?:evidencia|document\w*)\b/.test(norm)) {
      findings.push(
        findings.length > 0
          ? 'y se documentó la evidencia correspondiente'
          : 'Se documentó la evidencia técnica correspondiente'
      );
    }
    const sentence2 =
      findings.length > 0
        ? `${findings.join(' ')}.`
        : 'Se revisaron los hallazgos operativos y se acordaron las acciones de corrección.';
    return `${sentence1} ${sentence2}`;
  }

  // Caso 3: Integración de rama / hotfix + conflictos / hoja de liberación
  if (/\b(?:integr\w*|rama|hotfix|merge)\b/i.test(norm) && (/\bhoja\s+de\s+liberaci/i.test(norm) || /\bconflicto/i.test(norm) || /\bcontratiempo/i.test(norm))) {
    const target = techLabel ? `del ${techLabel}` : 'de la rama correspondiente';
    const parts: string[] = [`Integración de rama ${target}${forClient}`];
    if (/\bconflicto/i.test(norm)) {
      const configCtx = /\bconfiguraci/i.test(norm) ? ' en archivos de configuración' : '';
      const leaderCtx = /\blider\s+tecnico\b/.test(norm) ? ' junto con el líder técnico' : '';
      parts.push(`resolución de conflictos${configCtx}${leaderCtx}`);
    }
    if (/\bcontratiempo/i.test(norm) || (/\bdesarrollo\b/.test(norm) && /\berror/i.test(norm))) {
      parts.push('seguimiento y atención a los errores reportados con el equipo de desarrollo');
    }
    if (/\bhoja\s+de\s+liberaci/i.test(norm)) {
      parts.push('generación de la hoja de liberación correspondiente');
    }
    if (parts.length === 1) {
      return `${parts[0]}${envPhrase}, validando su correcta incorporación al repositorio.`;
    }
    const last = parts.pop();
    return `${parts.join(', ')} y ${last}.`;
  }

  // Caso 4: Revisión / actualización de certificados SSL
  if (/\b(?:certificado|ssl|tls)\b/i.test(norm)) {
    const action = /\b(?:actualiz|renov|instal)/i.test(norm)
      ? 'Revisión y actualización técnica de certificados SSL'
      : 'Revisión técnica de certificados SSL';
    const extra = /\b(?:nginx|balanceador)\b/i.test(norm) ? ' en balanceadores y servidores Nginx' : '';
    const outcome = /\b(?:vigencia|vencimiento|endpoint|valid)/i.test(norm)
      ? 'Verificación de vigencia y correcta operación de los servicios seguros.'
      : 'Se verificó el estado operativo y la correcta configuración de seguridad del entorno.';
    return `${action}${extra}${envPhrase}${forClient}. ${outcome}`;
  }

  // Caso 5: Cierre de jornada y/o Scrum + tablero
  if (/\b(?:scrum|daily|standup)\b/i.test(norm) && /\b(?:cierre|tablero)\b/i.test(norm)) {
    if (/\btablero\b/i.test(norm)) {
      return 'Ejecución del cierre operativo de jornada y actualización del estado de tareas en el tablero Scrum. Se concilió el avance diario y el seguimiento de entregables.';
    }
    return 'Participación en la sesión diaria de Scrum y ejecución del cierre operativo de cambios. Se realizó la alineación de avances y seguimiento de entregables de la jornada.';
  }

  // Caso 6: Llamada técnica para revisión de ticket
  if (/\b(?:llamada|videollamada)\b/i.test(norm) && techLabel) {
    return `Sesión de coordinación técnica con el equipo para la revisión y análisis del ${techLabel}${forClient}. Se evaluaron los detalles técnicos y los pasos de resolución.`;
  }

  // Caso 7: Sesión de seguimiento y pruebas QA con validación de liberación
  if (/\b(?:sesion|seguimiento)\b/i.test(norm) && /\b(?:prueba|qa\b)\b/i.test(norm)) {
    const libCtx = /\bliberaci/i.test(norm) ? ` para validar la liberación${envPhrase}` : envPhrase;
    return `Sesión de seguimiento y ejecución de pruebas QA${withClient || forClient}${libCtx}. Se verificaron los escenarios funcionales y los resultados operativos de la validación.`;
  }

  // Caso 8: Hilo de chat de integración/despliegue con logs/parche
  if (/\b(?:parche|logs?)\b/i.test(norm) && /\b(?:integr\w*|despleg\w*|pase)\b/i.test(norm)) {
    const target = techLabel ? ` del ${techLabel}` : '';
    return `Atención técnica, integración y despliegue${target}${forClient}${envPhrase}. Se realizó la revisión de logs, aplicación del parche en ambiente de pruebas y verificación exitosa del despliegue.`;
  }

  // Caso 9: Visto bueno a pase de versión
  if (/\b(?:visto\s+bueno|vobo|aprob\w*)\b/i.test(norm) && /\b(?:pase|version|liberaci)\b/i.test(norm)) {
    return `Validación operativa y otorgamiento de visto bueno para el pase de versión${forClient}${envPhrase}.`;
  }

  // =========================================================================
  // REESCRITURA IMPERSONAL GENERAL (NUNCA COPIA LITERAL)
  // =========================================================================
  let depurated = stripTemporalAndColloquialNoise(block);
  // Limpiar prefijos de tarjeta de tablero: "#XX-1234 Cliente - Integración..." -> "Integración..."
  let hadBoardClientPrefix = false;
  depurated = depurated.replace(/^#?[A-Z]{2,6}[-_]\d{3,}(?:-\d{3,})?\s*[-–—:|]?\s*/, '').trim();
  if (clientLabel) {
    const escapedClient = clientLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const clientPrefixRegex = new RegExp(`^${escapedClient}(?:\\s*[-–—:|]\\s*|\\s+)`, 'i');
    if (clientPrefixRegex.test(depurated)) {
      depurated = depurated.replace(clientPrefixRegex, '').trim();
      hadBoardClientPrefix = true;
    }
  }
  let rewritten = impersonalizeTechnicalSpanish(depurated);

  if (!rewritten || rewritten.length < 12) {
    const fallbackAction =
      matchedTask && matchedTask !== 'SELECCIONAR' && matchedTask !== 'OTRO'
        ? matchedTask.replace(/^FAB-/, '').toLowerCase()
        : 'actividades técnicas operativas';
    return `Ejecución y seguimiento de ${fallbackAction}${techLabel ? ` (${techLabel})` : ''}${forClient}${envPhrase}.`;
  }

  if (hadBoardClientPrefix && clientLabel && !stripAccentsLower(rewritten).includes(stripAccentsLower(clientLabel))) {
    rewritten = `${rewritten.replace(/\.+$/, '')}${forClient}`;
  }

  // Garantizar inicio en estilo impersonal corporativo si aún no comienza con sustantivo técnico o "Se "
  const startsFormal = /^(?:Se\s+|Revisi[oó]n|Validaci[oó]n|Integraci[oó]n|Ejecuci[oó]n|Atenci[oó]n|Sesi[oó]n|Llamada|An[aá]lisis|Actualizaci[oó]n|Configuraci[oó]n|Despliegue|Liberaci[oó]n|Resoluci[oó]n|Seguimiento|Cierre|Soporte|Participaci[oó]n|Documentaci[oó]n|Elaboraci[oó]n|Planeaci[oó]n|Capacitaci[oó]n|Investigaci[oó]n|Pruebas?\s+|Correcci[oó]n)/i.test(
    rewritten
  );

  if (!startsFormal) {
    const startsWithAcronym = /^[A-ZÁÉÍÓÚÑ]{2,}\b/.test(rewritten);
    const formattedTail = startsWithAcronym
      ? rewritten
      : rewritten.charAt(0).toLowerCase() + rewritten.slice(1);
    rewritten = `Atención y seguimiento técnico: ${formattedTail}`;
  } else {
    rewritten = rewritten.charAt(0).toUpperCase() + rewritten.slice(1);
  }

  // Normalizar puntuación final y eliminar espacios/comas residuales
  rewritten = rewritten
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/([,;:])+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!/[.!?]$/.test(rewritten)) {
    rewritten += '.';
  }

  return rewritten;
}

/**
 * Post-procesador de seguridad para garantizar que ninguna descripción (incluso generada por IA)
 * contenga prefijos internos de archivo ni marcas horarias crudas.
 */
function postSanitizeDescription(desc: string): string {
  if (!desc) return '';
  let clean = deduplicateTicketCodeInText(stripInternalWrapperLines(desc))
    .replace(/(?:^|\s)(?:de\s+(?:las?\s+)?)?\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\s*(?:-|–|—|a\s+(?:las?\s+)?|hasta\s+(?:las?\s+)?)\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\s*[-–—:|,]?/gi, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  clean = fixTechnicalSpanishAccents(clean);
  if (!clean) return '';
  clean = clean.charAt(0).toUpperCase() + clean.slice(1);
  if (!/[.!?]$/.test(clean)) clean += '.';
  return clean;
}

function buildCleanDescription(block: string): string {
  return stripTemporalAndColloquialNoise(block);
}

/**
 * Sintetiza un título ejecutivo claro, profesional y bien redactado combinando:
 * acción principal + identificador técnico (folio/ticket/hotfix) + complemento + cliente.
 * PROHIBIDO cortar literalmente los primeros caracteres del párrafo.
 */
function synthesizeExecutiveTitle(
  block: string,
  matchedClient: string,
  matchedTask: string,
  ticketRef: string
): string {
  const norm = stripAccentsLower(block);

  // 1. Extraer identificador técnico normalizado con contexto (general para cualquier PREFIJO-NUMERO o Folio >= 3-4 dígitos)
  const primaryRef = ticketRef && ticketRef !== '0' ? normalizeTicketReference(ticketRef) : extractPrimaryTicketRef(block);
  const isStructuredPrefix = /^[A-Z]{2,6}-\d{3,}$/.test(primaryRef) && !primaryRef.startsWith('FOLIO-');
  const folioDigits = primaryRef.startsWith('FOLIO-') ? primaryRef.replace(/^FOLIO-/, '') : '';
  const hasHotfixWord = /\bhotfix\b/i.test(norm);
  let techLabel = '';
  if (primaryRef !== '0') {
    if (hasHotfixWord && isStructuredPrefix) {
      techLabel = `hotfix ${primaryRef}`;
    } else if (folioDigits) {
      techLabel = `Folio ${folioDigits}`;
    } else if (isStructuredPrefix) {
      techLabel = /\bticket\b/i.test(norm) ? `ticket ${primaryRef}` : primaryRef;
    } else {
      techLabel = primaryRef;
    }
  }

  // 2. Detectar ambiente si se menciona explícitamente
  let envLabel = '';
  if (/\bpre[- ]?prod(?:uccion)?\b/i.test(norm)) {
    envLabel = 'en Pre-Producción';
  } else if (/\bstaging\b/i.test(norm)) {
    envLabel = 'en Staging';
  } else if (/\bprod(?:uccion)?\b/i.test(norm) && !/\bpre[- ]?prod/i.test(norm)) {
    envLabel = 'en Producción';
  }

  // 3. Detectar componentes semánticos de acción (en orden de prioridad ejecutiva)
  const components: string[] = [];
  let usedTechLabel = false;

  const pushUnique = (phrase: string) => {
    const pNorm = stripAccentsLower(phrase);
    if (!components.some((c) => stripAccentsLower(c).includes(pNorm) || pNorm.includes(stripAccentsLower(c)))) {
      components.push(phrase);
    }
  };

  // A. Certificados SSL / Infraestructura
  if (/\b(?:certificado|ssl|tls)\b/i.test(norm)) {
    const verb = /\b(?:actualiz|renov|instal)/i.test(norm) ? 'Actualización' : 'Revisión';
    pushUnique(`${verb} de certificados SSL${envLabel ? ` ${envLabel}` : ''}`);
  } else if (/\b(?:nginx|balanceador|infraestructura|servidor(?:es)?)\b/i.test(norm)) {
    pushUnique(`Revisión de infraestructura${envLabel ? ` ${envLabel}` : ''}`);
  }

  // B. Integración / Hotfix / Rama / Merge
  if (/\b(?:integr\w*|merge\w*|pull\s+request|rama\w*|hotfix)\b/i.test(norm)) {
    if (techLabel) {
      pushUnique(`Integración ${techLabel}`);
      usedTechLabel = true;
    } else {
      pushUnique('Integración de rama');
    }
  }

  // C. Hoja de liberación
  if (/\bhoja\s+de\s+liberaci/i.test(norm)) {
    pushUnique(components.length > 0 ? 'hoja de liberación' : 'Elaboración de hoja de liberación');
  }

  // D. Llamadas / Sesiones con clientes o equipo
  if (/\b(?:llamada\w*|videollamada\w*|call)\b/i.test(norm)) {
    if (/\b(?:seguimiento|conciliaci\w*)/i.test(norm)) {
      pushUnique('Llamada de seguimiento');
    } else if (/\b(?:tecnic\w*|equipo|dev\b|dba\b|arquitect\w*)/i.test(norm)) {
      pushUnique('Llamada técnica');
    } else {
      pushUnique('Llamada con cliente');
    }
  } else if (/\b(?:scrum|daily|standup)\b/i.test(norm)) {
    if (/\bcierre\b/i.test(norm) && /\btablero\b/i.test(norm)) {
      pushUnique('Cierre de jornada');
      pushUnique('actualización de tablero Scrum');
    } else if (/\btablero\b/i.test(norm) && /\bactualiz\w*/i.test(norm)) {
      pushUnique('Actualización de tablero Scrum');
    } else {
      pushUnique('Sesión de Scrum diaria');
    }
  } else if (/\b(?:sesion\w*|reunion\w*|junta\w*)\b/i.test(norm)) {
    pushUnique(/\bseguimiento\b/i.test(norm) ? 'Sesión de seguimiento' : 'Sesión técnica');
  }

  // E. Revisión / Validación directa de Folio o Ticket (cuando no fue Integración ni SSL)
  if (
    !usedTechLabel &&
    techLabel &&
    /\b(?:revis\w*|valid\w*|verific\w*|analis\w*|analiz\w*|atend\w*|resolv\w*|correg\w*|incidencia\w*|error\w*|bug\w*|soporte)\b/i.test(norm)
  ) {
    const verb = /\b(?:resolv\w*|correg\w*|solucion\w*)/i.test(norm)
      ? 'Resolución'
      : /\b(?:atend\w*|soporte)/i.test(norm)
      ? 'Atención'
      : 'Revisión';
    pushUnique(`${verb} ${techLabel}`);
    usedTechLabel = true;
  }

  // F. Pruebas específicas (dispersión, pagos, regresión, integrales, QA)
  if (/\b(?:prueba\w*|qa\b|regresi\w*|testing)\b/i.test(norm)) {
    let qaPhrase = 'pruebas QA';
    if (/\bdispersi/i.test(norm)) {
      qaPhrase = 'pruebas de dispersión';
    } else if (/\b(?:pasarela|pago)/i.test(norm)) {
      qaPhrase = 'pruebas de pasarela de pagos';
    } else if (/\bautenticaci|login\b/i.test(norm)) {
      qaPhrase = 'pruebas de autenticación';
    } else if (/\bintegral/i.test(norm)) {
      qaPhrase = 'pruebas integrales QA';
    } else if (/\bregresi/i.test(norm)) {
      qaPhrase = 'pruebas de regresión QA';
    }
    pushUnique(components.length > 0 ? qaPhrase : qaPhrase.charAt(0).toUpperCase() + qaPhrase.slice(1));
  }

  // G. Conciliación / Liberación / Pase / Cierre / Otros
  if (/\bconciliaci/i.test(norm)) {
    pushUnique(components.length > 0 ? 'conciliación' : 'Conciliación operativa');
  }

  if (/\b(?:visto\s+bueno|vobo|aprob)\b/i.test(norm) && /\b(?:pase|version|liberaci|pr\b)/i.test(norm)) {
    pushUnique('Visto bueno de pase a Producción');
  } else if (
    !/\bhoja\s+de\s+liberaci/i.test(norm) &&
    /\b(?:liberaci|despliegue|deploy|pase\s+(?:a|de))\b/i.test(norm)
  ) {
    const libLabel = envLabel ? `liberación ${envLabel}` : 'liberación QA';
    pushUnique(components.length > 0 ? libLabel : libLabel.charAt(0).toUpperCase() + libLabel.slice(1));
  }

  if (/\bcierre\b/i.test(norm)) {
    if (/\btablero\b/i.test(norm)) {
      pushUnique('Cierre de jornada');
      pushUnique('actualización de tablero Scrum');
    } else if (/\b(?:jornada|dia|operativo|cambios|bitacora)\b/i.test(norm)) {
      pushUnique(components.length > 0 ? 'cierre operativo' : 'Cierre de jornada');
    }
  }

  if (components.length === 0) {
    if (/\b(?:capacitaci|inducci)\b/i.test(norm)) {
      pushUnique('Capacitación e inducción');
    } else if (/\b(?:planeaci|planning|estimaci)\b/i.test(norm)) {
      pushUnique('Planeación de actividades');
    } else if (/\b(?:investigaci|analisis\s+tecnico)\b/i.test(norm)) {
      pushUnique('Investigación técnica');
    } else if (/\b(?:documentaci|manual|guia)\b/i.test(norm)) {
      pushUnique('Documentación técnica');
    } else if (/\b(?:incidencia|error|bug|soporte|parche)\b/i.test(norm)) {
      pushUnique(techLabel ? `Atención de incidencia ${techLabel}` : 'Soporte y resolución de incidencias');
      if (techLabel) usedTechLabel = true;
    } else if (techLabel) {
      pushUnique(`Seguimiento ${techLabel}`);
      usedTechLabel = true;
    }
  }

  // Fallback limpio si ningún patrón específico aplicó (sin muletillas ni horarios)
  let baseTitle = '';
  if (components.length > 0) {
    const topComponents = components.slice(0, 2);
    baseTitle = topComponents
      .map((c, idx) => (idx === 0 ? c.charAt(0).toUpperCase() + c.slice(1) : c.charAt(0).toLowerCase() + c.slice(1)))
      .join(' y ');

    // Si hay un identificador técnico importante no incluido aún y el título es corto, incorporarlo
    if (techLabel && !usedTechLabel && baseTitle.length < 40) {
      baseTitle = `${baseTitle} (${techLabel})`;
    }
  } else {
    // Depurar muletillas, horas y referencias conversacionales antes de extraer la acción central
    const depurated = buildCleanDescription(block)
      .replace(/^(?:(?:en\s+la\s+(?:manana|mañana|tarde|noche)|por\s+la\s+(?:manana|mañana|tarde|noche)|despues\s+de\s+comer|después\s+de\s+comer|luego\s+de\s+comer|al\s+final(?:\s+del\s+d[ií]a)?|al\s+inicio(?:\s+del\s+d[ií]a)?|luego|despues|después|tambien|también|hoy)\s*,?\s*)+/gi, '')
      .replace(/^(?:me\s+fui\s+por\s+un\s+caf[eé]\s+y\s+|y\s+)/i, '')
      .replace(/^(?:de\s+(?:las?\s+)?)?\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:-|–|—|a\s+(?:las?\s+)?|hasta\s+(?:las?\s+)?)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*[-–—:|,]?\s*/i, '')
      .replace(/^(?:a\s+las?\s+)\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*,?\s*/i, '')
      .replace(/^(?:estuve|me\s+puse\s+a|hice|tuve\s+una?)\s+/i, '')
      .replace(/[.!?].*$/, '')
      .trim();

    const words = depurated.split(/\s+/).filter(Boolean).slice(0, 8);
    if (words.length >= 2) {
      baseTitle = words.join(' ');
      baseTitle = baseTitle.charAt(0).toUpperCase() + baseTitle.slice(1);
    } else if (matchedTask && matchedTask !== 'SELECCIONAR' && matchedTask !== 'OTRO') {
      baseTitle = matchedTask
        .replace(/^FAB-/, '')
        .toLowerCase()
        .replace(/^\w/, (ch) => ch.toUpperCase());
    } else {
      baseTitle = 'Seguimiento de actividad operativa';
    }
  }

  // 4. Anexar cliente al final con guion ejecutivo si existe y no está ya mencionado
  const clientLabel = formatClientForTitle(matchedClient);
  if (clientLabel && !stripAccentsLower(baseTitle).includes(stripAccentsLower(clientLabel))) {
    return `${baseTitle} - ${clientLabel}`;
  }

  return baseTitle;
}

/**
 * Detecta si un documento corresponde a una Minuta de Reunión o Informe Técnico Operativo
 * que debe consolidarse en UNA SOLA actividad ejecutiva sin fragmentar subtemas horarios internos.
 */
function isStructuredMeetingMinute(text: string, fileName?: string): boolean {
  const combinedNorm = stripAccentsLower(`${fileName || ''}\n${text}`);

  const hasMinutaKeyword = /\bminuta\b/.test(combinedNorm);
  const hasInformeKeyword = /\binforme\s+(?:tecnico|ejecutivo|operativo)\b/.test(combinedNorm);

  let structuralSignals = 0;
  if (/\bdatos\s+generales\s+de\s+la\s+(?:reunion|sesion|llamada)\b/.test(combinedNorm)) structuralSignals++;
  if (/\b(?:cliente\s*\/\s*cuenta|cuenta\s*\/\s*cliente)\b/.test(combinedNorm)) structuralSignals++;
  if (/\bduracion\s+efectiva\b/.test(combinedNorm)) structuralSignals++;
  if (/\bfolio\s+de\s+seguimiento\b/.test(combinedNorm)) structuralSignals++;
  if (/\bobjetivo\s+de\s+la\s+(?:llamada|sesion|reunion)\b/.test(combinedNorm)) structuralSignals++;
  if (/\b(?:acuerdos\s+y\s+compromisos|acuerdos\s*:|orden\s+del\s+dia|temas\s+tratados|participantes\s*:)\b/.test(combinedNorm)) {
    structuralSignals++;
  }
  if (/\b(?:resumen\s+ejecutivo|cierre\s+operativo|validaciones\s+tecnicas|estatus\s+final)\b/.test(combinedNorm)) {
    structuralSignals++;
  }

  if (hasMinutaKeyword && structuralSignals >= 1) return true;
  if (hasInformeKeyword && structuralSignals >= 2) return true;
  if (structuralSignals >= 3) return true;
  return false;
}

/**
 * Extrae el bloque de texto bajo un encabezado de sección dentro de una minuta estructurada.
 */
function extractMinuteSection(text: string, sectionHeaderRegex: RegExp): string {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const stopHeaderRegex =
    /^(?:\d+[\.\)]\s*)?(?:datos\s+generales|objetivo|desarrollo|temas\s+tratados|validaciones|hallazgos|acuerdos|compromisos|conclusiones|cierre|estatus|participantes|agenda|resumen|proximos\s+pasos|seguimiento)\b/i;

  for (let i = 0; i < lines.length; i++) {
    const normLine = stripAccentsLower(lines[i]);
    if (sectionHeaderRegex.test(normLine)) {
      const inlineAfterColon = lines[i].includes(':') ? lines[i].split(':').slice(1).join(':').trim() : '';
      const collected: string[] = [];
      if (inlineAfterColon.length > 8) {
        collected.push(inlineAfterColon);
      }
      for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
        const nextNorm = stripAccentsLower(lines[j]);
        if (stopHeaderRegex.test(nextNorm) && collected.length > 0) break;
        // Omitir sub-timestamps de tabla de agenda al extraer prosa de objetivo/acuerdos
        if (/^(?:horario|duracion\s+efectiva|cliente\s*\/\s*cuenta|folio\s+de\s+seguimiento|fecha)\b/i.test(nextNorm)) {
          break;
        }
        collected.push(lines[j].replace(/^[-*•▪▸►\s]+/, '').trim());
      }
      const joined = collected.join(' ').replace(/\s{2,}/g, ' ').trim();
      if (joined) return joined;
    }
  }
  return '';
}

/**
 * Extrae una actividad ejecutiva consolidada de una Minuta de Sesión Técnica / Informe Operativo.
 */
function parseStructuredMeetingMinute(
  text: string,
  fileName: string,
  sourceLabel: string,
  clients: string[],
  tasks: string[]
) {
  const normText = stripAccentsLower(text);
  const normAll = stripAccentsLower(`${fileName}\n${text}`);

  // 1. Cliente: Priorizar campo tabular "Cliente / Cuenta:" y luego catálogo completo + nombre de archivo
  let matchedClient = 'SIN CLIENTE';
  const clientFieldMatch = text.match(
    /(?:cliente\s*\/\s*cuenta|cuenta\s*\/\s*cliente|cliente|cuenta)\s*:?\s*([^\r\n]+)/i
  );
  if (clientFieldMatch && clientFieldMatch[1]) {
    const fieldCandidate = clientFieldMatch[1].trim();
    matchedClient = matchClientFromCatalog(fieldCandidate, clients);
  }
  if (matchedClient === 'SIN CLIENTE') {
    matchedClient = matchClientFromCatalog(`${text}\n${fileName}`, clients);
  }

  // 2. Folio / Ticket: Priorizar "Folio de Seguimiento:" / "Folio:" / "Ticket:"
  let ticketRef = '0';
  let folioDisplay = '';
  const folioFieldMatch = text.match(
    /(?:folio\s+de\s+seguimiento|no\.?\s*de\s*folio|folio|ticket\s+de\s+seguimiento|ticket)\s*:?\s*#?\s*([A-Z]{2,5}[-_ ]?\d+|\d{3,})\b/i
  );
  if (folioFieldMatch && folioFieldMatch[1]) {
    const rawCode = folioFieldMatch[1].toUpperCase().replace(/\s+/, '-');
    ticketRef = rawCode;
    folioDisplay = /^\d+$/.test(rawCode) ? `Folio ${rawCode}` : rawCode;
  } else {
    const fallbackCode = text.match(/\b((?:INC|DEV|INF|REQ|BUG|PR|RFC)[-_ ]?\d+)\b/i);
    if (fallbackCode) {
      ticketRef = fallbackCode[1].toUpperCase().replace(/\s+/, '-');
      folioDisplay = ticketRef;
    }
  }

  // 3. Duración Efectiva o Rango Global de la Reunión (sin fragmentar subtemas horarios)
  let resolution: TemporalResolutionResult | null = null;

  // 3A. Campo explícito "Duración Efectiva:" / "Duración Total:" / "Tiempo Efectivo:"
  const durFieldMatch = text.match(
    /(?:duraci[oó]n\s+efectiva|duraci[oó]n\s+total|tiempo\s+efectivo|duraci[oó]n)\s*:?\s*([^\r\n]+)/i
  );
  if (durFieldMatch && durFieldMatch[1]) {
    const durVal = durFieldMatch[1].trim();
    // 1) Formato estricto HH:MM:SS (ej. "02:30:00") siempre es duración exacta
    const hhmmssStrict = durVal.match(/\b(\d{1,2}):(\d{2}):(\d{2})\b/);
    if (hhmmssStrict) {
      const h = parseInt(hhmmssStrict[1], 10) || 0;
      const m = parseInt(hhmmssStrict[2], 10) || 0;
      const s = parseInt(hhmmssStrict[3], 10) || 0;
      const totalSec = h * 3600 + m * 60 + s;
      if (totalSec > 0 && totalSec <= 14 * 3600) {
        resolution = formatSecToTemporalResult(totalSec, 'tiempo_declarado');
      }
    }
    // 2) Rango horario o duración textual en español (ej. "2 horas 30 minutos", "10:00 a 12:30", "2.5 hrs")
    if (!resolution) {
      const parsedDur = resolveActivityDurationUniversal(durVal);
      if (parsedDur.method !== 'accion_atomica') {
        resolution = parsedDur;
      }
    }
    // 3) Fallback a HH:MM sin rango (ej. "Duración Efectiva: 02:30")
    if (!resolution) {
      const hhmmOnly = durVal.match(/^\s*(\d{1,2}):(\d{2})\b/);
      if (hhmmOnly) {
        const h = parseInt(hhmmOnly[1], 10) || 0;
        const m = parseInt(hhmmOnly[2], 10) || 0;
        const totalSec = h * 3600 + m * 60;
        if (totalSec > 0 && totalSec <= 14 * 3600) {
          resolution = formatSecToTemporalResult(totalSec, 'tiempo_declarado');
        }
      }
    }
  }

  // 3B. Campo global "Horario:" / "Hora:" (ej. "10:00 a 12:30")
  if (!resolution) {
    const horarioFieldMatch = text.match(/(?:horario(?:\s+de\s+sesi[oó]n)?|hora\s+de\s+reuni[oó]n)\s*:?\s*([^\r\n]+)/i);
    if (horarioFieldMatch && horarioFieldMatch[1]) {
      const parsedHorario = resolveActivityDurationUniversal(horarioFieldMatch[1]);
      if (parsedHorario.method !== 'accion_atomica') {
        resolution = parsedHorario;
      }
    }
  }

  // 3C. Envolvente global de toda la minuta
  if (!resolution) {
    resolution = resolveActivityDurationUniversal(text);
  }

  // 4. Tipo de tarea: Clasificar como FAB-LLAMADAS/SESIONES CON CLIENTES
  const preferredTask = 'FAB-LLAMADAS/SESIONES CON CLIENTES';
  const matchedTask = tasks.includes(preferredTask) ? preferredTask : 'SELECCIONAR';

  // 5. Título ejecutivo consolidado
  const clientForMinuteTitle =
    matchedClient !== 'SIN CLIENTE' && matchedClient !== 'TODOS'
      ? matchedClient === matchedClient.toUpperCase() && !matchedClient.includes(' ')
        ? matchedClient
        : formatClientForTitle(matchedClient)
      : '';

  let motivePhrase = '';
  if (/\b(?:validaci\w*\s+de\s+liberaci\w*|liberaci\w*|pase\s+a\s+prod|despliegue)\b/.test(normText)) {
    motivePhrase = 'y validación de liberación';
  } else if (/\b(?:pruebas?\s+integral|pruebas?\s+qa|qa\b|regresi\w*)\b/.test(normText)) {
    motivePhrase = 'y validación de pruebas QA';
  } else if (/\bconciliaci\w*\b/.test(normText)) {
    motivePhrase = 'y seguimiento de conciliación';
  } else if (/\b(?:arquitectura|infraestructura|certificado|ssl)\b/.test(normText)) {
    motivePhrase = 'y revisión de infraestructura';
  } else if (/\b(?:integraci\w*|hotfix|rama)\b/.test(normText)) {
    motivePhrase = 'e integración técnica';
  } else if (/\b(?:seguimiento|avance|revision)\b/.test(normText)) {
    motivePhrase = 'y seguimiento operativo';
  }

  const titleCoreParts = ['Minuta de sesión técnica'];
  if (motivePhrase) titleCoreParts.push(motivePhrase);
  if (folioDisplay) titleCoreParts.push(folioDisplay);
  const executiveTitle = clientForMinuteTitle
    ? `${titleCoreParts.join(' ')} - ${clientForMinuteTitle}`
    : titleCoreParts.join(' ');

  // 6. Descripción ejecutiva formal de 2 oraciones (Objetivo + Validaciones técnicas + Cierre operativo)
  const objetivoRaw = extractMinuteSection(text, /^(?:\d+[\.\)]\s*)?objetivo(?:\s+de\s+la\s+(?:llamada|sesion|reunion))?/i);
  const acuerdosRaw = extractMinuteSection(text, /^(?:\d+[\.\)]\s*)?(?:acuerdos|conclusiones|cierre|estatus|proximos\s+pasos)/i);

  const clientCtx = clientForMinuteTitle ? ` con ${clientForMinuteTitle}` : '';
  const folioCtx = folioDisplay ? ` respecto al ${folioDisplay}` : '';
  const envCtx = /\bpre[- ]?prod/i.test(normText)
    ? ' en ambiente Pre-Producción'
    : /\bstaging\b/i.test(normText)
    ? ' en ambiente Staging'
    : /\bambiente\s+(?:de\s+)?qa\b|\ben\s+qa\b/i.test(normText)
    ? ' en ambiente QA'
    : /\bprod(?:uccion)?\b/i.test(normText) && !/\bpre[- ]?prod/i.test(normText)
    ? ' en ambiente de Producción'
    : '';

  let sentence1 = '';
  const cleanObj =
    objetivoRaw && objetivoRaw.length >= 15
      ? impersonalizeTechnicalSpanish(stripTemporalAndColloquialNoise(objetivoRaw))
          .replace(/\.+$/, '')
          .trim()
      : '';
  if (cleanObj.length >= 12) {
    const objLower = cleanObj.charAt(0).toLowerCase() + cleanObj.slice(1);
    const trimmedObj = objLower.length > 150 ? objLower.slice(0, 147).replace(/\s+\S*$/, '') : objLower;
    sentence1 = `Sesión técnica${clientCtx}${folioCtx} enfocada en ${trimmedObj}.`;
  } else if (/\bliberaci\w*\b/.test(normAll)) {
    sentence1 = `Sesión técnica${clientCtx}${folioCtx} para la revisión y validación de la liberación${envCtx}.`;
  } else {
    sentence1 = `Sesión técnica de seguimiento${clientCtx}${folioCtx} para la revisión de avances y validaciones operativas${envCtx}.`;
  }

  const validationPieces: string[] = [];
  if (/\b(?:prueba|validaci|verific|endpoint|flujo|escenario|qa\b)\b/.test(normText)) {
    validationPieces.push('Se ejecutaron las validaciones técnicas y verificaciones funcionales acordadas');
  } else {
    validationPieces.push('Se revisaron los puntos técnicos de la agenda y los acuerdos operativos');
  }

  let closurePiece = '';
  if (/\bsin\s+(?:bloqueos?|incidencias?|pendientes?\s+criticos?)\b/.test(normText) || /\b(?:exitos|satisfactori|visto\s+bueno|aprobad)\b/.test(normText)) {
    closurePiece = 'concluyendo el cierre operativo satisfactoriamente y sin bloqueos.';
  } else if (acuerdosRaw && acuerdosRaw.length >= 15) {
    const cleanAcuerdo = impersonalizeTechnicalSpanish(stripTemporalAndColloquialNoise(acuerdosRaw))
      .replace(/\.+$/, '')
      .trim();
    const acLower = cleanAcuerdo.charAt(0).toLowerCase() + cleanAcuerdo.slice(1);
    const shortAc = acLower.length > 120 ? acLower.slice(0, 117).replace(/\s+\S*$/, '') : acLower;
    closurePiece = `documentando los acuerdos de cierre: ${shortAc}.`;
  } else {
    closurePiece = 'consolidando los acuerdos y el cierre operativo correspondiente sin bloqueos.';
  }

  const sentence2 = `${validationPieces[0]}, ${closurePiece}`;
  const description = postSanitizeDescription(`${sentence1} ${sentence2}`);

  return {
    id: `act-${Date.now()}-1`,
    project: executiveTitle,
    client: matchedClient,
    category: matchedTask,
    hours: resolution.hoursDecimal,
    timeFormatted: resolution.timeFormatted,
    description,
    ticketReference: ticketRef,
    sourceEvidence: `${sourceLabel} (minuta_tecnica)`,
  };
}

interface ExtractedActivityItem {
  id: string;
  project: string;
  client: string;
  category: string;
  hours: number;
  timeFormatted: string;
  description: string;
  ticketReference: string;
  sourceEvidence: string;
}

function parseHHMMSSToSeconds(tf: string | undefined): number {
  if (!tf || !tf.includes(':')) return 0;
  const parts = tf.split(':').map((p) => parseInt(p, 10) || 0);
  return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
}

function secondsToHHMMSS(totalSec: number): string {
  const safe = Math.max(60, Math.round(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function extractCanonicalTicketIdentity(act: ExtractedActivityItem): {
  numericKey: string;
  structuredCode: string;
} {
  const normRef = normalizeTicketReference(act.ticketReference);
  const combined = `${normRef !== '0' ? normRef : ''} ${act.project || ''} ${act.description || ''}`;

  let structuredCode = '';
  if (/^[A-Z]{2,6}-\d{3,}$/.test(normRef) && !normRef.startsWith('FOLIO-')) {
    structuredCode = normRef;
  } else {
    const extracted = extractPrimaryTicketRef(combined);
    if (/^[A-Z]{2,6}-\d{3,}$/.test(extracted) && !extracted.startsWith('FOLIO-')) {
      structuredCode = extracted;
    }
  }

  let numericKey = '';
  if (normRef !== '0') {
    const digitsInRef = normRef.match(/(\d{3,})$/);
    if (digitsInRef) numericKey = digitsInRef[1];
  }
  if (!numericKey && structuredCode) {
    const digitsInStructured = structuredCode.match(/(\d{3,})$/);
    if (digitsInStructured) numericKey = digitsInStructured[1];
  }
  if (!numericKey) {
    const extracted = extractPrimaryTicketRef(combined);
    const digits = extracted.match(/(\d{3,})$/);
    if (digits) numericKey = digits[1];
  }

  return { numericKey, structuredCode };
}

function scoreTicketReference(ref: string): number {
  const norm = normalizeTicketReference(ref);
  if (norm === '0') return 0;
  if (/^[A-Z]{2,6}-\d{3,}$/.test(norm) && !norm.startsWith('FOLIO-')) return 3;
  if (/^FOLIO-\d{3,}$/.test(norm)) return 2;
  if (/^\d{3,}$/.test(norm)) return 1;
  return 1;
}

function scoreCategorySpecificity(cat: string): number {
  if (!cat || cat === 'SELECCIONAR' || cat === 'SIN TIPO DE TAREA') return 0;
  if (cat === 'OTRO' || cat === 'FAB-ACTIVIDAD EXPRESS') return 1;
  return 3;
}

function mergeCorporateDescriptions(descA: string, descB: string): string {
  const cleanA = postSanitizeDescription(descA || '');
  const cleanB = postSanitizeDescription(descB || '');
  if (!cleanA) return cleanB;
  if (!cleanB) return cleanA;

  const baseDesc = cleanA.length >= cleanB.length ? cleanA : cleanB;
  const secondaryDesc = cleanA.length >= cleanB.length ? cleanB : cleanA;

  const stop = new Set([
    'se', 'el', 'la', 'los', 'las', 'de', 'del', 'en', 'para', 'por', 'con', 'un', 'una',
    'y', 'o', 'a', 'al', 'su', 'sus', 'como', 'sobre', 'mediante', 'correspondiente',
    'tecnico', 'tecnica', 'tecnicos', 'tecnicas', 'operativo', 'operativa', 'folio', 'ticket',
    'realizo', 'ejecuto', 'atencion', 'seguimiento', 'actividad', 'actividades', 'cliente',
  ]);

  const getContentWords = (s: string) =>
    stripAccentsLower(s)
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !stop.has(w) && !/^\d+$/.test(w));

  const baseWords = new Set(getContentWords(baseDesc));
  const baseSentences = baseDesc
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const secondarySentences = secondaryDesc
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const mergedSentences = [...baseSentences];
  let addedFromSecondary = 0;
  for (const rawSent of secondarySentences) {
    if (addedFromSecondary >= 1 || mergedSentences.length >= 4) break;
    const sent = rawSent
      .replace(/^Atenci[oó]n\s+y\s+seguimiento\s+t[eé]cnico\s*:\s*/i, '')
      .trim();
    if (sent.length < 20) continue;
    const words = getContentWords(sent);
    if (words.length < 2) continue;
    const overlapCount = words.filter((w) => baseWords.has(w)).length;
    const overlapRatio = overlapCount / words.length;
    if (overlapRatio < 0.55) {
      const formattedSent = sent.charAt(0).toUpperCase() + sent.slice(1);
      mergedSentences.push(formattedSent);
      words.forEach((w) => baseWords.add(w));
      addedFromSecondary++;
    }
  }

  return postSanitizeDescription(mergedSentences.join(' '));
}

/**
 * Deduplicación general de entidades: agrupa actividades provenientes de uno o varios archivos que compartan
 * el mismo identificador técnico normalizado (folio de >= 4 dígitos o código PREFIJO-NUMERO).
 * Si una actividad posee un cliente válido del catálogo y la otra quedó como "SIN CLIENTE", las fusiona conservando
 * el cliente válido, la mayor duración declarada (sin sumar) y los detalles técnicos complementarios.
 */
function deduplicateBatchActivities(activities: ExtractedActivityItem[]): ExtractedActivityItem[] {
  if (!activities || activities.length <= 1) {
    return (activities || []).map((a) => ({
      ...a,
      ticketReference: normalizeTicketReference(a.ticketReference),
      project: deduplicateTicketCodeInText(a.project),
      description: postSanitizeDescription(a.description),
    }));
  }

  const mergedList: ExtractedActivityItem[] = [];

  for (const rawItem of activities) {
    const incoming: ExtractedActivityItem = {
      ...rawItem,
      ticketReference: normalizeTicketReference(rawItem.ticketReference),
      project: deduplicateTicketCodeInText(rawItem.project),
      description: postSanitizeDescription(rawItem.description),
    };

    const incClientKey =
      incoming.client && incoming.client !== 'SIN CLIENTE' && incoming.client !== 'TODOS'
        ? stripAccentsLower(incoming.client).trim()
        : '';
    const incTicket = extractCanonicalTicketIdentity(incoming);

    let matchIndex = -1;
    if (incTicket.numericKey || incTicket.structuredCode) {
      matchIndex = mergedList.findIndex((existing) => {
        const exClientKey =
          existing.client && existing.client !== 'SIN CLIENTE' && existing.client !== 'TODOS'
            ? stripAccentsLower(existing.client).trim()
            : '';
        const exTicket = extractCanonicalTicketIdentity(existing);

        const clientsCompatible = !incClientKey || !exClientKey || incClientKey === exClientKey;
        if (!clientsCompatible) return false;

        // Caso 1: Mismo código alfanumérico estructurado (ej. "DEV-2190" == "DEV-2190")
        if (incTicket.structuredCode && exTicket.structuredCode && incTicket.structuredCode === exTicket.structuredCode) {
          return true;
        }

        // Caso 2: Mismo núcleo numérico de >= 4 dígitos (ej. "7628", "FOLIO-7628" y "FS-7628"),
        // incluyendo cuando una fuente detectó cliente válido y la otra quedó en "SIN CLIENTE"
        if (
          incTicket.numericKey &&
          exTicket.numericKey &&
          incTicket.numericKey.length >= 4 &&
          incTicket.numericKey === exTicket.numericKey
        ) {
          return true;
        }

        // Caso 3: Mismo núcleo numérico de 3 dígitos cuando ambos comparten el mismo cliente válido
        if (
          incClientKey &&
          exClientKey &&
          incClientKey === exClientKey &&
          incTicket.numericKey &&
          exTicket.numericKey &&
          incTicket.numericKey === exTicket.numericKey
        ) {
          return true;
        }

        return false;
      });
    }

    if (matchIndex === -1) {
      mergedList.push(incoming);
      continue;
    }

    const existing = mergedList[matchIndex];
    const exSec = parseHHMMSSToSeconds(existing.timeFormatted);
    const incSec = parseHHMMSSToSeconds(incoming.timeFormatted);
    const maxSec = Math.max(exSec, incSec, 60);

    const bestTicketRef =
      scoreTicketReference(incoming.ticketReference) > scoreTicketReference(existing.ticketReference)
        ? incoming.ticketReference
        : existing.ticketReference;

    const bestClient =
      existing.client && existing.client !== 'SIN CLIENTE' ? existing.client : incoming.client;

    const bestCategory =
      scoreCategorySpecificity(incoming.category) > scoreCategorySpecificity(existing.category)
        ? incoming.category
        : existing.category;

    let bestProject =
      incoming.project.length > existing.project.length ? incoming.project : existing.project;
    if (/^[A-Z]{2,6}-\d{3,}$/.test(bestTicketRef) && !bestTicketRef.startsWith('FOLIO-')) {
      const digits = bestTicketRef.split('-')[1];
      if (!bestProject.toUpperCase().includes(bestTicketRef)) {
        bestProject = bestProject.replace(new RegExp(`\\bFolio\\s+${digits}\\b`, 'i'), `Folio ${bestTicketRef}`);
      }
    }
    const clientForTitle = formatClientForTitle(bestClient);
    if (clientForTitle && !stripAccentsLower(bestProject).includes(stripAccentsLower(clientForTitle))) {
      bestProject = `${bestProject} - ${clientForTitle}`;
    }
    bestProject = deduplicateTicketCodeInText(bestProject);

    const mergedDescription = mergeCorporateDescriptions(existing.description, incoming.description);
    const mergedSource =
      existing.sourceEvidence === incoming.sourceEvidence
        ? existing.sourceEvidence
        : `${existing.sourceEvidence} + consolidado`;

    mergedList[matchIndex] = {
      ...existing,
      project: bestProject,
      client: bestClient,
      category: bestCategory,
      hours: Number((maxSec / 3600).toFixed(4)),
      timeFormatted: secondsToHHMMSS(maxSec),
      description: mergedDescription,
      ticketReference: bestTicketRef,
      sourceEvidence: mergedSource,
    };
  }

  return mergedList.map((item, idx) => ({
    ...item,
    id: `act-${Date.now()}-${idx + 1}`,
  }));
}

/**
 * Función fallback determinista que procesa el contenido REAL del usuario
 * aplicando el Protocolo Universal de Resolución Temporal, aislamiento estricto por archivo,
 * filtrado de ruido OCR, detección de minutas, síntesis ejecutiva y deduplicación global por lote.
 */
function parseRealContentFallback(
  rawText: string,
  sourceLabel: string,
  catalogs?: { clients?: string[]; tasks?: string[] },
  fileEntries?: Array<{ name: string; text: string; isOcr?: boolean }>,
  options?: { isOcr?: boolean }
): ExtractedActivityItem[] {
  const clients = catalogs?.clients || [
    'SIN CLIENTE',
    'Alborada Finanzas',
    'Aldea Crediticia',
    'Altiplano Pagos Digitales SA de CV',
    'ENERGAS',
    'Finnovar',
    'NEXOPAGO',
    'FINEX',
    'PRISMA FINANCIERO',
    'TODOS',
  ];

  const tasks = catalogs?.tasks || [
    'SELECCIONAR',
    'FAB-ACTIVIDAD EXPRESS',
    'FAB-CAPACITACIONES E INDUCCION',
    'FAB-HOJA DE LIBERACION',
    'FAB-INFRAESTRUCTURA',
    'FAB-INTEGRACION DE RAMA',
    'FAB-INVESTIGACION DE UN TEMA',
    'FAB-LIBERACION QA',
    'FAB-LLAMADAS/SESIONES CON CLIENTES',
    'FAB-PLANEACION',
    'FAB-PRUEBAS INTEGRALES',
    'FAB-PRUEBAS QA',
    'FAB-SESION CON OTRAS AREAS',
    'FAB-SESION DE SCRUM',
    'FAB-SIN ACTIVIDAD',
    'FAB-TRASLADOS POR VISTAS CON CLIENTES',
    'OTRO',
    'PERMISO DE AUSENCIA',
    'SIN TIPO DE TAREA',
  ];

  // 1. AISLAMIENTO ESTRICTO POR ARCHIVO: procesar cada archivo de forma completamente independiente
  // sin concatenar texto entre archivos distintos y aplicar deduplicación global al consolidar el lote.
  if (fileEntries && fileEntries.length > 0) {
    const allResults: ExtractedActivityItem[] = [];
    for (const entry of fileEntries) {
      if (!entry.text || !entry.text.trim()) continue;
      if (isStructuredMeetingMinute(entry.text, entry.name)) {
        const minuteAct = parseStructuredMeetingMinute(
          entry.text,
          entry.name,
          sourceLabel,
          clients,
          tasks
        );
        if (minuteAct.category !== 'SELECCIONAR') {
          allResults.push({
            ...minuteAct,
            ticketReference: normalizeTicketReference(minuteAct.ticketReference),
            project: deduplicateTicketCodeInText(minuteAct.project),
            description: postSanitizeDescription(minuteAct.description),
            id: `act-${Date.now()}-${allResults.length + 1}`,
          });
        }
      } else {
        const regularActs = parseRealContentFallback(
          entry.text,
          sourceLabel,
          { clients, tasks },
          undefined,
          { isOcr: entry.isOcr }
        );
        regularActs.forEach((a) => {
          allResults.push({
            ...a,
            id: `act-${Date.now()}-${allResults.length + 1}`,
          });
        });
      }
    }
    return deduplicateBatchActivities(allResults);
  }

  // Si el texto único corresponde a una minuta de reunión / informe técnico, consolidarlo en 1 sola actividad
  if (isStructuredMeetingMinute(rawText)) {
    const minuteAct = parseStructuredMeetingMinute(rawText, '', sourceLabel, clients, tasks);
    return minuteAct.category === 'SELECCIONAR'
      ? []
      : [
          {
            ...minuteAct,
            ticketReference: normalizeTicketReference(minuteAct.ticketReference),
            project: deduplicateTicketCodeInText(minuteAct.project),
            description: postSanitizeDescription(minuteAct.description),
          },
        ];
  }

  // Detectar si proviene de un cronograma/tablero visual (Zoho Sprints) o captura de chat casual OCR
  // (solo activar extractores visuales OCR cuando la fuente es imagen/OCR o texto libre no estructurado como archivo .txt/.docx)
  let blocks: string[] = [];
  const allowVisualOcrParsers = options?.isOcr !== false;
  if (allowVisualOcrParsers && isBoardOrScheduleText(rawText)) {
    blocks = extractBoardScheduleBlocks(rawText, clients);
  }
  if (allowVisualOcrParsers && blocks.length === 0 && isCasualChatOcrText(rawText)) {
    blocks = extractCasualChatBlocks(rawText, clients);
  }
  if (blocks.length === 0) {
    blocks = segmentIntoRealBlocks(rawText, clients);
  }
  if (blocks.length === 0) return [];

  const extracted: ExtractedActivityItem[] = [];

  blocks.forEach((block, idx) => {
    if (isCorruptedOcrOrNoiseBlock(block) || isNonActionableHeaderOrTitle(block)) {
      return;
    }

    // 1. Extraer y normalizar cualquier identificador técnico (PREFIJO-NUMERO o folio >= 3-4 dígitos)
    const ticketRef = extractPrimaryTicketRef(block);

    // 2. Detectar cliente del catálogo (insensible a acentos y con límites de palabra)
    const matchedClient = matchClientFromCatalog(block, clients);

    // 3. Detectar tipo de tarea según palabras clave del bloque (solo catálogo oficial de 19 tareas)
    let matchedTask = 'SELECCIONAR';
    const normBlock = stripAccentsLower(block);
    const pickTask = (preferred: string) =>
      tasks.includes(preferred) ? preferred : 'SELECCIONAR';

    if (/\bhoja\s+de\s+liberaci\w*/.test(normBlock)) {
      matchedTask = pickTask('FAB-HOJA DE LIBERACION');
    } else if (/\b(?:certificados?|ssl|nginx|tls|infraestructura|servidores?|balanceadores?|reinici\w*\s+(?:de\s+)?(?:servicios?|colas?|pods?|contenedores?))\b/.test(normBlock)) {
      matchedTask = pickTask('FAB-INFRAESTRUCTURA');
    } else if (/\b(?:scrum|daily|standup|tablero\s+scrum|cierre\s+de\s+jornada)\b/.test(normBlock)) {
      matchedTask = pickTask('FAB-SESION DE SCRUM');
    } else if (/\b(?:llamadas?|videollamadas?|sesiones?\s+con\s+clientes?|llamada\s+de\s+seguimiento|reuniones?\s+con\s+clientes?)\b/.test(normBlock)) {
      matchedTask = pickTask('FAB-LLAMADAS/SESIONES CON CLIENTES');
    } else if (/\bpruebas?\s+integral\w*/.test(normBlock)) {
      matchedTask = pickTask('FAB-PRUEBAS INTEGRALES');
    } else if (/\b(?:pruebas?|qa|tests?|dispersion\w*|regresion\w*|validaci\w*\s+(?:de\s+)?(?:flujos?|modulos?|escenarios?|ambientes?|cambios?|pagos?|pasarelas?))\b/.test(normBlock)) {
      matchedTask = pickTask('FAB-PRUEBAS QA');
    } else if (/\b(?:ramas?|merge|pull\s+request|folios?|hotfix|integr\w*|parches?|conflictos?|repositorios?)\b/.test(normBlock)) {
      matchedTask = pickTask('FAB-INTEGRACION DE RAMA');
    } else if (/\b(?:liberaci\w*|deploy\w*|despliegues?|pases?|visto\s+bueno|vobo)\b/.test(normBlock)) {
      matchedTask = pickTask('FAB-LIBERACION QA');
    } else if (/\b(?:planeaci\w*|planning|estimaci\w*)\b/.test(normBlock)) {
      matchedTask = pickTask('FAB-PLANEACION');
    } else if (/\b(?:investigaci\w*|analisis|diagnosticos?|conciliaci\w*|consultas?|quer(?:y|ies)|logs?|latencias?|diferencias?|filtros?)\b/.test(normBlock)) {
      matchedTask = pickTask('FAB-INVESTIGACION DE UN TEMA');
    } else if (/\b(?:capacitaci\w*|inducci\w*)\b/.test(normBlock)) {
      matchedTask = pickTask('FAB-CAPACITACIONES E INDUCCION');
    } else if (/\b(?:otra\s+area|otras\s+areas|sincroniz\w*|sesion\s+tecnica|reunion\s+interna|coordinaci\w*)\b/.test(normBlock)) {
      matchedTask = pickTask('FAB-SESION CON OTRAS AREAS');
    } else if (/\b(?:express|rapida|urgente|soporte|incidencias?|errores?|bugs?|correg\w*|correccion\w*|ajust\w*|actualiz\w*|configur\w*|document\w*|tickets?|atendi\w*|atencion|apoy\w*|seguimiento\s+tecnico|correo\s+de\s+soporte)\b/.test(normBlock)) {
      matchedTask = pickTask('FAB-ACTIVIDAD EXPRESS');
    }

    // Descartar fragmentos cuya categoría siga en "SELECCIONAR" cuando carecen de cliente válido y folio/ticket
    // (o cuando no tienen referencia temporal explícita para evitar encabezados/preámbulos fantasma)
    if (
      matchedTask === 'SELECCIONAR' &&
      ((matchedClient === 'SIN CLIENTE' && ticketRef === '0') || !hasExplicitTemporalReference(block))
    ) {
      return;
    }

    // 4. PROTOCOLO UNIVERSAL DE RESOLUCIÓN TEMPORAL (incl. fracciones en español)
    const resolution = resolveActivityDurationUniversal(block);

    // 5. Síntesis de título ejecutivo limpio (sin cortes crudos, muletillas ni códigos duplicados)
    const executiveTitle = deduplicateTicketCodeInText(
      synthesizeExecutiveTitle(block, matchedClient, matchedTask, ticketRef)
    );

    // 6. Redacción técnica corporativa formal e impersonal (prohibido copiado literal)
    const formalDescription = postSanitizeDescription(
      synthesizeFormalDescription(block, matchedClient, matchedTask, ticketRef)
    );

    extracted.push({
      id: `act-${Date.now()}-${idx + 1}`,
      project: executiveTitle,
      client: matchedClient,
      category: matchedTask,
      hours: resolution.hoursDecimal,
      timeFormatted: resolution.timeFormatted,
      description: formalDescription,
      ticketReference: ticketRef,
      sourceEvidence: `${sourceLabel} (${resolution.method})`,
    });
  });

  return deduplicateBatchActivities(extracted);
}

const GEMINI_MODEL_CANDIDATES = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;
const modelCooldownUntil = new Map<string, number>();

function isQuotaExhaustedError(err: any): boolean {
  const status = err?.status ?? err?.code ?? err?.error?.code;
  const msg = String(err?.message || err || '');
  return status === 429 || /RESOURCE_EXHAUSTED|quota|rate[- ]limit|429/i.test(msg);
}

// Endpoint de análisis inteligente
app.post('/api/analyze', async (req, res) => {
  try {
    const {
      sourceType,
      textNotes,
      files,
      cliqMessages,
      catalogs,
      remainingSeconds = 8 * 3600,
      clientSupportsOcr = false,
      skipGemini = false,
    } = req.body;

    let combinedText = '';
    let sourceLabel = 'Notas del usuario';
    const inlineParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    const fileEntries: Array<{ name: string; text: string; isOcr?: boolean }> = [];
    const pendingImagesWithoutText: Array<{ name: string; base64: string; mimeType: string }> = [];

    const isImageFileMeta = (f: any): boolean =>
      Boolean(
        (f.mimeType && /^image\/(png|jpe?g)$/i.test(f.mimeType)) ||
          (f.name && /\.(png|jpe?g)$/i.test(f.name)) ||
          f.type === 'image'
      );

    const extractUploadedFileText = async (f: any): Promise<string> => {
      if (f.extractedText && typeof f.extractedText === 'string' && f.extractedText.trim()) {
        return f.extractedText.trim();
      }
      if (f.isBase64 && f.content) {
        const isDocx =
          (f.mimeType && f.mimeType.includes('wordprocessingml')) ||
          (f.name && /\.(docx?)$/i.test(f.name));
        const isPdf =
          (f.mimeType && f.mimeType.includes('pdf')) ||
          (f.name && /\.pdf$/i.test(f.name));

        if (isDocx) {
          return tryExtractTextFromDocxBase64(f.content);
        }
        if (isPdf) {
          return await tryExtractTextFromPdfBase64(f.content);
        }
        return '';
      }
      return typeof f.content === 'string' ? f.content.trim() : '';
    };

    if (sourceType === 'text') {
      sourceLabel = 'Notas rápidas / Texto';
      combinedText = (textNotes || '').trim();
      if (!combinedText) {
        return res.status(400).json({ error: 'No se ingresó texto para analizar.' });
      }
    } else if (sourceType === 'files') {
      sourceLabel = 'Archivos adjuntos';
      if (!files || !Array.isArray(files) || files.length === 0) {
        return res.status(400).json({ error: 'No se enviaron archivos para analizar.' });
      }

      for (const f of files) {
        if (f.isBase64 && f.content) {
          const isDocx =
            (f.mimeType && f.mimeType.includes('wordprocessingml')) ||
            (f.name && /\.(docx?)$/i.test(f.name));
          const isPdf =
            (f.mimeType && f.mimeType.includes('pdf')) ||
            (f.name && /\.pdf$/i.test(f.name));
          const isImg = isImageFileMeta(f);
          const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          const resolvedMime = f.mimeType || (isDocx ? docxMime : isPdf ? 'application/pdf' : 'image/png');

          inlineParts.push({
            inlineData: {
              mimeType: resolvedMime,
              data: f.content,
            },
          });

          const extractedText = await extractUploadedFileText(f);
          if (extractedText) {
            const label = isDocx
              ? 'Documento Word'
              : isPdf
              ? 'Documento PDF'
              : isImg
              ? 'Captura / Imagen'
              : 'Archivo';
            combinedText += `\n--- ${label}: ${f.name} ---\n${extractedText}\n`;
            fileEntries.push({ name: f.name || '', text: extractedText, isOcr: isImg });
          } else if (isImg) {
            pendingImagesWithoutText.push({
              name: f.name || 'captura.png',
              base64: f.content,
              mimeType: resolvedMime,
            });
          }
        } else if (f.content) {
          const textVal = String(f.content).trim();
          combinedText += `\n--- Archivo: ${f.name} ---\n${textVal}\n`;
          fileEntries.push({ name: f.name || '', text: textVal, isOcr: false });
        } else {
          combinedText += `\n--- Archivo adjunto: ${f.name} ---\n`;
        }
      }
    } else if (sourceType === 'cliq') {
      sourceLabel = 'Zoho Cliq';
      if (cliqMessages && Array.isArray(cliqMessages)) {
        combinedText = cliqMessages
          .map((m: any) => `[${m.channel || 'Canal'}]: ${m.text || ''}`)
          .join('\n\n');
      } else {
        combinedText =
          '[#soporte-qa-release]: [09:00] Carlos Ruiz (Líder Técnico): Buen día equipo, por favor apóyennos con la revisión y pruebas QA del Folio 8412 de Alborada Finanzas en ambiente de QA.\n' +
          '[09:45] Enrique (Release Management): Revisando logs y reiniciando el servicio de colas para estabilizar el entorno de dispersión.\n' +
          '[11:00] Enrique (Release Management): Listo Carlos, ya quedó validado el flujo principal de dispersión del Folio 8412 para Alborada Finanzas.\n\n' +
          '[#despliegues-prod]: [11:30] Sofía Navarro (QA): Nos acaban de autorizar la integración de rama del hotfix DEV-2190 para el cliente NEXOPAGO, se requiere dejar lista la hoja de liberación.\n' +
          '[12:20] Enrique (Release Management): Resolviendo un conflicto menor en el archivo de configuración junto con el líder técnico.\n' +
          '[13:30] Enrique (Release Management): Integración de rama del hotfix DEV-2190 completada y hoja de liberación lista para NEXOPAGO.\n\n' +
          '[#daily-scrum]: [17:00] Carlos Ruiz (Líder Técnico): Arrancamos la sesión diaria de Scrum para revisar el estatus del tablero y cierre operativo del día.\n' +
          '[17:30] Enrique (Release Management): Tablero de Scrum actualizado y sin tickets críticos pendientes para el cierre.';
      }
    } else {
      // 'all'
      sourceLabel = 'Todos los insumos';
      if (textNotes && textNotes.trim()) {
        combinedText += `\n[Notas]:\n${textNotes}\n`;
        fileEntries.push({ name: 'notas.txt', text: textNotes.trim(), isOcr: false });
      }
      if (files && Array.isArray(files)) {
        for (const f of files) {
          if (f.isBase64 && f.content) {
            const isDocx =
              (f.mimeType && f.mimeType.includes('wordprocessingml')) ||
              (f.name && /\.(docx?)$/i.test(f.name));
            const isPdf =
              (f.mimeType && f.mimeType.includes('pdf')) ||
              (f.name && /\.pdf$/i.test(f.name));
            const isImg = isImageFileMeta(f);
            const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
            const resolvedMime = f.mimeType || (isDocx ? docxMime : isPdf ? 'application/pdf' : 'image/png');

            inlineParts.push({
              inlineData: {
                mimeType: resolvedMime,
                data: f.content,
              },
            });

            const extractedText = await extractUploadedFileText(f);
            if (extractedText) {
              const label = isDocx
                ? 'Documento Word'
                : isPdf
                ? 'Documento PDF'
                : isImg
                ? 'Captura / Imagen'
                : 'Archivo';
              combinedText += `\n[${label} ${f.name}]:\n${extractedText}\n`;
              fileEntries.push({ name: f.name || '', text: extractedText, isOcr: isImg });
            } else if (isImg) {
              pendingImagesWithoutText.push({
                name: f.name || 'captura.png',
                base64: f.content,
                mimeType: resolvedMime,
              });
            }
          } else if (f.content) {
            const textVal = String(f.content).trim();
            combinedText += `\n[Archivo ${f.name}]:\n${textVal}\n`;
            fileEntries.push({ name: f.name || '', text: textVal, isOcr: false });
          }
        }
      }
      if (cliqMessages && Array.isArray(cliqMessages)) {
        const cliqText = cliqMessages
          .map((m: any) => `[${m.channel || 'Canal'}]: ${m.text || ''}`)
          .join('\n\n');
        combinedText += `\n[Zoho Cliq]:\n${cliqText}\n`;
        fileEntries.push({ name: 'zoho_cliq.txt', text: cliqText, isOcr: false });
      }
    }

    if (!combinedText.trim() && inlineParts.length === 0) {
      return res.status(400).json({ error: 'No se encontraron insumos con contenido para procesar.' });
    }

    // Si GenAI está disponible y no se indicó omitirlo (ej. reintento tras OCR local),
    // priorizar envío multimodal directo con modelos oficiales vigentes y rotación ante cuota 429.
    const nowMs = Date.now();
    const availableModels =
      ai && !skipGemini
        ? GEMINI_MODEL_CANDIDATES.filter((m) => (modelCooldownUntil.get(m) || 0) <= nowMs)
        : [];

    if (ai && availableModels.length > 0) {
      const clientOptions = catalogs?.clients ? catalogs.clients.join(', ') : 'SIN CLIENTE, Alborada Finanzas, Aldea Crediticia, ENERGAS, Finnovar, NEXOPAGO, FINEX, PRISMA FINANCIERO, TODOS';
      const taskOptions = catalogs?.tasks ? catalogs.tasks.join(', ') : 'SELECCIONAR, FAB-ACTIVIDAD EXPRESS, FAB-CAPACITACIONES E INDUCCION, FAB-HOJA DE LIBERACION, FAB-INFRAESTRUCTURA, FAB-INTEGRACION DE RAMA, FAB-INVESTIGACION DE UN TEMA, FAB-LIBERACION QA, FAB-LLAMADAS/SESIONES CON CLIENTES, FAB-PLANEACION, FAB-PRUEBAS INTEGRALES, FAB-PRUEBAS QA, FAB-SESION CON OTRAS AREAS, FAB-SESION DE SCRUM, FAB-SIN ACTIVIDAD, FAB-TRASLADOS POR VISTAS CON CLIENTES, OTRO, PERMISO DE AUSENCIA, SIN TIPO DE TAREA';

      const promptText = `Eres un arquitecto de minería de procesos (process mining) y auditor técnico de bitácoras oficiales de ingeniería en SACE (Sistema de Administración y Control de Entregables).
Tu tarea es analizar el insumo técnico suministrado (chats de mensajería, capturas de pantalla de tableros/cronogramas tipo Zoho Sprints o chats, hilos de correo, notas informales o minutas estructuradas en PDF/Word) y extraer las actividades reales aplicando estrictamente el siguiente:

PROTOCOLO UNIVERSAL DE RESOLUCIÓN TEMPORAL (EN ORDEN ESTRICTO DE PRIORIDAD):

0. MINUTAS DE REUNIÓN E INFORMES TÉCNICOS ESTRUCTURADOS (PDF / WORD):
   - Si el documento es una minuta de sesión con un cliente (contiene "Minuta", "Datos Generales de la Reunión", "Cliente / Cuenta", "Duración Efectiva", "Folio de Seguimiento", "Objetivo de la Llamada", "Acuerdos"), CONSÓLIDALO EN UNA SOLA ACTIVIDAD EJECUTIVA (JAMÁS fragmentes los subtemas horarios de la agenda interna).
   - Toma la "Duración Efectiva" o el rango global de la reunión (ej. "02:30:00" o "10:00 a 12:30" -> "02:30:00").
   - Clasifica el Tipo de Tarea como "FAB-LLAMADAS/SESIONES CON CLIENTES".
   - Extrae el cliente de "Cliente / Cuenta" y el folio de "Folio de Seguimiento".
   - Sintetiza el título (ej. "Minuta de sesión técnica y validación de liberación Folio 9045 - ENERGAS") y redacta una descripción ejecutiva de 2 oraciones con objetivo, validaciones y cierre operativo.

0B. CAPTURAS DE CRONOGRAMAS, TABLEROS KANBAN (EJ. ZOHO SPRINTS) Y CHATS CASUALES:
   - En capturas de tableros/cronogramas (Zoho Sprints, Jira), extrae cada tarea o tarjeta con su cliente, título formal, folio/ticket normalizado sin duplicar dígitos (ej. "FS-7628", JAMÁS "FS-7628-7628") y duración compacta exacta ("3h 30m" -> "03:30:00", "1h 30m" -> "01:30:00", "2h 30m" -> "02:30:00", "30m" -> "00:30:00").
   - IGNORA por completo barras de direcciones/URLs ("https://...", "sprints.zoho.com", "/portal/"), escalas horarias de cuadrícula ("08:00 09:00 10:00 ... 18:00"), tooltips flotantes ("Duración: ...", "Asignado a: ...") y menús UI ("Tablero", "Backlog", "Sprints", "Cronograma", "Épicas", "Reportes", "Completada", "Alta/Media/Baja").
   - En capturas de chat casual (ej. canales "#soporte-qa-release" con marcas de hora de envío como "11:38", "11:40", "11:41"), DISTINGUE la hora de envío del mensaje de la duración real narrada en el cuerpo ("Estuve como 3 horas y media metido en el folio 7628 de Finnovar" -> "03:30:00"), consolidando los mensajes consecutivos del mismo tema en UNA SOLA actividad formal.

0C. AISLAMIENTO ESTRICTO POR ARCHIVO Y DEDUPLICACIÓN GLOBAL POR LOTE:
   - Analiza cada documento/archivo/captura y cada párrafo separado por doble salto de línea de forma estrictamente independiente: JAMÁS mezcles el cliente de un párrafo o archivo con el ticket/folio de otro.
   - Descarta encabezados e introducciones de archivo sin acción laboral real (ej. "Recopilación de pendientes", "Dejo aquí pegados los correos...", "Apuntes del día"). Nunca generes actividades con categoría "SELECCIONAR".
   - DEDUPLICACIÓN GLOBAL: Si una misma actividad aparece en dos archivos distintos con el mismo Cliente y el mismo Folio/Ticket normalizado (por ejemplo, Folio 7628 en un chat y #FS-7628 en un cronograma para Finnovar), FUSIÓNALAS EN UNA SOLA ACTIVIDAD conservando la duración máxima detectada (JAMÁS sumes ambas duraciones), usando el código estructurado ("FS-7628") y combinando los detalles técnicos no redundantes de ambas fuentes.

1. PRIORIDAD 1: INTERVALO POR ENVOLVENTE TEMPORAL (INICIO Y FIN DEL HILO):
   - Aplica cuando la evidencia corresponde a una secuencia de mensajes, chat, o eventos cronológicos SIN duración explícita narrada en el cuerpo.
   - Detecta el marcador temporal (timestamp) del evento disparador o solicitud inicial y el del mensaje de cierre/entrega.
   - CÁLCULO DE DURACIÓN REAL: Duración = Timestamp_Fin - Timestamp_Inicio (ej. 09:10 a 11:48 -> "02:38:00").
   - CONSOLIDACIÓN BIUNÍVOCA: Consolida todo el intercambio en UNA SOLA actividad que refleje el ciclo completo de la tarea.

2. PRIORIDAD 2: DECLARACIÓN EXPLÍCITA DE TIEMPO EN EL TEXTO (INCLUYENDO FRACCIONES Y FORMATOS COMPACTOS):
   - Si el insumo menciona textualmente la inversión de tiempo ("se dedicaron 45 minutos", "estuvimos 3 horas", "3 horas y media" -> "03:30:00", "1 hora y media" -> "01:30:00", "media hora" -> "00:30:00", "3h 30m" -> "03:30:00", "30m" -> "00:30:00"), toma directamente ese valor exacto (siempre prevalece sobre las horas de envío del chat).

3. PRIORIDAD 3: ATENCIÓN ATÓMICA SIN MARCA DE CIERRE (FALLBACK):
   - Si un mensaje registra una acción puntual sin marca de tiempo final ni duración declarada (ejemplo: "Se dio visto bueno al pase", "Se aprobó el PR"), infiere una duración operativa estándar conservadora (15 a 30 minutos: "00:15:00" o "00:30:00").
   - IGNORA encabezados de documento, títulos de archivo, menús UI, tooltips, URLs o fechas sin acción laboral.

4. REGLA DE TRANSPARENCIA Y NO ALUCINACIÓN:
   - Registra estrictamente el tiempo que arroje el cálculo o la evidencia. NUNCA fuerces ni alteres los cálculos para que sumen 8 horas fijas.

CAMPOS DE CADA ACTIVIDAD:
- "project": Título ejecutivo sintetizado (acción principal + folio/ticket normalizado sin repetir dígitos + cliente asociado, sin horas ni muletillas iniciales; jamás cortes el párrafo crudo).
- "client": Nombre del cliente. Debe elegirse del catálogo: [${clientOptions}]. Si no se menciona explícitamente, usa exactamente "SIN CLIENTE".
- "category": Tipo de tarea de SACE del catálogo: [${taskOptions}]. Asigna siempre la categoría técnica correspondiente; descarta fragmentos basura en lugar de emitir "SELECCIONAR".
- "timeFormatted": Duración en formato estricto "HH:MM:SS" calculada mediante el protocolo temporal.
- "description": REGLAS ESTRICTAS DE REDACCIÓN CORPORATIVA (CP001_DESCRIPCION_ACTIVIDAD_INPUT):
  * PROHIBIDO copiar y pegar literalmente el texto informal del usuario.
  * Redacta siempre en estilo técnico corporativo, formal, impersonal o en tercera persona ("Se realizó...", "Validación técnica de...", "Sesión de seguimiento técnico...", "Integración de rama...").
  * ELIMINA por completo cualquier referencia horaria ("9:00 a 10:30", "11:38"), duración textual ("3 horas y media", "3h 30m"), etiquetas de interfaz ("Completada", "Alta") y muletillas personales/informales.
  * Corrige ortografía, signos de puntuación y acentuación técnica (revisión, conciliación, integración, liberación, validación, dispersión, configuración).
  * Estructura en 1 o 2 oraciones claras: Acción + Contexto técnico (folio/ticket/cliente/ambiente) + Resultado operativo obtenido.
- "ticketReference": Código de ticket o folio normalizado sin duplicar dígitos si aparece en el texto (ej. FS-7628, INC-4108, DEV-1184, 7628), de lo contrario estrictamente "0".
- "sourceEvidence": "${sourceLabel}".

INSUMOS DEL USUARIO:
${combinedText}`;

      const parts: any[] = inlineParts.length > 0 ? [...inlineParts, { text: promptText }] : [{ text: promptText }];

      for (const modelName of availableModels) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: { parts },
            config: {
              systemInstruction:
                'Eres un especialista en redacción técnica corporativa y motor de auditoría temporal para bitácoras de ingeniería SACE. Resuelves duraciones con precisión matemática (Envolvente Temporal, Declaración Explícita incluyendo fracciones en español y formatos compactos como 3h 30m / 30m, o Acción Atómica). Aíslas cada archivo y párrafo sin mezclar clientes ni tickets, descartas URLs/escalas horarias/tooltips/encabezados introductorios y fusionas actividades duplicadas del mismo cliente y folio/ticket conservando la duración máxima. JAMÁS copias texto informal literal en "description".',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    project: { type: Type.STRING },
                    client: { type: Type.STRING },
                    category: { type: Type.STRING },
                    timeFormatted: { type: Type.STRING },
                    description: { type: Type.STRING },
                    ticketReference: { type: Type.STRING },
                    sourceEvidence: { type: Type.STRING },
                  },
                  required: ['project', 'client', 'category', 'timeFormatted', 'description'],
                },
              },
            },
          });

          const rawJson = response.text?.trim() || '[]';
          const parsed = JSON.parse(rawJson);

          if (Array.isArray(parsed) && parsed.length > 0) {
            const cleanedActivities: ExtractedActivityItem[] = parsed
              .map((item, idx) => {
                let tf = item.timeFormatted || '01:00:00';
                if (!tf.includes(':')) tf = '01:00:00';
                const tfParts = tf.split(':');
                const h = parseInt(tfParts[0], 10) || 0;
                const m = parseInt(tfParts[1], 10) || 0;
                const s = parseInt(tfParts[2], 10) || 0;
                const totalSec = h * 3600 + m * 60 + s;
                const hoursDecimal = Number((totalSec / 3600).toFixed(4));

                return {
                  id: `act-${Date.now()}-${idx + 1}`,
                  project: deduplicateTicketCodeInText(item.project || `Actividad ${idx + 1}`),
                  client: item.client || 'SIN CLIENTE',
                  category: item.category || 'SELECCIONAR',
                  hours: hoursDecimal,
                  timeFormatted: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
                  description: postSanitizeDescription(item.description || ''),
                  ticketReference: normalizeTicketReference(item.ticketReference || '0'),
                  sourceEvidence: item.sourceEvidence || sourceLabel,
                };
              })
              .filter(
                (act) =>
                  !(act.category === 'SELECCIONAR' && act.client === 'SIN CLIENTE' && act.ticketReference === '0') &&
                  !isCorruptedOcrOrNoiseBlock(`${act.project} ${act.description}`) &&
                  !isNonActionableHeaderOrTitle(`${act.project} ${act.description}`)
              );

            const finalActivities = deduplicateBatchActivities(cleanedActivities);

            if (finalActivities.length > 0) {
              return res.json({
                success: true,
                source: modelName,
                activities: finalActivities,
              });
            }
          }
        } catch (geminiError: any) {
          if (isQuotaExhaustedError(geminiError)) {
            // Enfriar el modelo con cuota agotada durante 15 minutos para evitar errores 429 repetidos
            modelCooldownUntil.set(modelName, Date.now() + 15 * 60 * 1000);
            console.info(`Cuota temporalmente alcanzada en ${modelName}; continuando con respaldo automático.`);
            continue;
          }
          console.info(`Modelo ${modelName} no disponible temporalmente; continuando con respaldo automático.`);
          break;
        }
      }
    }

    // MODO DE RESPALDO LOCAL: Si hay imágenes sin texto OCR aún, solicitar OCR al navegador o ejecutar OCR en servidor
    if (pendingImagesWithoutText.length > 0) {
      if (clientSupportsOcr) {
        return res.json({
          success: true,
          needsClientOcr: true,
          activities: [],
        });
      }

      for (const img of pendingImagesWithoutText) {
        const serverOcrText = await tryExtractTextFromImageBase64(img.base64);
        if (serverOcrText) {
          combinedText += `\n--- Captura / Imagen: ${img.name} ---\n${serverOcrText}\n`;
          fileEntries.push({ name: img.name, text: serverOcrText, isOcr: true });
        }
      }
    }

    // Fallback determinista con procesamiento riguroso del contenido real del usuario
    const fallbackResults = parseRealContentFallback(
      combinedText,
      sourceLabel,
      catalogs,
      fileEntries.length > 0 ? fileEntries : undefined
    );
    return res.json({
      success: true,
      source: 'local-audit-extractor',
      activities: fallbackResults,
    });
  } catch (error: any) {
    console.error('Error en /api/analyze:', error);
    return res.status(500).json({ error: error.message || 'Error procesando insumos' });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AutoBitácora server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
