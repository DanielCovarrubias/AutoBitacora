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
            .replace(/<\/w:p>/gi, '\n')
            .replace(/<w:tab\/>/gi, '\t')
            .replace(/<[^>]+>/g, '')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&amp;/g, '&')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .trim();
        }
      }
    }
  } catch (err) {
    console.warn('No se pudo extraer texto plano del buffer DOCX:', err);
  }
  return '';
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

function resolveActivityDurationUniversal(text: string): TemporalResolutionResult {
  // =========================================================================
  // PRIORIDAD 1: INTERVALO POR ENVOLVENTE TEMPORAL (INICIO Y FIN DEL HILO)
  // =========================================================================

  // Caso 1A: Rango explícito directo en el texto (ej. "09:10 - 11:48", "09:10 a 11:48", "de 09:10 a 11:48")
  const directRangeRegex = /(\b\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?\s*(?:-|–|—|a\b|al?\b|to|hasta)\s*(\b\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?/i;
  const directMatch = text.match(directRangeRegex);
  if (directMatch) {
    let h1 = parseInt(directMatch[1], 10);
    const m1 = parseInt(directMatch[2], 10);
    const ampm1 = directMatch[3]?.toLowerCase();
    let h2 = parseInt(directMatch[4], 10);
    const m2 = parseInt(directMatch[5], 10);
    const ampm2 = directMatch[6]?.toLowerCase();

    if (ampm1 === 'pm' && h1 < 12) h1 += 12;
    if (ampm1 === 'am' && h1 === 12) h1 = 0;
    if (ampm2 === 'pm' && h2 < 12) h2 += 12;
    if (ampm2 === 'am' && h2 === 12) h2 = 0;

    // Si h2 < h1 y no hay am/pm explícito, asume cambio de turno mañana-tarde (ej. 10:00 a 2:30 -> 10:00 a 14:30)
    if (h2 < h1 && h1 >= 8 && h2 < 12) {
      h2 += 12;
    }

    const sec1 = h1 * 3600 + m1 * 60;
    const sec2 = h2 * 3600 + m2 * 60;
    const diffSec = sec2 - sec1;

    if (diffSec > 0 && diffSec <= 14 * 3600) {
      const h = Math.floor(diffSec / 3600);
      const m = Math.floor((diffSec % 3600) / 60);
      const s = diffSec % 60;
      return {
        durationSec: diffSec,
        timeFormatted: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
        hoursDecimal: Number((diffSec / 3600).toFixed(4)),
        method: 'envolvente_temporal',
      };
    }
  }

  // Caso 1B: Envolvente cronológica de mensajes o eventos en el hilo (Timestamp_Fin - Timestamp_Inicio)
  // Extrae todos los marcadores horarios en el texto: ej. "[09:10]", "Líder [09:10]:", "(11:48)"
  const timestampRegex = /(?:\[|\()?\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?(?:\]|\))?/gi;
  const timestamps: Array<{ secondsOfDay: number; raw: string }> = [];
  let tsMatch: RegExpExecArray | null;

  while ((tsMatch = timestampRegex.exec(text)) !== null) {
    let hh = parseInt(tsMatch[1], 10);
    const mm = parseInt(tsMatch[2], 10);
    const ampm = tsMatch[3]?.toLowerCase();

    if (ampm === 'pm' && hh < 12) hh += 12;
    if (ampm === 'am' && hh === 12) hh = 0;

    timestamps.push({
      secondsOfDay: hh * 3600 + mm * 60,
      raw: tsMatch[0],
    });
  }

  if (timestamps.length >= 2) {
    // Si hay 2 o más marcas de tiempo en el hilo:
    // El primer marcador representa el inicio/disparador y el último el cierre/entrega
    const firstSec = timestamps[0].secondsOfDay;
    let lastSec = timestamps[timestamps.length - 1].secondsOfDay;

    // Si la hora de cierre es menor que la de inicio, ajusta el mediodía (ej. 11:30 a 02:15 -> 14:15)
    if (lastSec < firstSec && firstSec >= 8 * 3600 && lastSec < 12 * 3600) {
      lastSec += 12 * 3600;
    }

    const envelopeSec = lastSec - firstSec;
    // Comprueba que no sea 0 (mismo minuto) y que esté en rango lógico
    if (envelopeSec > 0 && envelopeSec <= 14 * 3600) {
      const h = Math.floor(envelopeSec / 3600);
      const m = Math.floor((envelopeSec % 3600) / 60);
      const s = envelopeSec % 60;
      return {
        durationSec: envelopeSec,
        timeFormatted: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
        hoursDecimal: Number((envelopeSec / 3600).toFixed(4)),
        method: 'envolvente_temporal',
      };
    }
  }

  // =========================================================================
  // PRIORIDAD 2: DECLARACIÓN EXPLÍCITA DE TIEMPO EN EL TEXTO
  // =========================================================================
  // Ejemplos: "se dedicaron 45 minutos a pruebas", "estuvimos 3 horas con el DBA", "2 horas y media", "1.5 hrs"
  const explicitHourMinRegex = /(?:se\s*dedicar?on|dedicad[oa]s?|tiempo|tard[oó]|tom[oó]|estuvimos|duraci[oó]n|invertid[oa]s?|aproximadamente|aprox\.?|\b)?\s*(\d+(?:\.\d+)?)\s*(?:hrs?|horas?|h\b)(?:\s*(?:y\s*|con\s*)?(\d+)\s*(?:mins?|minutos?|m\b))?/i;
  const explicitMinRegex = /(?:se\s*dedicar?on|dedicad[oa]s?|tiempo|tard[oó]|tom[oó]|estuvimos|duraci[oó]n|invertid[oa]s?|aproximadamente|aprox\.?|\b)?\s*(\d+)\s*(?:mins?|minutos?|m\b)/i;

  const hmExplicit = text.match(explicitHourMinRegex);
  if (hmExplicit && parseFloat(hmExplicit[1]) > 0) {
    const hours = parseFloat(hmExplicit[1]);
    const mins = hmExplicit[2] ? parseInt(hmExplicit[2], 10) : 0;
    const totalExplicitSec = Math.round(hours * 3600 + mins * 60);

    const h = Math.floor(totalExplicitSec / 3600);
    const m = Math.floor((totalExplicitSec % 3600) / 60);
    const s = totalExplicitSec % 60;
    return {
      durationSec: totalExplicitSec,
      timeFormatted: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
      hoursDecimal: Number((totalExplicitSec / 3600).toFixed(4)),
      method: 'tiempo_declarado',
    };
  }

  const mExplicit = text.match(explicitMinRegex);
  if (mExplicit && parseInt(mExplicit[1], 10) > 0) {
    const totalExplicitSec = Math.round(parseInt(mExplicit[1], 10) * 60);
    const h = Math.floor(totalExplicitSec / 3600);
    const m = Math.floor((totalExplicitSec % 3600) / 60);
    const s = totalExplicitSec % 60;
    return {
      durationSec: totalExplicitSec,
      timeFormatted: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
      hoursDecimal: Number((totalExplicitSec / 3600).toFixed(4)),
      method: 'tiempo_declarado',
    };
  }

  // =========================================================================
  // PRIORIDAD 3: ATENCIÓN ATÓMICA SIN MARCA DE CIERRE (FALLBACK CONSERVADOR)
  // =========================================================================
  // Si registra una acción puntual sin marca de tiempo final ni duración declarada (ej. "Se dio visto bueno al pase")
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
  } else {
    fallbackSec = 1800; // 30 minutos
  }

  const h = Math.floor(fallbackSec / 3600);
  const m = Math.floor((fallbackSec % 3600) / 60);
  const s = fallbackSec % 60;
  return {
    durationSec: fallbackSec,
    timeFormatted: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
    hoursDecimal: Number((fallbackSec / 3600).toFixed(4)),
    method: 'accion_atomica',
  };
}

/**
 * Segmenta el insumo en bloques de minado de procesos (Principio de Fidelidad Biunívoca).
 * Si un chat contiene múltiples mensajes cronológicos, los consolida en UNA SOLA actividad
 * para que opere la Envolvente Temporal (Timestamp_Fin - Timestamp_Inicio).
 */
function segmentIntoRealBlocks(rawText: string): string[] {
  // 1. Dividir primero por separadores de hilo (doble salto de línea, canales o divisiones)
  const rawSections = rawText
    .split(/\r?\n\s*\r?\n|(?=\n*\[(?:Canal|HILO|SESI[OÓ]N)[^\]\n]+\]:?)/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('//') && !s.startsWith('# '));

  if (rawSections.length === 0) return [];

  const finalBlocks: string[] = [];
  const completeRangeRegex = /\b\d{1,2}:\d{2}\s*(?:am|pm)?\s*(?:-|–|—|a\b|al?\b|to|hasta)\s*\b\d{1,2}:\d{2}\s*(?:am|pm)?/i;

  for (const section of rawSections) {
    const lines = section
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (lines.length <= 1) {
      finalBlocks.push(section);
      continue;
    }

    // Comprobar si cada línea contiene su propio rango independiente completo (ej. "09:00 - 11:30 | ...")
    const linesWithCompleteRanges = lines.filter((l) => completeRangeRegex.test(l));

    if (linesWithCompleteRanges.length >= 2) {
      // Líneas independientes con rangos propios cada una
      let currentAcc: string[] = [];
      for (const line of lines) {
        if (completeRangeRegex.test(line) && currentAcc.length > 0) {
          finalBlocks.push(currentAcc.join(' | '));
          currentAcc = [line];
        } else {
          currentAcc.push(line);
        }
      }
      if (currentAcc.length > 0) {
        finalBlocks.push(currentAcc.join(' | '));
      }
    } else {
      // Es una secuencia/chat/hilo continuo (los mensajes forman un mismo intercambio de inicio a fin).
      // Se mantiene consolidado en 1 solo bloque para aplicar la Envolvente Temporal.
      finalBlocks.push(lines.join('\n'));
    }
  }

  return finalBlocks;
}

