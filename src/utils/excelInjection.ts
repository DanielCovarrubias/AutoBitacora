import * as XLSX from 'xlsx';
import { AppSettings, DailyActivity } from '../types';

/**
 * Formats decimal hours strictly into "HH:MM:SS" (e.g. 2.5 -> "02:30:00", 8.0 -> "08:00:00")
 */
export function formatHoursToHHMMSS(hours: number): string {
  const totalSeconds = Math.round(Math.max(0, hours) * 3600);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Converts total seconds strictly into "HH:MM:SS"
 */
export function formatSecondsToHHMMSS(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(safeSeconds / 3600);
  const m = Math.floor((safeSeconds % 3600) / 60);
  const s = safeSeconds % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Parses any time string ("HH:MM:SS", "HH:MM", "H", or decimal hours) to seconds
 */
export function parseTimeToSeconds(timeStr: string | number | undefined): number {
  if (timeStr === undefined || timeStr === null) return 0;
  if (typeof timeStr === 'number') {
    return Math.round(Math.max(0, timeStr) * 3600);
  }
  // Sanitizar: mantener solo dígitos y dos puntos
  const clean = String(timeStr).replace(/[^0-9:]/g, '').trim();
  if (!clean || clean === ':' || clean === '::') return 0;

  // Formato con dos puntos HH:MM:SS o HH:MM
  if (clean.includes(':')) {
    const parts = clean.split(':').map((p) => parseInt(p.trim(), 10) || 0);
    const h = parts[0] || 0;
    const m = parts[1] || 0;
    const s = parts[2] || 0;
    return Math.max(0, h * 3600 + m * 60 + s);
  }

  // Si no tiene dos puntos pero es una secuencia continua de dígitos (ej. "0210" o "021530")
  if (clean.length === 3 || clean.length === 4) {
    const h = parseInt(clean.slice(0, 2), 10) || 0;
    const m = parseInt(clean.slice(2), 10) || 0;
    return Math.max(0, h * 3600 + m * 60);
  }
  if (clean.length >= 5) {
    const h = parseInt(clean.slice(0, 2), 10) || 0;
    const m = parseInt(clean.slice(2, 4), 10) || 0;
    const s = parseInt(clean.slice(4, 6), 10) || 0;
    return Math.max(0, h * 3600 + m * 60 + s);
  }

  // Número entero de horas (ej. "2")
  const num = parseInt(clean, 10);
  if (!isNaN(num)) {
    return Math.max(0, num * 3600);
  }

  return 0;
}

/**
 * Máscara automática para formato de tiempo "HH:MM:SS" (máximo 8 caracteres).
 * Inserta automáticamente los dos puntos (:) cada 2 dígitos numéricos.
 * Ejemplos:
 *  - "02" -> "02:" (cuando el usuario escribe hacia adelante)
 *  - "0215" -> "02:15:"
 *  - "021530" -> "02:15:30"
 *  - Si isDeleting es true, respeta el borrado sin forzar dos puntos inmediatamente.
 */
export function applyTimeMask(value: string, isDeleting: boolean = false): string {
  // Extraer únicamente dígitos (0-9) y limitar a 6 dígitos (HHMMSS)
  const digits = value.replace(/\D/g, '').slice(0, 6);

  if (!digits) return '';

  if (digits.length <= 2) {
    if (digits.length === 2 && !isDeleting) {
      return `${digits}:`;
    }
    return digits;
  }

  if (digits.length <= 4) {
    const hh = digits.slice(0, 2);
    const mm = digits.slice(2);
    if (digits.length === 4 && !isDeleting) {
      return `${hh}:${mm}:`;
    }
    return `${hh}:${mm}`;
  }

  // 5 o 6 dígitos
  const hh = digits.slice(0, 2);
  const mm = digits.slice(2, 4);
  const ss = digits.slice(4, 6);
  return `${hh}:${mm}:${ss}`;
}

/**
 * Normalizes user input into strict "HH:MM:SS".
 * If user enters "02:10" or "0210", completes to "02:10:00".
 * If user enters "2", "02", "2:" or "02:", completes to "02:00:00".
 * If invalid or incomplete (e.g. empty, ":", "::"), resets to "00:00:00".
 */
export function normalizeTimeToHHMMSS(input: string): string {
  // Elimina estrictamente cualquier carácter que no sea número o dos puntos
  const clean = input.replace(/[^0-9:]/g, '').trim();
  if (!clean || clean === ':' || clean === '::') return '00:00:00';

  // Si contiene dos puntos
  if (clean.includes(':')) {
    const parts = clean.split(':');

    if (parts.length === 2) {
      // Horas y minutos (ej. "2:10", "02:10", "2:", ":15")
      const h = parseInt(parts[0], 10) || 0;
      const m = parseInt(parts[1], 10) || 0;
      const safeH = Math.min(99, Math.max(0, h));
      const safeM = Math.min(59, Math.max(0, m));
      return `${String(safeH).padStart(2, '0')}:${String(safeM).padStart(2, '0')}:00`;
    }

    if (parts.length >= 3) {
      // parts.length >= 3 (ej. "02:10:00", "2:10:30", "02:10:")
      const h = parseInt(parts[0], 10) || 0;
      const m = parseInt(parts[1], 10) || 0;
      const s = parseInt(parts[2], 10) || 0;
      const safeH = Math.min(99, Math.max(0, h));
      const safeM = Math.min(59, Math.max(0, m));
      const safeS = Math.min(59, Math.max(0, s));
      return `${String(safeH).padStart(2, '0')}:${String(safeM).padStart(2, '0')}:${String(safeS).padStart(2, '0')}`;
    }
  }

  // Si no contiene dos puntos (secuencia continua de dígitos)
  const digits = clean.slice(0, 6);
  if (digits.length <= 2) {
    const h = parseInt(digits, 10) || 0;
    return `${String(Math.min(99, Math.max(0, h))).padStart(2, '0')}:00:00`;
  }
  if (digits.length <= 4) {
    const h = parseInt(digits.slice(0, 2), 10) || 0;
    const m = parseInt(digits.slice(2, 4), 10) || 0;
    const safeH = Math.min(99, Math.max(0, h));
    const safeM = Math.min(59, Math.max(0, m));
    return `${String(safeH).padStart(2, '0')}:${String(safeM).padStart(2, '0')}:00`;
  }

  // 5 o 6 dígitos continuos
  const h = parseInt(digits.slice(0, 2), 10) || 0;
  const m = parseInt(digits.slice(2, 4), 10) || 0;
  const s = parseInt(digits.slice(4, 6), 10) || 0;
  const safeH = Math.min(99, Math.max(0, h));
  const safeM = Math.min(59, Math.max(0, m));
  const safeS = Math.min(59, Math.max(0, s));
  return `${String(safeH).padStart(2, '0')}:${String(safeM).padStart(2, '0')}:${String(safeS).padStart(2, '0')}`;
}

/**
 * Gets the direct HH:MM:SS string from an activity without losing minutes
 */
export function getActivityTimeHHMMSS(act: DailyActivity): string {
  if (act.timeFormatted && act.timeFormatted.trim() !== '') {
    return normalizeTimeToHHMMSS(act.timeFormatted);
  }
  return formatHoursToHHMMSS(act.hours || 0);
}

export type SemanticConcept =
  | 'FECHA'
  | 'CARTA_ENTENDIMIENTO'
  | 'ES_FACTURABLE'
  | 'OTRO_TIPO_TAREA'
  | 'HORAS'
  | 'TICKET'
  | 'DESCRIPCION'
  | 'TIPO_TAREA'
  | 'AMBIENTE'
  | 'CLIENTE'
  | 'PROYECTO'
  | 'DEPARTAMENTO'
  | 'CENTRO_COSTO'
  | 'NOMBRE_ACTIVIDAD'
  | 'DESCONOCIDO';

export interface DetectedVariable {
  rowIndex: number;
  rawKey: string;
  concept: SemanticConcept;
  description: string;
}

export interface TemplateCatalogs {
  clients: string[];
  tasks: string[];
}

export const DEFAULT_TASKS_CATALOG: string[] = [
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

export const DEFAULT_ANONYMIZED_CLIENTS: string[] = [
  'Alborada Finanzas',
  'Aldea Crediticia',
  'Altiplano Pagos Digitales SA de CV',
  'IMPULSO Y DESARROLLO',
  'RESPALDA TU PATRIMONIO',
  'FINAMEXICO SUR',
  'BVA',
  'PROSPERAR',
  'VALORA SAPI DE CV',
  'NOVA MOVES',
  'NEXOPAGO',
  'CAJA AVANZA SA DE CV SFP',
  'CRECE',
  'CAPITAL 360 SA DE CV',
  'ENLACE NEGOCIOS SACV SOFOM ENR',
  'FORJAR PROSPERIDAD',
  'PAYLINK DE MÉXICO S.A.P.I DE C.V',
  'IMPULSAR MICROFINANCIERA ANDINA',
  'CREDIPLUS, S.A. DE C.V., SFP',
  'AVANZA-M',
  'FINEX',
  'AURELIA SA DE CV SOFOM ENR FINANCIERA SOLARIS',
  'CAPITAL SOLUTIONS PRIME',
  'FINANCIERA ALIADA',
  'Financiera del Pacífico',
  'FINANCIERA MONTEALTO SOFOM ENR',
  'FINANCIERA VALLE VERDE',
  'FINANCIERA AZTECA SUR',
  'Finnovar',
  'Fundación Horizonte',
  'MR CREDIFACIL',
  'LIMA CAPITAL SAPI DE CV',
  'Redline',
  'PRISMA FINANCIERO',
  'CROWDFIN',
  'NUEVA ALTERNATIVA MÉXICO',
  'ENERGAS',
  'OPERADORA INTEGRAL KORA',
  'SOLUCIONES FINANCIERAS PARA TU EMPRESA S.A. DE C.V. SOFOM E.N.R.',
  'PAGOÁGIL (ZN NETWORKS S.A DE C.V.)',
  'CREDIVIDA, S.A. DE C.V., SOFOM, E.N.R.',
  'NORTEFINANCIERA, S.A. DE C.V., SOFOM, E.N.R.',
  'IRONTECH',
  'FINACIMEX',
  'CUIDA TUS FINANZAS',
  'SAN MIGUEL DEL BAJÍO A.C.',
  'SERVICIOS ADMINISTRATIVOS VORTEX',
  'SIN CLIENTE',
  'ESTRATEGIAS PARA CRECER S A S',
  'CIMA FINANCIERA',
  'CORONA DEL SUR',
  'QUARTUS',
  'VLR',
  'KMF BUSINESS',
  'TODOS',
  'MERIDIANO DIGITAL',
  'CUMBRE REAL',
  'CUMBRE REAL AHORRO SEGURO',
  'ALIANZASA',
  'RUMBO A LA META',
  'RUMBO A LA COOP',
  'AURA SERVICIOS PATRIMONIALES, S.A. DE C.V.',
  'ORIZABA',
  'ZELTA',
  'Punto a la Izquierda',
];

const DEFAULT_SAFI_URL = 'http://portal.corporativo.local/entradaAplicacion.htm';

/**
 * Normalizes text for robust semantic matching (removes accents, special symbols, trims)
 */
export function normalizeKey(text: string): string {
  return text
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9_ ]/g, ' ')
    .trim();
}

/**
 * Checks whether a text in Columna B is a table header, instruction, or prompt rather than a catalog item
 */
function isHeaderOrInstruction(text: string): boolean {
  const t = text.trim().toUpperCase();
  if (t.length === 0) return true;

  // Encabezados o instrucciones comunes de hojas de catálogo
  if (
    t.includes('LISTA DE ACTIVIDADES') ||
    t.includes('ACTIVIDADES A REALIZAR') ||
    t.includes('LISTA DE TAREAS') ||
    t.includes('LISTA ACTIVIDADES')
  ) {
    return true;
  }

  if (
    t.includes('LISTAS DE NOMBRES') ||
    t.includes('LISTA DE NOMBRES') ||
    t.includes('NOMBRES CLIENTES') ||
    t.includes('LISTA CLIENTES') ||
    t.includes('LISTA DE CLIENTES')
  ) {
    return true;
  }

  if (
    t.includes('COPIAR Y PEGAR') ||
    t.includes('PEGAR EN') ||
    t.includes('COPIAR Y') ||
    (t.includes('COPIAR') && t.includes('ACTIVIDAD'))
  ) {
    return true;
  }

  if (
    t.includes('DESCRIPCION_TAREA') ||
    t.includes('CLIENTE_NOMBRE') ||
    t.includes('NOMBRE_CLIENTE') ||
    t.includes('NOMBRE DE CLIENTE')
  ) {
    return true;
  }

  // Palabras reservadas como encabezados de columna simples
  if (
    t === 'DESCRIPCION' ||
    t === 'CLIENTE' ||
    t === 'CLIENTES' ||
    t === 'NOMBRE' ||
    t === 'NOMBRES' ||
    t === 'TAREA' ||
    t === 'TAREAS' ||
    t === 'ACTIVIDAD' ||
    t === 'ACTIVIDADES' ||
    t === 'CODIGO' ||
    t === 'ID' ||
    t === 'NO' ||
    t === 'NUMERO' ||
    t === 'VALOR' ||
    t === 'OPCION' ||
    t === 'OPCIONES'
  ) {
    return true;
  }

  return false;
}

/**
 * Classifies a variable name from Column A into a semantic concept.
 * Note: FECHA has highest priority so CP001_FECHA_INICIO_ACTIVIDAD_INPUT is NEVER confused with ACTIVIDAD.
 */
export function classifySemanticKey(rawKey: string): SemanticConcept {
  const key = normalizeKey(rawKey);

  // 1. FECHA: Prioridad absoluta para que 'CP001_FECHA_INICIO_ACTIVIDAD_INPUT' y
  //    'CP001_FECHA_FIN_ACTIVIDAD_INPUT' NUNCA se confundan con 'ACTIVIDAD'.
  if (
    key.includes('FECHA') ||
    (key.includes('INICIO') && !key.includes('HORA')) ||
    (key.includes('FIN') && !key.includes('HORA')) ||
    key.includes('DATE') ||
    key.includes('DIA')
  ) {
    return 'FECHA';
  }

  // 2. Carta de entendimiento (SACE constante = "0")
  if (key.includes('CARTA') || key.includes('ENTENDIMIENTO')) {
    return 'CARTA_ENTENDIMIENTO';
  }

  // 3. Facturable (SACE constante = "No")
  if (key.includes('FACTURABLE')) {
    return 'ES_FACTURABLE';
  }

  // 4. Otro tipo de tarea (SACE constante = "")
  if (key.includes('OTRO') && (key.includes('TIPO') || key.includes('TAREA'))) {
    return 'OTRO_TIPO_TAREA';
  }

  // 5. Horas / Duración (Prioridad sobre 'NUMERO' para evitar falsos positivos con tickets)
  if (
    key.includes('HORA') ||
    key.includes('TRABAJADA') ||
    key.includes('DURACION') ||
    key.includes('TIEMPO')
  ) {
    return 'HORAS';
  }

  // 6. Ticket o Número (SACE constante = "0")
  if (
    key.includes('TICKET') ||
    key.includes('INCIDENCIA') ||
    key.includes('FOLIO') ||
    (key.includes('NUMERO') && !key.includes('HORA') && !key.includes('CARTA'))
  ) {
    return 'TICKET';
  }

  // 7. Descripción de la actividad
  if (
    key.includes('DESCRIPCION') ||
    key.includes('DETALLE') ||
    key.includes('EXPLICACION') ||
    key.includes('OBSERVACION')
  ) {
    return 'DESCRIPCION';
  }

  // 8. Tipo de Tarea (catálogo de LISTA TAREAS)
  if (
    (key.includes('TIPO') && key.includes('TAREA')) ||
    key.includes('CATEGORIA') ||
    key.includes('TIPO_ACTIVIDAD') ||
    key.includes('TIPO_SERVICIO')
  ) {
    return 'TIPO_TAREA';
  }

  // 9. Ambiente (SACE constante = "SIN AMBIENTE")
  if (key.includes('AMBIENTE') || key.includes('ENTORNO')) {
    return 'AMBIENTE';
  }

  // 10. Cliente (catálogo de Listas de Nombres)
  if (key.includes('CLIENTE')) {
    return 'CLIENTE';
  }

  // 11. Proyecto (SACE constante = "SIN PROYECTO" cuando es SELECT)
  if (key.includes('PROYECTO_SELECT') || (key.includes('PROYECTO') && !key.includes('NOMBRE'))) {
    return 'PROYECTO';
  }

  // 12. Departamento (SACE constante = "Fábrica - QA")
  if (
    key.includes('DEPARTAMENTO') ||
    key.includes('DEPTO') ||
    key.includes('AREA')
  ) {
    return 'DEPARTAMENTO';
  }

  // 13. Centro de Costo (SACE constante = "Control de Calidad")
  if (
    key.includes('CENTRO') ||
    key.includes('COSTO') ||
    key.includes('CECO')
  ) {
    return 'CENTRO_COSTO';
  }

  // 14. Nombre / Título / Actividad (CP001_NOMBRE_ACTIVIDAD_INPUT)
  if (
    (key.includes('NOMBRE') && !key.includes('CLIENTE')) ||
    (key.includes('ACTIVIDAD') && !key.includes('FECHA') && !key.includes('TIPO') && !key.includes('DESCRIPCION')) ||
    key.includes('TITULO')
  ) {
    return 'NOMBRE_ACTIVIDAD';
  }

  return 'DESCONOCIDO';
}

/**
 * Resolves the appropriate value for an activity based on SACE operational standards
 */
function resolveSemanticValue(
  concept: SemanticConcept,
  act: DailyActivity,
  currentDate: string,
  existingColBValue?: any
): string | number {
  switch (concept) {
    // 1. Fecha: ÚNICAMENTE la fecha seleccionada en el componente de fecha/calendario en formato "YYYY-MM-DD"
    case 'FECHA':
      return currentDate;

    // 2. Horas: El tiempo de la tarea en formato estricto "HH:MM:SS" (ej. "02:10:00", "01:45:00")
    case 'HORAS':
      return getActivityTimeHHMMSS(act);

    // 3. Descripción formal completa
    case 'DESCRIPCION':
      return act.description || '';

    // 4. Tipo de tarea: Opciones de LISTA TAREAS (defecto: 'SELECCIONAR')
    case 'TIPO_TAREA':
      return act.category && act.category.trim() !== '' ? act.category : 'SELECCIONAR';

    // 5. CP001_NUMERO TICKET_INPUT: siempre "0" (cero)
    case 'TICKET':
      return '0';

    // 6. CP001_TIPO_AMBIENTE_SELECT: siempre "SIN AMBIENTE"
    case 'AMBIENTE':
      return 'SIN AMBIENTE';

    // 7. Cliente: Opciones de Listas de Nombres (defecto: 'SIN CLIENTE')
    case 'CLIENTE':
      return act.client && act.client.trim() !== '' ? act.client : 'SIN CLIENTE';

    // 8. CP001_PROYECTO_SELECT: siempre "SIN PROYECTO"
    case 'PROYECTO':
      return 'SIN PROYECTO';

    // 9. Título sintético y claro de la actividad
    case 'NOMBRE_ACTIVIDAD':
      return act.project || act.description || 'Apoyo general';

    // 10. CP001_DEPARTAMENTO_SELECT: siempre "Fábrica - QA"
    case 'DEPARTAMENTO':
      return 'Fábrica - QA';

    // 11. CP001_CENTRO_DE_COSTO_SELECT: siempre "Control de Calidad"
    case 'CENTRO_COSTO':
      return 'Control de Calidad';

    // 12. CP001_CARTA_ENTENDIMIENTO_INPUT: siempre "0"
    case 'CARTA_ENTENDIMIENTO':
      return '0';

    // 13. CP001_ES_FACTURABLE?_SELECT: siempre "No"
    case 'ES_FACTURABLE':
      return 'No';

    // 14. CP001_OTRO_TIPO_TAREA_INPUT: vacío ("")
    case 'OTRO_TIPO_TAREA':
      return '';

    case 'DESCONOCIDO':
    default:
      return existingColBValue !== undefined ? existingColBValue : '';
  }
}

/**
 * Set a cell value in a SheetJS worksheet with coordinate range expansion
 */
function setCell(
  sheet: XLSX.WorkSheet,
  r: number,
  c: number,
  value: string | number
) {
  const cellAddress = XLSX.utils.encode_cell({ r, c });
  sheet[cellAddress] = {
    t: typeof value === 'number' ? 'n' : 's',
    v: value,
    w: String(value),
  };

  if (!sheet['!ref']) {
    sheet['!ref'] = `A1:B${r + 1}`;
  } else {
    const range = XLSX.utils.decode_range(sheet['!ref']);
    if (r > range.e.r) range.e.r = r;
    if (c > range.e.c) range.e.c = c;
    sheet['!ref'] = XLSX.utils.encode_range(range);
  }
}

/**
 * Get cell value from a SheetJS worksheet
 */
function getCellVal(sheet: XLSX.WorkSheet, r: number, c: number): any {
  const cellAddress = XLSX.utils.encode_cell({ r, c });
  const cell = sheet[cellAddress];
  return cell ? cell.v : undefined;
}

/**
 * Inspects all variables present in Column A of 'actividad1' dynamically
 */
export function inspectSheetVariables(sheet: XLSX.WorkSheet): DetectedVariable[] {
  const detected: DetectedVariable[] = [];
  if (!sheet['!ref']) return detected;

  const range = XLSX.utils.decode_range(sheet['!ref']);
  // Inspecciona todas las filas asignadas
  for (let r = 0; r <= range.e.r; ++r) {
    const cellVal = getCellVal(sheet, r, 0); // Columna A
    if (cellVal !== undefined && cellVal !== null) {
      const rawKey = String(cellVal).trim();
      if (rawKey.length > 0) {
        const norm = normalizeKey(rawKey);
        // Omitir encabezados genéricos de tabla en fila 0
        const isHeaderRow =
          r === 0 &&
          (norm === 'VARIABLE' ||
            norm === 'VARIABLES' ||
            norm === 'VARIABLE SACE' ||
            norm === 'VARIABLE_SACE' ||
            norm === 'CAMPO' ||
            norm === 'CAMPOS' ||
            norm === 'CAMPO CONFIGURACION');

        const isSectionBanner =
          (norm.includes('PROTOTITPO') || norm.includes('PROTOTIPO')) &&
          !norm.includes('INPUT') &&
          !norm.includes('SELECT');

        // La fila 0 es siempre el encabezado de variables e iteración (B1 = Iteración N),
        // por lo que nunca debe ser tratada como variable de datos de actividad.
        if (!isHeaderRow && !isSectionBanner && r > 0) {
          const concept = classifySemanticKey(rawKey);
          detected.push({
            rowIndex: r,
            rawKey,
            concept,
            description: getConceptDescription(concept),
          });
        }
      }
    }
  }

  return detected;
}

function getConceptDescription(concept: SemanticConcept): string {
  switch (concept) {
    case 'FECHA':
      return 'Fecha de inicio y fin (YYYY-MM-DD)';
    case 'HORAS':
      return 'Duración en formato HH:MM:SS';
    case 'DESCRIPCION':
      return 'Redacción técnica de la actividad';
    case 'TIPO_TAREA':
      return 'Tipo de tarea (LISTA TAREAS)';
    case 'TICKET':
      return 'Número de ticket ("0")';
    case 'AMBIENTE':
      return 'Ambiente ("SIN AMBIENTE")';
    case 'CLIENTE':
      return 'Cliente (Listas de Nombres)';
    case 'PROYECTO':
      return 'Proyecto ("SIN PROYECTO")';
    case 'NOMBRE_ACTIVIDAD':
      return 'Título sintético de la actividad';
    case 'DEPARTAMENTO':
      return 'Departamento ("Fábrica - QA")';
    case 'CENTRO_COSTO':
      return 'Centro de costo ("Control de Calidad")';
    case 'CARTA_ENTENDIMIENTO':
      return 'Carta de entendimiento ("0")';
    case 'ES_FACTURABLE':
      return 'Es facturable ("No")';
    case 'OTRO_TIPO_TAREA':
      return 'Otro tipo tarea ("")';
    default:
      return 'Variable predeterminada de plantilla';
  }
}

/**
 * Extracts dynamic catalogs for Clients ('Listas de Nombres') and Tasks ('LISTA TAREAS')
 * from the workbook currently loaded by the user.
 *
 * SPECIFIC INSTRUCTIONS:
 * - Para "Tipo de Tarea": Lee la hoja llamada 'LISTA TAREAS', toma los valores de la Columna B
 *   (omitiendo celdas vacías y textos de encabezado como 'Lista de Actividades a realizar' o 'Copiar y pegar...')
 *   y usa esos valores como las opciones del menú desplegable (<select>) en la tabla. Si la tarea no se detecta
 *   en las notas, selecciona por defecto "SELECCIONAR".
 * - Para "Cliente": Lee la hoja llamada 'Listas de Nombres', toma los valores de la Columna B
 *   (omitiendo celdas vacías y textos de encabezado como 'Listas de Nombres Clientes' o 'Copiar y pegar...')
 *   y usa esos valores como las opciones del menú desplegable (<select>) en la tabla. Agrega "SIN CLIENTE" y
 *   selecciónalo por defecto si el cliente no se detecta claramente en las notas.
 * - Si el archivo subido no tuviera esas hojas o no se ha subido plantilla, incluye un fallback seguro para
 *   que la interfaz nunca se rompa.
 */
export function extractCatalogsFromWorkbook(
  settings: AppSettings
): TemplateCatalogs {
  let wb: XLSX.WorkBook | null = null;
  if (settings.templateBinaryBase64) {
    try {
      wb = XLSX.read(settings.templateBinaryBase64, { type: 'base64' });
    } catch {
      wb = null;
    }
  }

  // Si aún no se ha subido plantilla o no pudo leerse el binario, usamos la estructura base viva
  if (!wb) {
    wb = createDefaultConfigWorkbook(settings);
  }

  // Fallbacks de seguridad basados en los catálogos corporativos anonimizados
  const defaultClients = [
    'SIN CLIENTE',
    ...DEFAULT_ANONYMIZED_CLIENTS.filter((c) => normalizeKey(c) !== 'SIN CLIENTE'),
  ];

  const defaultTasks = [...DEFAULT_TASKS_CATALOG];

  /**
   * Helper to extract values from Columna B (index 1) of a worksheet,
   * skipping headers and instruction rows.
   */
  const extractFromSheetColB = (ws: XLSX.WorkSheet | undefined): string[] => {
    if (!ws || !ws['!ref']) return [];
    const range = XLSX.utils.decode_range(ws['!ref']);
    const extracted: string[] = [];

    // Prioridad 1: Columna B (c = 1)
    if (range.e.c >= 1) {
      for (let r = range.s.r; r <= range.e.r; r++) {
        const cellAddress = XLSX.utils.encode_cell({ r, c: 1 });
        const cell = ws[cellAddress];
        if (cell && cell.v !== undefined && cell.v !== null) {
          const val = String(cell.v).trim();
          if (val.length > 0 && !isHeaderOrInstruction(val) && !extracted.includes(val)) {
            extracted.push(val);
          }
        }
      }
    }

    // Prioridad 2: Si la Columna B estuvo vacía o la hoja sólo tiene 1 columna, inspeccionar Columna A (c = 0)
    if (extracted.length === 0 && range.e.c >= 0) {
      for (let r = range.s.r; r <= range.e.r; r++) {
        const cellAddress = XLSX.utils.encode_cell({ r, c: 0 });
        const cell = ws[cellAddress];
        if (cell && cell.v !== undefined && cell.v !== null) {
          const val = String(cell.v).trim();
          if (
            val.length > 0 &&
            !isHeaderOrInstruction(val) &&
            !extracted.includes(val) &&
            isNaN(Number(val))
          ) {
            extracted.push(val);
          }
        }
      }
    }

    return extracted;
  };

  // 1. Clientes desde Columna B de 'Listas de Nombres'
  const clientSheetName =
    wb.SheetNames.find((n) => {
      const norm = normalizeKey(n);
      return (
        norm === 'LISTAS DE NOMBRES' ||
        norm === 'LISTA DE NOMBRES' ||
        norm === 'LISTAS_DE_NOMBRES' ||
        norm === 'NOMBRES CLIENTES' ||
        norm === 'LISTA CLIENTES' ||
        norm === 'CLIENTES' ||
        (norm.includes('LISTA') && (norm.includes('NOMBRE') || norm.includes('CLIENTE'))) ||
        norm.includes('CLIENTE') ||
        norm.includes('NOMBRES')
      );
    }) || 'Listas de Nombres';

  // 2. Tareas desde Columna B de 'LISTA TAREAS' (excluyendo cualquier hoja 'actividad1', etc.)
  const taskSheetName =
    wb.SheetNames.find((n) => {
      const norm = normalizeKey(n);
      if (norm.match(/^ACTIVIDAD\s*\d+$/i)) return false;
      return (
        norm === 'LISTA TAREAS' ||
        norm === 'LISTA DE TAREAS' ||
        norm === 'LISTA_TAREAS' ||
        norm === 'TAREAS' ||
        (norm.includes('LISTA') && norm.includes('TAREA')) ||
        (norm.includes('TAREA') && !norm.includes('OTRO'))
      );
    }) || 'LISTA TAREAS';

  const rawExtractedClients = extractFromSheetColB(wb.Sheets[clientSheetName]);
  const rawExtractedTasks = extractFromSheetColB(wb.Sheets[taskSheetName]);

  // Cliente: Asegurar que "SIN CLIENTE" siempre esté presente y en primer lugar
  let clients: string[];
  if (rawExtractedClients.length > 0) {
    const withoutSinCliente = rawExtractedClients.filter(
      (c) => normalizeKey(c) !== 'SIN CLIENTE'
    );
    clients = ['SIN CLIENTE', ...withoutSinCliente];
  } else {
    clients = defaultClients;
  }

  // Tareas: Asegurar que "SELECCIONAR" siempre esté presente y en primer lugar
  let tasks: string[];
  if (rawExtractedTasks.length > 0) {
    const withoutSeleccionar = rawExtractedTasks.filter(
      (t) => normalizeKey(t) !== 'SELECCIONAR'
    );
    tasks = ['SELECCIONAR', ...withoutSeleccionar];
  } else {
    tasks = defaultTasks;
  }

  return { clients, tasks };
}

/**
 * Generates the default Config.xlsx workbook structure when no binary file is uploaded
 */
export function createDefaultConfigWorkbook(
  settings: AppSettings,
  reportDate?: string
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  // 1. Hoja: LISTA TAREAS
  //    B2 = "Lista de Actividades a realizar"
  //    C3 = "Copiar y pegar cliente por si no aparece en la lista"
  //    B4:B22 = 19 tipos de tarea oficiales
  const wsTareas: XLSX.WorkSheet = {};
  setCell(wsTareas, 1, 1, 'Lista de Actividades a realizar'); // B2
  setCell(wsTareas, 2, 2, 'Copiar y pegar cliente por si no aparece en la lista'); // C3
  DEFAULT_TASKS_CATALOG.forEach((task, idx) => {
    setCell(wsTareas, 3 + idx, 1, task); // B4:B22
  });
  wsTareas['!cols'] = [{ wch: 6 }, { wch: 42 }, { wch: 52 }];
  XLSX.utils.book_append_sheet(wb, wsTareas, 'LISTA TAREAS');

  // 2. Hoja: Listas de Nombres
  //    B2 = "Listas de Nombres Clientes"
  //    C3 = "Copiar y pegar cliente por si no aparece en la lista"
  //    B5:B69 = 65 clientes anonimizados ("SIN CLIENTE" en B52, "TODOS" en B59)
  const wsNombres: XLSX.WorkSheet = {};
  setCell(wsNombres, 1, 1, 'Listas de Nombres Clientes'); // B2
  setCell(wsNombres, 2, 2, 'Copiar y pegar cliente por si no aparece en la lista'); // C3
  DEFAULT_ANONYMIZED_CLIENTS.forEach((client, idx) => {
    setCell(wsNombres, 4 + idx, 1, client); // B5:B69
  });
  wsNombres['!cols'] = [{ wch: 6 }, { wch: 64 }, { wch: 52 }];
  XLSX.utils.book_append_sheet(wb, wsNombres, 'Listas de Nombres');

  // 3. Hoja: SACEREGISTRO (A1:B5)
  const saceData = [
    ['Insumos', 'Iteración 1'],
    ['USUARIO', settings.username || ''],
    ['CONTRASEÑA', settings.password || ''],
    ['NAVEGADOR_SEGUNDO_PLANO', settings.headlessBrowser ? 'SI' : 'NO'],
    ['URL_SAFI', settings.portalUrl || DEFAULT_SAFI_URL],
  ];
  const wsSace = XLSX.utils.aoa_to_sheet(saceData);
  wsSace['!cols'] = [{ wch: 30 }, { wch: 54 }];
  XLSX.utils.book_append_sheet(wb, wsSace, 'SACEREGISTRO');

  // 4. Hoja: actividad1 (Plantilla base maestra A1:D16 con variables SACE y notas en Columna D)
  const currentDate =
    reportDate && reportDate.trim() !== ''
      ? reportDate.trim()
      : new Date().toISOString().split('T')[0];

  const actividadData = [
    ['Insumos', 'Iteración 1', '', 'Notas / Guía de llenado'],
    ['CP001 PROTOTITPO SACE', '', '', ''],
    ['CP001_NOMBRE_ACTIVIDAD_INPUT', '', '', 'Título breve y descriptivo de la actividad realizada'],
    ['CP001_CARTA_ENTENDIMIENTO_INPUT', '0', '', 'Colocar 0 si no aplica carta de entendimiento'],
    ['CP001_TIPO_AMBIENTE_SELECT', 'SIN AMBIENTE', '', 'Valor predeterminado: SIN AMBIENTE'],
    ['CP001_NUMERO TICKET_INPUT', '0', '', 'Colocar 0 si no aplica número de ticket'],
    ['CP001_DEPARTAMENTO_SELECT', 'Fábrica - QA', '', 'Departamento responsable (ej. Fábrica - QA)'],
    ['CP001_CLIENTE_SELECT', 'SIN CLIENTE', '', 'Copiar exactamente de la hoja Listas de Nombres (o SIN CLIENTE)'],
    ['CP001_PROYECTO_SELECT', 'SIN PROYECTO', '', 'Valor predeterminado: SIN PROYECTO'],
    ['CP001_TIPO_TAREA_SELECT', 'SELECCIONAR', '', 'Copiar exactamente de la hoja LISTA TAREAS'],
    ['CP001_OTRO_TIPO_TAREA_INPUT', '', '', 'Llenar únicamente cuando el tipo de tarea sea OTRO'],
    ['CP001_ES_FACTURABLE?_SELECT', 'No', '', 'Indicar Si o No (predeterminado: No)'],
    ['CP001_CENTRO_DE_COSTO_SELECT', 'Control de Calidad', '', 'Centro de costo asignado (ej. Control de Calidad)'],
    ['CP001_DESCRIPCION_ACTIVIDAD_INPUT', '', '', 'Descripción detallada y técnica de la actividad ejecutada'],
    ['CP001_FECHA_INICIO_ACTIVIDAD_INPUT', currentDate, '', 'Fecha de la actividad en formato estricto YYYY-MM-DD'],
    ['CP001_NUMERO_HORAS_TRABAJADAS_INPUT', '00:00:00', '', 'Duración en formato estricto HH:MM:SS (ej. 02:30:00)'],
  ];
  const wsActividad = XLSX.utils.aoa_to_sheet(actividadData);
  wsActividad['!cols'] = [{ wch: 40 }, { wch: 62 }, { wch: 4 }, { wch: 58 }];
  XLSX.utils.book_append_sheet(wb, wsActividad, 'actividad1');

  return wb;
}

/**
 * Injects user credentials and activities into the original template binary using
 * a dynamic agnostic engine that inspects Column A row-by-row and maps semantically,
 * enforcing all SACE operational constants and writing ONLY the selected calendar date
 * in CP001_FECHA_INICIO_ACTIVIDAD_INPUT and CP001_FECHA_FIN_ACTIVIDAD_INPUT.
 */
export function injectTemplateAndExport(
  settings: AppSettings,
  activities: DailyActivity[],
  reportDate?: string
): { success: boolean; mappedVariablesCount: number } {
  // Garantizar fecha estrictamente en formato "YYYY-MM-DD" desde el componente de calendario
  const currentDate =
    reportDate && reportDate.trim() !== ''
      ? reportDate.trim()
      : new Date().toISOString().split('T')[0];

  let wb: XLSX.WorkBook;

  // 1. Cargar el libro binario original cargado por el usuario o usar la plantilla base
  if (settings.templateBinaryBase64) {
    try {
      wb = XLSX.read(settings.templateBinaryBase64, {
        type: 'base64',
        cellStyles: true,
      });
    } catch {
      wb = createDefaultConfigWorkbook(settings, currentDate);
    }
  } else {
    wb = createDefaultConfigWorkbook(settings, currentDate);
  }

  // 2. Actualizar la hoja 'SACEREGISTRO' buscando semánticamente en Columna A
  let wsSace = wb.Sheets['SACEREGISTRO'];
  if (!wsSace) {
    wsSace = XLSX.utils.aoa_to_sheet([
      ['Insumos', 'Iteración 1'],
      ['USUARIO', settings.username || ''],
      ['CONTRASEÑA', settings.password || ''],
      ['NAVEGADOR_SEGUNDO_PLANO', settings.headlessBrowser ? 'SI' : 'NO'],
      ['URL_SAFI', settings.portalUrl || DEFAULT_SAFI_URL],
    ]);
    XLSX.utils.book_append_sheet(wb, wsSace, 'SACEREGISTRO');
  } else {
    const saceRange = XLSX.utils.decode_range(wsSace['!ref'] || 'A1:B1');
    const matchedSaceKeys = new Set<string>();

    for (let r = 0; r <= saceRange.e.r; ++r) {
      const cellVal = getCellVal(wsSace, r, 0);
      if (cellVal !== undefined && cellVal !== null) {
        const norm = normalizeKey(String(cellVal));

        if (norm.includes('USUARIO') || norm.includes('USER') || norm.includes('LOGIN')) {
          setCell(wsSace, r, 1, settings.username || '');
          matchedSaceKeys.add('USUARIO');
        } else if (
          norm.includes('CONTRASE') ||
          norm.includes('PASSWORD') ||
          norm.includes('PASS') ||
          norm.includes('CLAVE')
        ) {
          setCell(wsSace, r, 1, settings.password || '');
          matchedSaceKeys.add('CONTRASEÑA');
        } else if (
          norm.includes('SEGUNDO') ||
          norm.includes('PLANO') ||
          norm.includes('HEADLESS') ||
          norm.includes('NAVEGADOR')
        ) {
          setCell(wsSace, r, 1, settings.headlessBrowser ? 'SI' : 'NO');
          matchedSaceKeys.add('NAVEGADOR_SEGUNDO_PLANO');
        } else if (
          norm.includes('URL') ||
          norm.includes('PORTAL') ||
          norm.includes('SAFI') ||
          norm.includes('SACE') ||
          norm.includes('DIRECCION')
        ) {
          setCell(wsSace, r, 1, settings.portalUrl || DEFAULT_SAFI_URL);
          matchedSaceKeys.add('URL_SAFI');
        }
      }
    }

    let nextRow = saceRange.e.r + 1;
    if (!matchedSaceKeys.has('USUARIO')) {
      setCell(wsSace, nextRow, 0, 'USUARIO');
      setCell(wsSace, nextRow++, 1, settings.username || '');
    }
    if (!matchedSaceKeys.has('CONTRASEÑA')) {
      setCell(wsSace, nextRow, 0, 'CONTRASEÑA');
      setCell(wsSace, nextRow++, 1, settings.password || '');
    }
    if (!matchedSaceKeys.has('NAVEGADOR_SEGUNDO_PLANO')) {
      setCell(wsSace, nextRow, 0, 'NAVEGADOR_SEGUNDO_PLANO');
      setCell(wsSace, nextRow++, 1, settings.headlessBrowser ? 'SI' : 'NO');
    }
    if (!matchedSaceKeys.has('URL_SAFI')) {
      setCell(wsSace, nextRow, 0, 'URL_SAFI');
      setCell(wsSace, nextRow++, 1, settings.portalUrl || DEFAULT_SAFI_URL);
    }
  }

  // 3. Limpiar hojas previas de actividades clonadas ('actividad2', 'actividad3', ...)
  const originalSheetNames = [...wb.SheetNames];
  const activitySheetPattern = /^actividad(\d+)$/i;

  for (const sheetName of originalSheetNames) {
    const match = sheetName.match(activitySheetPattern);
    if (match && parseInt(match[1], 10) > 1) {
      delete wb.Sheets[sheetName];
      const index = wb.SheetNames.indexOf(sheetName);
      if (index > -1) {
        wb.SheetNames.splice(index, 1);
      }
    }
  }

  // 4. Localizar o inicializar 'actividad1' como molde maestro
  let wsActividad1 = wb.Sheets['actividad1'];
  if (!wsActividad1) {
    const defaultAct = createDefaultConfigWorkbook(settings, currentDate).Sheets['actividad1'];
    wsActividad1 = defaultAct;
    wb.Sheets['actividad1'] = wsActividad1;
    if (!wb.SheetNames.includes('actividad1')) {
      wb.SheetNames.push('actividad1');
    }
  }

  // 5. Motor dinámico agnóstico: Inspección fila por fila de Columna A
  const detectedVariables = inspectSheetVariables(wsActividad1);

  /**
   * Inyecta semánticamente los datos de una actividad en una hoja dada
   */
  const injectActivityAgnostic = (
    sheet: XLSX.WorkSheet,
    act: DailyActivity,
    iterationNumber: number
  ) => {
    // 1. Inyectar variables semánticas detectadas en filas 1..N
    if (detectedVariables.length > 0) {
      for (const item of detectedVariables) {
        if (item.rowIndex === 0) continue; // Nunca sobreescribir la fila de iteración (B1)
        const existingVal = getCellVal(sheet, item.rowIndex, 1);
        const resolved = resolveSemanticValue(
          item.concept,
          act,
          currentDate,
          existingVal
        );
        setCell(sheet, item.rowIndex, 1, resolved);
      }
    } else {
      // Fallback estándar completo con la estructura oficial de 16 filas SACE
      const fallbackMappings = [
        ['CP001 PROTOTITPO SACE', ''],
        ['CP001_NOMBRE_ACTIVIDAD_INPUT', act.project || 'Apoyo general'],
        ['CP001_CARTA_ENTENDIMIENTO_INPUT', '0'],
        ['CP001_TIPO_AMBIENTE_SELECT', 'SIN AMBIENTE'],
        ['CP001_NUMERO TICKET_INPUT', '0'],
        ['CP001_DEPARTAMENTO_SELECT', 'Fábrica - QA'],
        ['CP001_CLIENTE_SELECT', act.client || 'SIN CLIENTE'],
        ['CP001_PROYECTO_SELECT', 'SIN PROYECTO'],
        ['CP001_TIPO_TAREA_SELECT', act.category || 'SELECCIONAR'],
        ['CP001_OTRO_TIPO_TAREA_INPUT', ''],
        ['CP001_ES_FACTURABLE?_SELECT', 'No'],
        ['CP001_CENTRO_DE_COSTO_SELECT', 'Control de Calidad'],
        ['CP001_DESCRIPCION_ACTIVIDAD_INPUT', act.description || ''],
        ['CP001_FECHA_INICIO_ACTIVIDAD_INPUT', currentDate],
        ['CP001_NUMERO_HORAS_TRABAJADAS_INPUT', getActivityTimeHHMMSS(act)],
      ];
      fallbackMappings.forEach(([key, val], idx) => {
        setCell(sheet, idx + 1, 0, key);
        setCell(sheet, idx + 1, 1, val);
      });
    }

    // 2. Encabezado e Iteración obligatoria en Fila 0 (Celda A1 y Celda B1)
    // Celda A1: Conservar clave existente o colocar 'Insumos'
    const currentA1 = getCellVal(sheet, 0, 0);
    if (!currentA1 || String(currentA1).trim() === '') {
      setCell(sheet, 0, 0, 'Insumos');
    }

    // Celda B1: "Iteración N" estrictamente según el número correlativo de la hoja
    const iterationLabel = `Iteración ${iterationNumber}`;
    setCell(sheet, 0, 1, iterationLabel);
    sheet['B1'] = {
      t: 's',
      v: iterationLabel,
      w: iterationLabel,
    };
  };

  // Escribir los datos de la primera tarea en la Columna B de 'actividad1'
  if (activities.length > 0) {
    injectActivityAgnostic(wsActividad1, activities[0], 1);
  } else {
    const iterationLabel = 'Iteración 1';
    setCell(wsActividad1, 0, 1, iterationLabel);
    wsActividad1['B1'] = {
      t: 's',
      v: iterationLabel,
      w: iterationLabel,
    };
  }

  // 6. Para las tareas siguientes (tarea 2, 3... N):
  // Clona exactamente la hoja 'actividad1' con todas sus propiedades, celdas y estilos,
  // renómbrala secuencialmente ('actividad2', 'actividad3', etc.) e inyecta los datos.
  for (let i = 1; i < activities.length; i++) {
    const sheetName = `actividad${i + 1}`;
    const clonedSheet: XLSX.WorkSheet = JSON.parse(JSON.stringify(wsActividad1));

    injectActivityAgnostic(clonedSheet, activities[i], i + 1);

    wb.Sheets[sheetName] = clonedSheet;
  }

  // 7. ORDEN SECUENCIAL ESTRICTO DE PESTAÑAS (HOJAS):
  //    Al generar y descargar el libro Excel, organiza las pestañas exactamente en este orden:
  //    1º Las hojas de catálogo y configuración originales de la plantilla:
  //       - 'LISTA TAREAS'
  //       - 'Listas de Nombres'
  //       - 'SACEREGISTRO'
  //       (y cualquier otra hoja no-actividad presente en la plantilla)
  //    2º Todas las hojas de actividades en estricto orden numérico correlativo:
  //       - 'actividad1'
  //       - 'actividad2'
  //       - 'actividad3'
  //       - ... hasta 'actividadN'
  //    - 'actividad1' SIEMPRE antes de 'actividad2', y nunca al final del libro ni detrás de los catálogos.
  const finalSheetNames: string[] = [];

  const findSheetKey = (target: string): string | undefined => {
    const normTarget = normalizeKey(target);
    return Object.keys(wb.Sheets).find(
      (name) => normalizeKey(name) === normTarget
    );
  };

  // a) LISTA TAREAS
  const listaTareasKey = findSheetKey('LISTA TAREAS');
  if (listaTareasKey && wb.Sheets[listaTareasKey]) {
    finalSheetNames.push(listaTareasKey);
  }

  // b) Listas de Nombres
  const listasNombresKey = findSheetKey('Listas de Nombres');
  if (listasNombresKey && wb.Sheets[listasNombresKey]) {
    finalSheetNames.push(listasNombresKey);
  }

  // c) SACEREGISTRO
  const saceRegistroKey = findSheetKey('SACEREGISTRO');
  if (saceRegistroKey && wb.Sheets[saceRegistroKey]) {
    finalSheetNames.push(saceRegistroKey);
  }

  // d) Otras hojas de plantilla que no sean de actividades ni las 3 anteriores
  for (const name of Object.keys(wb.Sheets)) {
    if (
      !finalSheetNames.includes(name) &&
      !/^actividad\d+$/i.test(name.trim())
    ) {
      finalSheetNames.push(name);
    }
  }

  // e) Todas las hojas de actividades en estricto orden correlativo (actividad1, actividad2, ..., actividadN)
  const totalActCount = Math.max(1, activities.length);
  for (let i = 1; i <= totalActCount; i++) {
    const actSheetName = `actividad${i}`;
    if (wb.Sheets[actSheetName] && !finalSheetNames.includes(actSheetName)) {
      finalSheetNames.push(actSheetName);
    }
  }

  // Asignar el orden final a SheetNames
  wb.SheetNames = finalSheetNames;

  // 8. Descarga el archivo final con el nombre exacto "Config.xlsx"
  const wbOut = XLSX.write(wb, {
    bookType: 'xlsx',
    type: 'array',
  });

  const blob = new Blob([wbOut], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'Config.xlsx';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);

  return {
    success: true,
    mappedVariablesCount: detectedVariables.length,
  };
}