/**
 * Función fallback determinista que procesa el contenido REAL del usuario
 * aplicando el Protocolo Universal de Resolución Temporal.
 */
function parseRealContentFallback(
  rawText: string,
  sourceLabel: string,
  catalogs?: { clients?: string[]; tasks?: string[] }
) {
  const clients = catalogs?.clients || [
    'SIN CLIENTE',
    'Alborada Finanzas',
    'Aldea Crediticia',
    'Altiplano Pagos Digitales SA de CV',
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

  const blocks = segmentIntoRealBlocks(rawText);
  if (blocks.length === 0) return [];

  return blocks.map((block, idx) => {
    // 1. Detectar ticket si existe en el bloque
    const ticketMatch = block.match(/(?:INC|DEV|INF|REQ|BUG|TICKET|FOLIO|PR|RFC)[-_ ]?(\d+)/i);
    const ticketRef = ticketMatch ? ticketMatch[0].toUpperCase().replace(/\s+/, '-') : '0';

    // 2. Detectar cliente de catálogos
    let matchedClient = 'SIN CLIENTE';
    for (const c of clients) {
      if (c !== 'SIN CLIENTE' && c !== 'TODOS' && block.toLowerCase().includes(c.toLowerCase())) {
        matchedClient = c;
        break;
      }
    }

    // 3. Detectar tipo de tarea según palabras clave del bloque (solo catálogo oficial de 19 tareas)
    let matchedTask = 'SELECCIONAR';
    const lowerBlock = block.toLowerCase();
    const pickTask = (preferred: string) =>
      tasks.includes(preferred) ? preferred : 'SELECCIONAR';

    if (lowerBlock.includes('integral')) {
      matchedTask = pickTask('FAB-PRUEBAS INTEGRALES');
    } else if (lowerBlock.includes('prueba') || lowerBlock.includes('qa') || lowerBlock.includes('test')) {
      matchedTask = pickTask('FAB-PRUEBAS QA');
    } else if (lowerBlock.includes('hoja de liberaci')) {
      matchedTask = pickTask('FAB-HOJA DE LIBERACION');
    } else if (lowerBlock.includes('certificado') || lowerBlock.includes('ssl') || lowerBlock.includes('nginx') || lowerBlock.includes('tls') || lowerBlock.includes('infraestructura') || lowerBlock.includes('servidor')) {
      matchedTask = pickTask('FAB-INFRAESTRUCTURA');
    } else if (lowerBlock.includes('rama') || lowerBlock.includes('merge') || lowerBlock.includes('pull request') || lowerBlock.includes('folio') || lowerBlock.includes('hotfix')) {
      matchedTask = pickTask('FAB-INTEGRACION DE RAMA');
    } else if (lowerBlock.includes('liberaci') || lowerBlock.includes('deploy') || lowerBlock.includes('despliegue') || lowerBlock.includes('pase')) {
      matchedTask = pickTask('FAB-LIBERACION QA');
    } else if (lowerBlock.includes('scrum') || lowerBlock.includes('daily') || lowerBlock.includes('standup')) {
      matchedTask = pickTask('FAB-SESION DE SCRUM');
    } else if (lowerBlock.includes('llamada') || lowerBlock.includes('sesion con cliente') || lowerBlock.includes('sesión con cliente')) {
      matchedTask = pickTask('FAB-LLAMADAS/SESIONES CON CLIENTES');
    } else if (lowerBlock.includes('planeaci') || lowerBlock.includes('planning')) {
      matchedTask = pickTask('FAB-PLANEACION');
    } else if (lowerBlock.includes('investigaci') || lowerBlock.includes('análisis') || lowerBlock.includes('analisis')) {
      matchedTask = pickTask('FAB-INVESTIGACION DE UN TEMA');
    } else if (lowerBlock.includes('capacitaci') || lowerBlock.includes('inducci')) {
      matchedTask = pickTask('FAB-CAPACITACIONES E INDUCCION');
    } else if (lowerBlock.includes('otra area') || lowerBlock.includes('otras areas') || lowerBlock.includes('otras áreas') || lowerBlock.includes('sincroniz')) {
      matchedTask = pickTask('FAB-SESION CON OTRAS AREAS');
    } else if (lowerBlock.includes('express') || lowerBlock.includes('rapida') || lowerBlock.includes('urgente') || lowerBlock.includes('soporte') || lowerBlock.includes('incidencia')) {
      matchedTask = pickTask('FAB-ACTIVIDAD EXPRESS');
    }

    // 4. PROTOCOLO UNIVERSAL DE RESOLUCIÓN TEMPORAL
    const resolution = resolveActivityDurationUniversal(block);

    // 5. Generar título limpio representativo del ciclo
    const firstLine = block.split(/\r?\n/)[0];
    let cleanTitle = firstLine
      .replace(/^[-*•\s\d\.\)\:]+/, '')
      .replace(/^(?:\[Canal [^\]]+\]:?|\[HILO[^\]]+\]:?)\s*/i, '')
      .replace(/^\(?\[?\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\s*[-–—:]?\]?\)?\s*/i, '')
      .replace(/^[A-Za-zÁÉÍÓÚáéíóúñÑ0-9\s_-]+\[\d{1,2}:\d{2}\]:?\s*/i, '')
      .replace(/^(?:Líder|Ingeniero|DevOps|QA|Desarrollador|Usuario|Soporte|Admin):\s*/i, '')
      .replace(/^\d{1,2}:\d{2}\s*[-–—a]\s*\d{1,2}:\d{2}\s*[-–—:|]?\s*/i, '')
      .replace(/^(?:actividad\s*\d+|tarea\s*\d+)\s*[-–—:|]?\s*/i, '')
      .trim();

    if (cleanTitle.includes(' | ')) {
      const parts = cleanTitle.split(' | ');
      cleanTitle = parts[0].trim();
    }
    if (cleanTitle.length > 60) {
      cleanTitle = cleanTitle.slice(0, 57) + '...';
    }

    return {
      id: `act-${Date.now()}-${idx + 1}`,
      project: cleanTitle || `Actividad ${idx + 1}`,
      client: matchedClient,
      category: matchedTask,
      hours: resolution.hoursDecimal,
      timeFormatted: resolution.timeFormatted,
      description: block.replace(/^[-*•\s]+/, '').replace(/\r?\n/g, ' | ').trim(),
      ticketReference: ticketRef,
      sourceEvidence: `${sourceLabel} (${resolution.method})`,
    };
  });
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
    } = req.body;

    let combinedText = '';
    let sourceLabel = 'Notas del usuario';
    const inlineParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];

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
            (f.name && f.name.match(/\.(docx?)$/i));
          const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

          inlineParts.push({
            inlineData: {
              mimeType: f.mimeType || (isDocx ? docxMime : 'image/png'),
              data: f.content,
            },
          });

          if (isDocx) {
            const extractedDocText = tryExtractTextFromDocxBase64(f.content);
            if (extractedDocText) {
              combinedText += `\n--- Documento Word: ${f.name} ---\n${extractedDocText}\n`;
            }
          }
        } else if (f.content) {
          combinedText += `\n--- Archivo: ${f.name} ---\n${f.content}\n`;
        } else {
          combinedText += `\n--- Archivo adjunto: ${f.name} ---\n`;
        }
      }
    } else if (sourceType === 'cliq') {
      sourceLabel = 'Zoho Cliq';
      if (cliqMessages && Array.isArray(cliqMessages)) {
        combinedText = cliqMessages
          .map((m: any) => `[${m.channel || 'Canal'}]: ${m.text || ''}`)
          .join('\n');
      } else {
        combinedText =
          '#soporte-qa: Resolución de incidencia en pasarela INC-4029\n#release-prod: Despliegue de hotfix DEV-1184\n#daily-standup: Sincronización matutina';
      }
    } else {
      // 'all'
      sourceLabel = 'Todos los insumos';
      if (textNotes) combinedText += `\n[Notas]:\n${textNotes}\n`;
      if (files && Array.isArray(files)) {
        for (const f of files) {
          if (f.isBase64 && f.content) {
            const isDocx =
              (f.mimeType && f.mimeType.includes('wordprocessingml')) ||
              (f.name && f.name.match(/\.(docx?)$/i));
            const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

            inlineParts.push({
              inlineData: {
                mimeType: f.mimeType || (isDocx ? docxMime : 'image/png'),
                data: f.content,
              },
            });

            if (isDocx) {
              const extractedDocText = tryExtractTextFromDocxBase64(f.content);
              if (extractedDocText) {
                combinedText += `\n[Documento Word ${f.name}]:\n${extractedDocText}\n`;
              }
            }
          } else if (f.content) {
            combinedText += `\n[Archivo ${f.name}]:\n${f.content}\n`;
          }
        }
      }
      if (cliqMessages && Array.isArray(cliqMessages)) {
        combinedText +=
          '\n[Zoho Cliq]:\n' +
          cliqMessages
            .map((m: any) => `[${m.channel || 'Canal'}]: ${m.text || ''}`)
            .join('\n');
      }
    }

    if (!combinedText.trim() && inlineParts.length === 0) {
      return res.status(400).json({ error: 'No se encontraron insumos con contenido para procesar.' });
    }

    // Si GenAI está disponible, extraer con modelo oficial gemini-3.8-flash
    if (ai) {
      try {
        const clientOptions = catalogs?.clients ? catalogs.clients.join(', ') : 'SIN CLIENTE, Alborada Finanzas, Aldea Crediticia, NEXOPAGO, FINEX, PRISMA FINANCIERO, TODOS';
        const taskOptions = catalogs?.tasks ? catalogs.tasks.join(', ') : 'SELECCIONAR, FAB-ACTIVIDAD EXPRESS, FAB-CAPACITACIONES E INDUCCION, FAB-HOJA DE LIBERACION, FAB-INFRAESTRUCTURA, FAB-INTEGRACION DE RAMA, FAB-INVESTIGACION DE UN TEMA, FAB-LIBERACION QA, FAB-LLAMADAS/SESIONES CON CLIENTES, FAB-PLANEACION, FAB-PRUEBAS INTEGRALES, FAB-PRUEBAS QA, FAB-SESION CON OTRAS AREAS, FAB-SESION DE SCRUM, FAB-SIN ACTIVIDAD, FAB-TRASLADOS POR VISTAS CON CLIENTES, OTRO, PERMISO DE AUSENCIA, SIN TIPO DE TAREA';

        const promptText = `Eres un arquitecto de minería de procesos (process mining) y auditor técnico de bitácoras oficiales de ingeniería en SACE (Sistema de Administración y Control de Entregables).
Tu tarea es analizar el insumo técnico suministrado (chats de mensajería, hilos de correo, notas informales o minutas estructuradas) y extraer las actividades reales aplicando estrictamente el siguiente:

PROTOCOLO UNIVERSAL DE RESOLUCIÓN TEMPORAL (EN ORDEN ESTRICTO DE PRIORIDAD):

1. PRIORIDAD 1: INTERVALO POR ENVOLVENTE TEMPORAL (INICIO Y FIN DEL HILO):
   - Aplica cuando la evidencia corresponde a una secuencia de mensajes, chat, o eventos cronológicos.
   - Detecta el marcador temporal (timestamp) del evento disparador o solicitud inicial:
     * Puede ser la hora del mensaje inicial (ejemplo: "Líder [09:10]: Por favor integrar folio...").
     * O la hora en que el usuario reporta haber comenzado la labor.
   - Detecta el marcador temporal del mensaje de cierre, entrega o confirmación:
     * Puede ser la hora del mensaje de aviso final (ejemplo: "Enrique [11:48]: Ya quedó integrado y desplegado").
     * O la hora de la última interacción asociada a ese mismo tema.
   - CÁLCULO DE DURACIÓN REAL:
     Resta matemáticamente: Duración = Timestamp_Fin - Timestamp_Inicio.
     (Ejemplo: 09:10 a 11:48 = 2 horas y 38 minutos -> "02:38:00").
   - CONSOLIDACIÓN BIUNÍVOCA: Consolida todo el intercambio en UNA SOLA actividad que refleje el ciclo completo de la tarea. Prohibido desglosar el chat en micro-actividades por cada mensaje.

2. PRIORIDAD 2: DECLARACIÓN EXPLÍCITA DE TIEMPO EN EL TEXTO:
   - Si el insumo no tiene horas de envío pero menciona textualmente la inversión de tiempo (ejemplos: "se dedicaron 45 minutos a pruebas", "estuvimos 3 horas con el DBA"), toma directamente ese valor declarado: "00:45:00" o "03:00:00".

3. PRIORIDAD 3: ATENCIÓN ATÓMICA SIN MARCA DE CIERRE (FALLBACK):
   - Si un mensaje registra una acción puntual sin marca de tiempo final ni duración declarada (ejemplo: "Se dio visto bueno al pase", "Se aprobó el PR"), infiere una duración operativa estándar conservadora (15 a 30 minutos: "00:15:00" o "00:30:00"), permitiendo que el usuario la ajuste libremente en la tabla.

4. REGLA DE TRANSPARENCIA Y NO ALUCINACIÓN:
   - Registra estrictamente el tiempo que arroje el cálculo o la evidencia (aunque sume 1 hora, 2h 38m o 4h 10m).
   - NUNCA fuerces ni alteres los cálculos para que sumen 8 horas fijas. El cumplimiento de la jornada es una meta acumulativa que el usuario supervisa y complementa con otras actividades.

CAMPOS DE CADA ACTIVIDAD:
- "project": Título conciso, técnico y claro del ciclo de trabajo (máximo 60 caracteres).
- "client": Nombre del cliente. Debe elegirse del catálogo: [${clientOptions}]. Si no se menciona explícitamente, usa exactamente "SIN CLIENTE".
- "category": Tipo de tarea de SACE del catálogo: [${taskOptions}]. Si no está claro, usa "SELECCIONAR".
- "timeFormatted": Duración en formato estricto "HH:MM:SS" calculada mediante el protocolo temporal.
- "description": Redacción técnica profesional de lo ejecutado en el ciclo completo (de 1 a 3 frases claras).
- "ticketReference": Código de ticket o folio si aparece en el texto (ej. INC-4029, DEV-1184, INF-882), de lo contrario estrictamente "0".
- "sourceEvidence": "${sourceLabel}".

INSUMOS DEL USUARIO:
${combinedText}`;

        const parts: any[] = inlineParts.length > 0 ? [...inlineParts, { text: promptText }] : [{ text: promptText }];

        const response = await ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: { parts },
          config: {
            systemInstruction:
              'Eres un motor de minería de procesos y auditoría temporal para bitácoras de ingeniería. Resuelves duraciones con precisión matemática aplicando el Protocolo Universal: 1) Envolvente Temporal (Fin - Inicio), 2) Declaración Explícita de Tiempo, 3) Acción Atómica (15-30m). Jamás alteras los tiempos para forzar 8 horas.',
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
          const finalActivities = parsed.map((item, idx) => {
            // Normalizar tiempo matemático
            let tf = item.timeFormatted || '01:00:00';
            if (!tf.includes(':')) tf = '01:00:00';
            const parts = tf.split(':');
            const h = parseInt(parts[0], 10) || 0;
            const m = parseInt(parts[1], 10) || 0;
            const s = parseInt(parts[2], 10) || 0;
            const totalSec = h * 3600 + m * 60 + s;
            const hoursDecimal = Number((totalSec / 3600).toFixed(4));

            return {
              id: `act-${Date.now()}-${idx + 1}`,
              project: item.project || `Actividad ${idx + 1}`,
              client: item.client || 'SIN CLIENTE',
              category: item.category || 'SELECCIONAR',
              hours: hoursDecimal,
              timeFormatted: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
              description: item.description || '',
              ticketReference: item.ticketReference || '0',
              sourceEvidence: item.sourceEvidence || sourceLabel,
            };
          });

          return res.json({
            success: true,
            source: 'gemini-3.8-flash',
            activities: finalActivities,
          });
        }
      } catch (geminiError) {
        console.warn('Error en llamada a Gemini API, usando procesamiento local sobre contenido real:', geminiError);
      }
    }

    // Fallback determinista con procesamiento riguroso del contenido real del usuario
    const fallbackResults = parseRealContentFallback(combinedText, sourceLabel, catalogs);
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
