import React, { useState, useRef, useMemo } from 'react';
import { AppSettings, DailyActivity, TabType } from '../types';
import { formatFileSize } from '../utils/storage';
import {
  formatSecondsToHHMMSS,
  parseTimeToSeconds,
  getActivityTimeHHMMSS,
  extractCatalogsFromWorkbook,
} from '../utils/excelInjection';
import { extractTextFromPdfFile } from '../utils/pdfExtractor';
import { extractTextFromImageBase64 } from '../utils/imageOcr';
import {
  Calendar,
  Clock,
  ArrowRight,
  MessageSquare,
  FileUp,
  FileText,
  Sparkles,
  CheckCircle2,
  Trash2,
  RefreshCw,
  HelpCircle,
  Check,
  ChevronDown,
  ChevronUp,
  X,
  FileCode,
  Image as ImageIcon,
  Building2,
  Zap,
  PlusCircle,
  Plus,
  Layers,
  AlertTriangle,
  FileSpreadsheet,
} from 'lucide-react';

interface PrepararDiaViewProps {
  settings: AppSettings;
  activities: DailyActivity[];
  onSetActivities: (activities: DailyActivity[]) => void;
  onRemoveActivity: (id: string) => void;
  onNavigate: (tab: TabType) => void;
  onOpenTemplateModal?: () => void;
  selectedDate?: string;
  onSelectDate?: (date: string) => void;
}

interface UploadedFileItem {
  id: string;
  name: string;
  size: number;
  type: string;
  mimeType?: string;
  content?: string;
  extractedText?: string;
  isBase64?: boolean;
}

export const PrepararDiaView: React.FC<PrepararDiaViewProps> = ({
  settings,
  activities,
  onSetActivities,
  onRemoveActivity,
  onNavigate,
  onOpenTemplateModal,
  selectedDate: externalDate,
  onSelectDate: externalSetDate,
}) => {
  const [internalDate, setInternalDate] = useState<string>(() => {
    const today = new Date();
    return today.toISOString().split('T')[0];
  });

  const selectedDate = externalDate || internalDate;
  const setSelectedDate = externalSetDate || setInternalDate;

  // Vía 1: Zoho Cliq
  const [cliqSynced, setCliqSynced] = useState<boolean>(false);
  const [cliqLoading, setCliqLoading] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Vía 2: Archivos / Capturas
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFileItem[]>([]);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Vía 3: Pegado rápido / notas de bloc (abierto por defecto para aprovechar el alto disponible junto a Vía 2)
  const SAMPLE_QUICK_NOTES =
    '• Integré el folio 7628 del cliente Finnovar y tardé 3 horas, debido a los contratiempos del equipo de desarrollo que no corregía los errores reportados.\n' +
    '• De 12:00 a 14:30 tuve sesión de seguimiento y pruebas QA con el cliente Alborada Finanzas para validar la liberación en pre-producción.\n' +
    '• Llamada de 1 hora y media con el equipo técnico para revisar el ticket INC-4029 de NEXOPAGO.\n' +
    '• 17:00 - 18:00 Sesión de scrum diaria y cierre operativo de cambios.';

  const QUICK_NOTES_PLACEHOLDER =
    'Ejemplos de cómo puedes escribir tu jornada:\n' + SAMPLE_QUICK_NOTES;

  const [showQuickNotes, setShowQuickNotes] = useState<boolean>(true);
  const [quickNotesText, setQuickNotesText] = useState<string>('');

  // Estado del proceso de análisis IA independiente y OCR de imágenes
  const [analyzingSource, setAnalyzingSource] = useState<string | null>(null);
  const [ocrStatusMessage, setOcrStatusMessage] = useState<string | null>(null);
  const [analysisStageMessage, setAnalysisStageMessage] = useState<string | null>(null);
  const [analysisSuccessNotice, setAnalysisSuccessNotice] = useState<string | null>(null);

  const activeProgressMessage =
    ocrStatusMessage || analysisStageMessage || 'Clasificando actividades y tiempos...';

  // Cálculo estricto de tiempo en segundos (meta: 08:00:00 exactas)
  const totalSeconds = useMemo(() => {
    return activities.reduce((acc, curr) => {
      const timeStr = getActivityTimeHHMMSS(curr);
      return acc + parseTimeToSeconds(timeStr);
    }, 0);
  }, [activities]);

  const targetSeconds = 8 * 3600; // 28800 segundos = 08:00:00
  const isTargetMet = totalSeconds === targetSeconds;
  const isTargetExceeded = totalSeconds > targetSeconds;
  const missingSeconds = Math.max(0, targetSeconds - totalSeconds);

  const totalFormatted = formatSecondsToHHMMSS(totalSeconds);
  const missingFormatted = formatSecondsToHHMMSS(missingSeconds);
  const totalHoursDecimal = Number((totalSeconds / 3600).toFixed(2));

  // Trigger Toast
  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  // Vía 1 Handler: Sincronizar Zoho Cliq
  const handleSyncCliq = () => {
    setCliqLoading(true);
    setTimeout(() => {
      setCliqLoading(false);
      setCliqSynced(true);
      triggerToast('3 conversaciones de soporte y despliegue sincronizadas desde Zoho Cliq');
    }, 600);
  };

  // Vía 2 Handlers: Archivos con lectura de contenido real y deduplicación exacta (nombre + tamaño)
  const handleFileUpload = (files: FileList | null) => {
    if (!files || files.length === 0) return;

    const existingKeys = new Set(uploadedFiles.map((item) => `${item.name}::${item.size}`));
    const filesToProcess: File[] = [];
    const duplicateNames: string[] = [];

    Array.from(files).forEach((f) => {
      const key = `${f.name}::${f.size}`;
      if (existingKeys.has(key)) {
        duplicateNames.push(f.name);
      } else {
        existingKeys.add(key);
        filesToProcess.push(f);
      }
    });

    // Liberar el input file nativo para permitir volver a seleccionar el mismo archivo si se elimina luego
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    filesToProcess.forEach((f) => {
      const isImg = !!f.name.match(/\.(png|jpg|jpeg)$/i);
      const isPdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
      const isDoc = !!f.name.match(/\.(docx?)$/i);
      const fileType = isPdf ? 'pdf' : isImg ? 'image' : isDoc ? 'document' : 'text';

      const reader = new FileReader();

      if (isImg || isPdf || isDoc) {
        // Lector binario / DataURL para imágenes, PDFs y documentos comprimidos (.docx / .doc)
        reader.onload = async (e) => {
          const res = e.target?.result;
          let b64 = '';
          if (typeof res === 'string') {
            b64 = res.includes(',') ? res.split(',')[1] : res;
          }
          const mimeType = isDoc
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : isPdf
            ? 'application/pdf'
            : f.type || 'image/png';

          // Para archivos PDF, extraer texto real seleccionable de todas las páginas antes de enviar al analizador
          let extractedText = '';
          if (isPdf) {
            extractedText = await extractTextFromPdfFile(f);
          }

          const newItem: UploadedFileItem = {
            id: `file-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
            name: f.name,
            size: f.size,
            type: fileType,
            mimeType,
            content: b64,
            extractedText: extractedText || undefined,
            isBase64: true,
          };
          setUploadedFiles((prev) =>
            prev.some((p) => p.name === newItem.name && p.size === newItem.size)
              ? prev
              : [...prev, newItem]
          );
        };
        reader.readAsDataURL(f);
      } else {
        // Lectura de texto plano ÚNICAMENTE para extensiones genuinas (.txt, .md, .log, .csv)
        reader.onload = (e) => {
          const textContent = (e.target?.result as string) || '';
          const newItem: UploadedFileItem = {
            id: `file-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
            name: f.name,
            size: f.size,
            type: fileType,
            mimeType: f.type || 'text/plain',
            content: textContent,
            isBase64: false,
          };
          setUploadedFiles((prev) =>
            prev.some((p) => p.name === newItem.name && p.size === newItem.size)
              ? prev
              : [...prev, newItem]
          );
        };
        reader.readAsText(f);
      }
    });

    if (filesToProcess.length === 0 && duplicateNames.length > 0) {
      if (duplicateNames.length === 1) {
        triggerToast(`El archivo '${duplicateNames[0]}' ya se encuentra en la lista para analizar.`);
      } else {
        triggerToast(
          `El archivo '${duplicateNames[0]}' y ${duplicateNames.length - 1} archivo(s) más ya se encuentran en la lista para analizar.`
        );
      }
    } else if (filesToProcess.length > 0 && duplicateNames.length > 0) {
      if (duplicateNames.length === 1) {
        triggerToast(
          `${filesToProcess.length} archivo(s) cargado(s). El archivo '${duplicateNames[0]}' ya se encuentra en la lista para analizar.`
        );
      } else {
        triggerToast(
          `${filesToProcess.length} archivo(s) cargado(s). Se omitieron ${duplicateNames.length} archivo(s) que ya estaban en la lista.`
        );
      }
    } else if (filesToProcess.length > 0) {
      triggerToast(`${filesToProcess.length} archivo(s) cargado(s) para análisis.`);
    }
  };

  const handleRemoveFile = (id: string) => {
    setUploadedFiles((prev) => prev.filter((f) => f.id !== id));
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleLoadSampleFile = () => {
    const sampleContent = [
      'apuntes del dia - jornada operativa (pendiente subir al SACE)',
      '',
      '9:00 a 10:30 estuve revisando lo del folio 8412 de Alborada Finanzas, el ambiente de QA estaba lentisimo y tuve que reiniciar el servicio de colas dos veces para que pasaran las pruebas de dispersion. al final si quedo validado el flujo principal.',
      '',
      'despues me fui por un cafe y entre a la llamada de seguimiento con el equipo de Finnovar, nos echamos 1 hora y media viendo porque no les cuadraba el reporte de conciliacion (resulto que tenian mal un filtro de fecha en su consulta, pero igual documente la evidencia).',
      '',
      '12:30 - 13:30 apoye a los de infraestructura con la revision de certificados SSL que estaban por vencer en el portal de Prisma Financiero, me pasaron el .pfx nuevo y validamos que levantara sin alertas en pre-produccion.',
      '',
      '14:30 a 16:00 sesion tecnica de seguimiento con ENERGAS sobre el folio 9045 para revisar hallazgos de pruebas integrales y criterios de liberacion en pre-produccion, quedo todo sin bloqueos.',
      '',
      'en la tarde de 16:00 a 18:00 integre la rama del hotfix DEV-2190 para Nexopago, hubo un conflicto menor en el archivo de configuracion pero lo resolvimos con el lider tecnico y dejamos lista la hoja de liberacion.',
      '',
      '18:00 a 18:30 cierre rapido del dia, actualizacion de estatus en el tablero de scrum y verificacion de que no quedaran tickets criticos pendientes.',
    ].join('\n');

    const sampleName = 'notas_jornada_soporte.txt';
    const sampleSize = sampleContent.length;

    if (uploadedFiles.some((item) => item.name === sampleName && item.size === sampleSize)) {
      triggerToast(`El archivo '${sampleName}' ya se encuentra en la lista para analizar.`);
      return;
    }

    const sample: UploadedFileItem = {
      id: `file-${Date.now()}`,
      name: sampleName,
      size: sampleSize,
      type: 'text',
      mimeType: 'text/plain',
      content: sampleContent,
      isBase64: false,
    };
    setUploadedFiles((prev) =>
      prev.some((p) => p.name === sample.name && p.size === sample.size) ? prev : [...prev, sample]
    );
    triggerToast('Archivo de ejemplo cargado: notas_jornada_soporte.txt');
  };

  const handleLoadSampleNotes = () => {
    setShowQuickNotes(true);
    setQuickNotesText(SAMPLE_QUICK_NOTES);
    triggerToast('Notas de ejemplo cargadas en la Vía 3.');
  };

  /**
   * PROCESAMIENTO INCREMENTAL (APPEND):
   * Llama al servicio /api/analyze enviando ÚNICA Y EXCLUSIVAMENTE los insumos reales.
   * Aplica el Protocolo Universal de Resolución Temporal (Envolvente, Declarado, Atómico).
   */
  const processAndAppendActivities = async (
    sourceType: 'files' | 'text' | 'cliq' | 'all',
    sourceDisplayName: string
  ) => {
    setAnalyzingSource(sourceType);
    setOcrStatusMessage(null);
    setAnalysisSuccessNotice(null);

    const hasFilesForAnalysis =
      (sourceType === 'files' || sourceType === 'all') && uploadedFiles.length > 0;
    let phase2Timer: ReturnType<typeof setTimeout> | null = null;
    let phase3Timer: ReturnType<typeof setTimeout> | null = null;
    const clearPhaseTimers = () => {
      if (phase2Timer) {
        clearTimeout(phase2Timer);
        phase2Timer = null;
      }
      if (phase3Timer) {
        clearTimeout(phase3Timer);
        phase3Timer = null;
      }
    };

    if (hasFilesForAnalysis) {
      setAnalysisStageMessage('Leyendo documentos y capturas...');
      phase2Timer = setTimeout(() => {
        setAnalysisStageMessage('Clasificando actividades y tiempos...');
      }, 500);
      phase3Timer = setTimeout(() => {
        setAnalysisStageMessage('Consolidando bitácora del día...');
      }, 2200);
    } else {
      setAnalysisStageMessage('Clasificando actividades y tiempos...');
      phase3Timer = setTimeout(() => {
        setAnalysisStageMessage('Consolidando bitácora del día...');
      }, 1400);
    }

    try {
      const catalogs = extractCatalogsFromWorkbook(settings);
      const cliqPayload = cliqSynced
        ? [
            {
              channel: '#soporte-qa-release',
              text:
                '[09:00] Carlos Ruiz (Líder Técnico): Buen día equipo, por favor apóyennos con la revisión y pruebas QA del Folio 8412 de Alborada Finanzas en ambiente de QA.\n' +
                '[09:45] Enrique (Release Management): Revisando logs y reiniciando el servicio de colas para estabilizar el entorno de dispersión.\n' +
                '[11:00] Enrique (Release Management): Listo Carlos, ya quedó validado el flujo principal de dispersión del Folio 8412 para Alborada Finanzas.',
            },
            {
              channel: '#despliegues-prod',
              text:
                '[11:30] Sofía Navarro (QA): Nos acaban de autorizar la integración de rama del hotfix DEV-2190 para el cliente NEXOPAGO, se requiere dejar lista la hoja de liberación.\n' +
                '[12:20] Enrique (Release Management): Resolviendo un conflicto menor en el archivo de configuración junto con el líder técnico.\n' +
                '[13:30] Enrique (Release Management): Integración de rama del hotfix DEV-2190 completada y hoja de liberación lista para NEXOPAGO.',
            },
            {
              channel: '#daily-scrum',
              text:
                '[17:00] Carlos Ruiz (Líder Técnico): Arrancamos la sesión diaria de Scrum para revisar el estatus del tablero y cierre operativo del día.\n' +
                '[17:30] Enrique (Release Management): Tablero de Scrum actualizado y sin tickets críticos pendientes para el cierre.',
            },
          ]
        : [];

      const sendAnalyzeRequest = async (
        filesToSend: UploadedFileItem[],
        clientSupportsOcr: boolean,
        skipGemini = false
      ) => {
        const res = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sourceType,
            textNotes: quickNotesText,
            files: filesToSend,
            cliqMessages: cliqPayload,
            catalogs,
            clientSupportsOcr,
            skipGemini,
          }),
        });

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.error || 'Error en el servidor al analizar');
        }
        return res.json();
      };

      const hasPendingImages =
        (sourceType === 'files' || sourceType === 'all') &&
        uploadedFiles.some(
          (f) =>
            (f.type === 'image' || /\.(png|jpg|jpeg)$/i.test(f.name)) &&
            f.isBase64 &&
            f.content &&
            !f.extractedText?.trim()
        );

      let data = await sendAnalyzeRequest(uploadedFiles, hasPendingImages, false);

      // Si el servidor opera en modo de respaldo local (sin API Key o fallo de Gemini),
      // ejecutar OCR en el navegador (Tesseract.js spa+eng) manteniendo el indicador activo
      if (data?.needsClientOcr && hasPendingImages) {
        clearPhaseTimers();
        setAnalysisStageMessage('Leyendo documentos y capturas...');
        setOcrStatusMessage('Leyendo documentos y capturas...');
        const enrichedFiles: UploadedFileItem[] = [];

        for (const f of uploadedFiles) {
          const isImgFile = f.type === 'image' || /\.(png|jpg|jpeg)$/i.test(f.name);
          if (isImgFile && f.isBase64 && f.content && !f.extractedText?.trim()) {
            const ocrText = await extractTextFromImageBase64(
              f.content,
              f.mimeType || 'image/png',
              (pct) => {
                setOcrStatusMessage(
                  pct > 0 && pct < 100
                    ? `Leyendo documentos y capturas... (${pct}%)`
                    : 'Leyendo documentos y capturas...'
                );
              }
            );
            enrichedFiles.push({
              ...f,
              extractedText: ocrText || undefined,
            });
          } else {
            enrichedFiles.push(f);
          }
        }

        // Persistir texto OCR en el estado local para no repetir lectura si se vuelve a analizar
        setUploadedFiles(enrichedFiles);
        setOcrStatusMessage(null);
        setAnalysisStageMessage('Clasificando actividades y tiempos...');
        phase3Timer = setTimeout(() => {
          setAnalysisStageMessage('Consolidando bitácora del día...');
        }, 1200);
        data = await sendAnalyzeRequest(enrichedFiles, false, true);
      }

      clearPhaseTimers();
      setOcrStatusMessage(null);
      setAnalysisStageMessage('Consolidando bitácora del día...');

      const newItems: DailyActivity[] = data.activities || [];

      if (newItems.length === 0) {
        triggerToast('No se identificaron actividades estructurables en este insumo.');
        return;
      }

      // MODALIDAD INCREMENTAL (APPEND): Conserva las filas que ya existen y agrega al final
      const wasAlreadyMet = totalSeconds >= targetSeconds;
      const updated = [...activities, ...newItems];
      onSetActivities(updated);

      // Limpieza automática de la bandeja "Archivos listos" (Vía 2) únicamente tras análisis exitoso
      const processedVia2Files =
        (sourceType === 'files' || sourceType === 'all') && uploadedFiles.length > 0;
      if (processedVia2Files) {
        setUploadedFiles([]);
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
        triggerToast('Archivos procesados y agregados a la bitácora.');
      } else if (wasAlreadyMet) {
        triggerToast(`La jornada ya estaba cubierta (08:00:00). Se agregaron +${newItems.length} actividad(es) al final.`);
      } else {
        triggerToast(`+${newItems.length} actividad(es) agregada(s) incrementalmente desde ${sourceDisplayName}.`);
      }

      setAnalysisSuccessNotice(
        `Se agregaron +${newItems.length} actividad(es) desde ${sourceDisplayName}. Total acumulado: ${formatSecondsToHHMMSS(
          totalSeconds + newItems.reduce((acc, a) => acc + parseTimeToSeconds(getActivityTimeHHMMSS(a)), 0)
        )}`
      );
      setTimeout(() => setAnalysisSuccessNotice(null), 5000);
    } catch (err: any) {
      console.error('Error al analizar:', err);
      triggerToast(err.message || 'Error al procesar insumos');
    } finally {
      clearPhaseTimers();
      setAnalyzingSource(null);
      setOcrStatusMessage(null);
      setAnalysisStageMessage(null);
    }
  };

  // Botón para cuadrar tiempo faltante con actividad reglamentaria de cierre
  const handleAddClosingSync = () => {
    if (missingSeconds <= 0) return;

    const diffFormatted = formatSecondsToHHMMSS(missingSeconds);
    const diffHours = Number((missingSeconds / 3600).toFixed(4));

    const closingActivity: DailyActivity = {
      id: `act-${Date.now()}-cierre`,
      project: 'Cierre de Jornada y Sincronización',
      client: 'SIN CLIENTE',
      description: 'Sincronización de cierre de jornada, conciliación de bitácora y reporte operativo.',
      category: 'FAB-ACTIVIDAD EXPRESS',
      hours: diffHours,
      timeFormatted: diffFormatted,
      sourceEvidence: 'Ajuste de Cierre (Reglamentario)',
      ticketReference: '0',
    };
    onSetActivities([...activities, closingActivity]);
    triggerToast(`+1 actividad agregada para completar 08:00:00 (+${diffFormatted})`);
  };

  const handleAddManualActivity = () => {
    const manualActivity: DailyActivity = {
      id: `act-${Date.now()}-manual`,
      project: 'Actividad General / Soporte',
      client: 'SIN CLIENTE',
      description: 'Atención técnica a tareas operativas y seguimiento de jornada.',
      category: 'SELECCIONAR',
      hours: 1,
      timeFormatted: '01:00:00',
      sourceEvidence: 'Ingreso manual',
      ticketReference: '0',
    };
    onSetActivities([...activities, manualActivity]);
    triggerToast('+1 actividad manual añadida a la bitácora.');
  };

  return (
    <div className="lg:h-full flex flex-col min-h-0 lg:overflow-hidden space-y-2.5">
      {/* Toast Notifier */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-lg bg-slate-900 text-white shadow-xl border border-slate-700 text-xs font-semibold animate-in slide-in-from-top-2 duration-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header Bar - Compact & Executive Application Shell Header */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-2xs px-4 py-2.5 sm:px-5 sm:py-3 shrink-0">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          {/* Title & Info */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-blue-600">Ingesta de Jornada</span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className="font-medium truncate">
                Sesión de {settings.username || 'Ingeniero'}
              </span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() =>
                  onOpenTemplateModal ? onOpenTemplateModal() : onNavigate('ajustes')
                }
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/90 text-emerald-800 font-semibold transition-colors cursor-pointer whitespace-nowrap"
                title="Haz clic para cargar o cambiar la plantilla Config.xlsx"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Plantilla: {settings.templateFileName || 'Config.xlsx'}</span>
              </button>
            </div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 mt-0.5">
              Preparar Reporte del Día
            </h1>
          </div>

          {/* Controls: Date Picker & Total Hours Badge */}
          <div className="flex items-center gap-2.5 shrink-0 self-end md:self-auto">
            {/* Date Selector */}
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-50 rounded-lg border border-slate-200 text-xs text-slate-700 shadow-2xs">
              <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent font-medium text-slate-800 text-xs focus:outline-none cursor-pointer"
              />
            </div>

            {/* Total Hours Badge */}
            <div
              className={`px-3 py-1.5 rounded-lg border text-right transition-colors shadow-2xs ${
                isTargetMet
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : isTargetExceeded
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-blue-50/70 border-blue-200 text-blue-900'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider hidden sm:inline">
                  Total:
                </span>
                <span className="text-sm font-mono font-bold tabular-nums">
                  {totalFormatted}
                </span>
                <span className="text-[11px] font-sans font-normal text-slate-500">
                  / 08:00:00
                </span>
              </div>
            </div>

            {/* Quick Link to Review */}
            <button
              onClick={() => onNavigate('revisar')}
              disabled={activities.length === 0}
              className={`hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all shadow-2xs border ${
                activities.length > 0
                  ? 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200 cursor-pointer'
                  : 'bg-slate-50 text-slate-300 border-slate-200 cursor-not-allowed'
              }`}
              title="Ir directamente a Revisar y Descargar"
            >
              <span>Revisar</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Grid: Insumos (Left) + Actividades (Right) - Fills viewport height */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3.5 lg:gap-4 items-stretch lg:overflow-hidden">
        {/* TARJETA IZQUIERDA: Insumos y Evidencias de la Jornada */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200/90 shadow-2xs p-3.5 sm:p-4 flex flex-col justify-between h-full min-h-0 lg:overflow-hidden">
          {/* Header del Panel */}
          <div className="pb-2.5 border-b border-slate-100 shrink-0">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-md bg-blue-50 text-blue-700 flex items-center justify-center font-bold text-xs shrink-0">
                <Zap className="w-3.5 h-3.5" />
              </div>
              <h2 className="text-sm font-semibold text-slate-900">
                Insumos y Evidencias de la Jornada
              </h2>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
              Analiza cada fuente de manera independiente o usa el botón global al final.
            </p>
          </div>

          {/* Cuerpo Scrollable de Insumos: Cada tarjeta conserva su altura intrínseca completa */}
          <div className="flex-1 min-h-0 flex flex-col gap-2.5 py-2.5 overflow-y-auto pr-0.5">
            {/* VÍA 1: Zoho Cliq */}
            <div className="shrink-0 p-2.5 rounded-lg bg-slate-50/80 border border-slate-200/90 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-md bg-orange-100 text-orange-700 flex items-center justify-center font-bold text-xs shrink-0">
                    <MessageSquare className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-semibold text-slate-900 leading-tight truncate">
                        Vía 1: Mensajes de Zoho Cliq
                      </span>
                      <span className="shrink-0 bg-orange-100/80 text-orange-800 border border-orange-200 text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none">
                        Simulación · Demo
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500 block truncate">
                      Canales de soporte, llamadas y despliegues
                    </span>
                  </div>
                </div>

                {cliqSynced && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 shrink-0">
                    <Check className="w-3.5 h-3.5" />
                    Sincronizado
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleSyncCliq}
                disabled={cliqLoading}
                className="w-full py-1.5 px-3 rounded-lg border border-orange-200 bg-orange-50 hover:bg-orange-100 active:bg-orange-200/80 text-orange-800 text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {cliqLoading ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-orange-700" />
                    <span>Recuperando chats del día...</span>
                  </>
                ) : (
                  <>
                    <MessageSquare className="w-3.5 h-3.5 text-orange-700" />
                    <span>
                      {cliqSynced
                        ? 'Actualizar conversaciones de Zoho Cliq'
                        : 'Sincronizar Zoho Cliq de la fecha'}
                    </span>
                  </>
                )}
              </button>

              <p className="text-[10.5px] leading-snug text-slate-600 bg-orange-50/70 border border-orange-200/70 rounded-md px-2.5 py-1.5">
                Nota de prototipo: Esta sincronización es una simulación de prueba para ilustrar cómo operaría la integración automática con Zoho Cliq. Para procesar insumos reales, utiliza la Vía 2 o la Vía 3.
              </p>

              {cliqSynced && (
                <div className="space-y-1.5 pt-1 border-t border-orange-200/50">
                  <div className="space-y-1 text-[11px] text-slate-600">
                    <div className="flex items-center justify-between text-slate-700 font-medium">
                      <span>#soporte-qa-release [09:00 - 11:00]</span>
                      <span className="text-emerald-700 font-semibold font-mono tabular-nums text-[10px]">Folio 8412 · 02:00:00</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-700 font-medium">
                      <span>#despliegues-prod [11:30 - 13:30]</span>
                      <span className="text-emerald-700 font-semibold font-mono tabular-nums text-[10px]">DEV-2190 · 02:00:00</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-700 font-medium">
                      <span>#daily-scrum [17:00 - 17:30]</span>
                      <span className="text-slate-500 font-mono tabular-nums text-[10px]">00:30:00</span>
                    </div>
                  </div>

                  {/* Botón dedicado Vía 1 */}
                  <button
                    type="button"
                    onClick={() => processAndAppendActivities('cliq', 'conversaciones de Zoho Cliq')}
                    disabled={analyzingSource !== null}
                    className="w-full py-1.5 px-2.5 rounded-lg border border-orange-300 bg-orange-100 hover:bg-orange-200 active:bg-orange-300/80 text-orange-900 text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {analyzingSource === 'cliq' ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-orange-800 shrink-0" />
                        <span>{activeProgressMessage}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5 text-orange-800" />
                        <span>Analizar conversaciones de Zoho Cliq</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* VÍA 2: Archivos o Capturas del Día (Altura intrínseca sin encogimiento) */}
            <div className="shrink-0 flex flex-col p-3 rounded-xl bg-gradient-to-b from-blue-50/50 to-slate-50/80 border border-blue-200/90 space-y-2">
              {/* Header de Vía 2 */}
              <div className="shrink-0 flex flex-col gap-0.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-xs shrink-0">
                      <FileUp className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-bold text-slate-900 leading-tight">
                      Vía 2: Archivos o Capturas del Día
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleLoadSampleFile}
                    className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold hover:underline cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Cargar ejemplo
                  </button>
                </div>

                <p className="pl-9 text-[11px] text-slate-500 leading-snug">
                  Canal principal · Documentos, minutas o capturas
                </p>
              </div>

              <input
                type="file"
                ref={fileInputRef}
                onChange={(e) => {
                  handleFileUpload(e.target.files);
                  e.target.value = '';
                }}
                accept=".docx,.doc,.txt,.pdf,.md,.png,.jpg,.jpeg,.log,.csv"
                multiple
                className="hidden"
              />

              {/* Dropzone con adaptación proporcional según existencia de archivos cargados */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  handleFileUpload(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`group shrink-0 flex flex-col items-center justify-center border-2 border-dashed rounded-xl text-center cursor-pointer transition-all duration-200 select-none ${
                  uploadedFiles.length > 0
                    ? 'min-h-[78px] py-2.5 px-3'
                    : 'min-h-[116px] py-4 px-4'
                } ${
                  isDragging
                    ? 'border-blue-600 bg-blue-100/80 ring-4 ring-blue-500/20 scale-[1.01] shadow-md'
                    : 'border-blue-300/90 hover:border-blue-500 bg-white hover:bg-blue-50/40'
                }`}
              >
                {/* Icono central */}
                <div
                  className={`rounded-xl flex items-center justify-center transition-all duration-200 ${
                    uploadedFiles.length > 0 ? 'w-8 h-8 mb-1' : 'w-11 h-11 mb-2'
                  } ${
                    isDragging
                      ? 'bg-blue-600 text-white scale-110'
                      : 'bg-blue-50 text-blue-600 group-hover:bg-blue-100 group-hover:scale-105'
                  }`}
                >
                  <FileUp
                    className={
                      uploadedFiles.length > 0
                        ? 'w-4 h-4 stroke-[2.2]'
                        : 'w-5 h-5 stroke-[2.2]'
                    }
                  />
                </div>

                {/* Llamado a la acción */}
                <p className="text-xs font-semibold text-slate-800 group-hover:text-blue-700 transition-colors">
                  {isDragging ? (
                    <span className="text-blue-700 font-bold">Suelta los archivos aquí para cargarlos</span>
                  ) : (
                    <span>
                      Arrastra y suelta tus archivos aquí{' '}
                      <span className="text-blue-600 underline font-normal">o haz clic para examinar</span>
                    </span>
                  )}
                </p>

                {/* Formatos admitidos como metadata limpia */}
                <p
                  className={`text-[11px] text-slate-500 ${
                    uploadedFiles.length > 0 ? 'mt-0.5' : 'mt-1'
                  }`}
                >
                  Word (.docx) · PDF · Imágenes (.png, .jpg) · Texto (.txt, .md)
                </p>
              </div>

              {/* Lista de archivos subidos */}
              {uploadedFiles.length > 0 && (
                <div className="shrink-0 space-y-1 max-h-32 overflow-y-auto pr-0.5">
                  <div className="text-[11px] font-semibold text-slate-700 px-0.5">
                    Archivos listos ({uploadedFiles.length}):
                  </div>
                  {uploadedFiles.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-2 p-1.5 bg-white rounded-lg border border-slate-200 text-xs hover:border-slate-300 transition-colors"
                    >
                      <div className="flex items-center gap-1.5 truncate">
                        {f.type === 'pdf' ? (
                          <FileCode className="w-3.5 h-3.5 text-red-500 shrink-0" />
                        ) : f.type === 'image' ? (
                          <ImageIcon className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        ) : f.type === 'document' ? (
                          <FileText className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                        )}
                        <span className="font-medium text-slate-800 text-[11px] truncate" title={f.name}>
                          {f.name}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                          ({formatFileSize(f.size)})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveFile(f.id)}
                        className="text-slate-400 hover:text-red-600 p-1 rounded hover:bg-slate-100 transition-colors cursor-pointer"
                        title="Quitar archivo"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* BOTÓN DEDICADO DE ACCIÓN VÍA 2 */}
              <div className="shrink-0">
                <button
                  type="button"
                  onClick={() => processAndAppendActivities('files', 'archivos adjuntos')}
                  disabled={uploadedFiles.length === 0 || analyzingSource !== null}
                  className="w-full py-2 px-3 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 active:bg-blue-200/80 text-blue-800 text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {analyzingSource === 'files' ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-700 shrink-0" />
                      <span>{activeProgressMessage}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5 text-blue-700" />
                      <span>Analizar archivos adjuntos ({uploadedFiles.length})</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* VÍA 3: Pegado rápido / notas de bloc (Altura intrínseca sin encogimiento; colapsable) */}
            <div className="shrink-0 border border-slate-200/90 rounded-xl overflow-hidden bg-slate-50/60 flex flex-col">
              <div className="w-full px-3 py-2 flex flex-col gap-0.5 shrink-0 hover:bg-slate-100/70 transition-colors">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowQuickNotes(!showQuickNotes)}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="w-7 h-7 rounded-md bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-xs shrink-0">
                      <FileText className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-xs font-semibold text-slate-900 leading-tight">
                      Vía 3: Notas rápidas / Texto libre
                    </span>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleLoadSampleNotes}
                      className="text-[11px] text-indigo-600 hover:text-indigo-800 font-semibold hover:underline cursor-pointer whitespace-nowrap"
                    >
                      Cargar ejemplo
                    </button>
                    <span className="text-slate-300 text-[11px] select-none">|</span>
                    <button
                      type="button"
                      onClick={() => setShowQuickNotes(!showQuickNotes)}
                      className="flex items-center gap-0.5 text-[11px] text-slate-500 hover:text-slate-700 font-medium cursor-pointer whitespace-nowrap"
                    >
                      <span>{showQuickNotes ? 'Ocultar' : 'Ver editor'}</span>
                      {showQuickNotes ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <p
                  onClick={() => setShowQuickNotes(!showQuickNotes)}
                  className="pl-9 text-[11px] text-slate-500 leading-snug cursor-pointer"
                >
                  Pega o escribe apuntes del bloc, horas o tareas
                </p>
              </div>

              {showQuickNotes && (
                <div className="shrink-0 flex flex-col gap-2 p-3 pt-2 bg-white border-t border-slate-200">
                  <textarea
                    value={quickNotesText}
                    onChange={(e) => setQuickNotesText(e.target.value)}
                    placeholder={QUICK_NOTES_PLACEHOLDER}
                    rows={5}
                    className="min-h-[132px] w-full p-2.5 text-[11.5px] bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400/95 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 resize-y leading-relaxed"
                  />

                  {/* BOTÓN DEDICADO DE ACCIÓN VÍA 3 */}
                  <button
                    type="button"
                    onClick={() => processAndAppendActivities('text', 'notas de texto')}
                    disabled={!quickNotesText.trim() || analyzingSource !== null}
                    className="shrink-0 w-full py-2 px-3 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 active:bg-indigo-200/80 text-indigo-800 text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {analyzingSource === 'text' ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-700 shrink-0" />
                        <span>{activeProgressMessage}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5 text-indigo-700" />
                        <span>Analizar notas de texto</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* BOTÓN GLOBAL INFERIOR ANCLADO: Analizar todos los insumos */}
          <div className="pt-2.5 border-t border-slate-100 space-y-2 shrink-0">
            <button
              type="button"
              onClick={() => processAndAppendActivities('all', 'todos los insumos')}
              disabled={analyzingSource !== null || (!quickNotesText.trim() && uploadedFiles.length === 0 && !cliqSynced)}
              className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-sm ${
                analyzingSource === 'all'
                  ? 'bg-blue-500 text-white cursor-wait'
                  : 'bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white shadow-blue-500/20 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'
              }`}
            >
              {analyzingSource === 'all' ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                  <span>{activeProgressMessage}</span>
                </>
              ) : (
                <>
                  <Layers className="w-4 h-4 text-blue-200" />
                  <span>Analizar todos los insumos (Modo Combinado)</span>
                </>
              )}
            </button>

            {analysisSuccessNotice && (
              <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-1.5 animate-in fade-in duration-200">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="truncate">{analysisSuccessNotice}</span>
              </div>
            )}

            <p className="text-[10px] text-center text-slate-400">
              Modo incremental: cada análisis agrega actividades al final sin borrar las anteriores.
            </p>
          </div>
        </div>

        {/* TARJETA DERECHA: Actividades del Día */}
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200/90 shadow-2xs p-3.5 sm:p-4 flex flex-col justify-between h-full min-h-0 lg:overflow-hidden">
          {/* Header de Actividades (Anclado en la parte superior) */}
          <div className="space-y-2 pb-2.5 border-b border-slate-100 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Actividades del Día ({activities.length})
                </h2>
                {isTargetMet ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                    Jornada Completa (08:00:00)
                  </span>
                ) : isTargetExceeded ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                    <AlertTriangle className="w-3 h-3 text-amber-600" />
                    Excede meta ({totalFormatted})
                  </span>
                ) : (
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                    Faltan {missingFormatted} para 08:00:00
                  </span>
                )}
              </div>

              <div className="text-xs text-slate-500">
                Total acumulado:{' '}
                <strong className="text-slate-900 font-mono font-bold tabular-nums text-sm">
                  {totalFormatted}
                </strong>
              </div>
            </div>

            {/* Barra de Progreso Visual de Jornada (8 horas) */}
            <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 rounded-full ${
                  isTargetMet
                    ? 'bg-emerald-500'
                    : isTargetExceeded
                    ? 'bg-amber-500'
                    : 'bg-blue-600'
                }`}
                style={{
                  width: `${Math.min(100, Math.round((totalSeconds / targetSeconds) * 100))}%`,
                }}
              />
            </div>
          </div>

          {/* Listado de Actividades Generadas - ÚNICO COMPONENTE CON SCROLL VERTICAL */}
          <div className="flex-1 min-h-0 overflow-y-auto py-2 pr-1 space-y-2">
            {analyzingSource !== null && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-start gap-2.5 px-3 py-2.5 rounded-lg bg-blue-50/90 border border-blue-200/90 text-blue-900 animate-in fade-in duration-200"
              >
                <RefreshCw className="w-4 h-4 animate-spin text-blue-600 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-blue-900 leading-snug">
                      {activeProgressMessage}
                    </span>
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse shrink-0" />
                  </div>
                  <p className="text-[11px] text-blue-700/85 mt-0.5 leading-snug">
                    La lectura de múltiples archivos o imágenes puede tomar unos segundos.
                  </p>
                </div>
              </div>
            )}
            {activities.length === 0 ? (
              <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center text-slate-500 space-y-2.5 py-6">
                <div className="w-12 h-12 mx-auto rounded-full bg-blue-50 flex items-center justify-center text-blue-600 shadow-2xs">
                  <Sparkles className="w-6 h-6" />
                </div>
                <div className="max-w-md mx-auto">
                  <p className="text-xs font-semibold text-slate-800">
                    Aún no hay actividades en la bitácora
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                    Usa los botones dedicados en el panel izquierdo (<strong className="text-blue-700">"Analizar archivos adjuntos"</strong> o <strong className="text-indigo-700">"Analizar notas de texto"</strong>) para procesar tu contenido real.
                  </p>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 w-full space-y-1.5">
                {activities.map((item, index) => (
                  <div
                    key={item.id}
                    className="py-2.5 px-3 rounded-lg hover:bg-slate-50 transition-all border border-transparent hover:border-slate-200/70 group"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 flex-1 min-w-0">
                        {/* Title & Sheet label */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200">
                            actividad{index + 1}
                          </span>
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {item.project}
                          </span>
                        </div>

                        {/* Descripción técnica */}
                        <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                          {item.description}
                        </p>

                        {/* Metadata row: Cliente/Proyecto, Tipo, Ticket, Evidencia */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs text-slate-600">
                          {/* Cliente Asignado */}
                          <div className="flex items-center gap-1 font-semibold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded text-[11px]">
                            <Building2 className="w-3 h-3 text-slate-500 shrink-0" />
                            <span className="truncate max-w-[130px]">{item.client || 'SIN CLIENTE'}</span>
                          </div>

                          {/* Tipo de Tarea */}
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200/70">
                            {item.category || 'SELECCIONAR'}
                          </span>

                          {/* Ticket / Referencia */}
                          {item.ticketReference && item.ticketReference !== '0' && (
                            <span className="font-mono text-[10px] text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200/60 font-semibold">
                              {item.ticketReference}
                            </span>
                          )}

                          {/* Fuente / Evidencia */}
                          {item.sourceEvidence && (
                            <span className="text-[9px] text-slate-400 bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
                              Fuente: {item.sourceEvidence}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Duración y acción */}
                      <div className="flex items-center gap-2 shrink-0 pt-0.5">
                        <div className="text-right">
                          <span className="text-xs font-extrabold font-mono text-slate-900 tabular-nums">
                            {getActivityTimeHHMMSS(item)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveActivity(item.id)}
                          className="p-1 text-slate-300 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                          title="Eliminar actividad"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Bottom Bar: Status + Manual add + Continue to Review (ANCLADO PERMANENTEMENTE AL FONDO) */}
          <div className="pt-2.5 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2.5 shrink-0 mt-auto">
            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <HelpCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-[11px] leading-tight">
                {isTargetMet
                  ? '08:00:00 exactas cuadradas según SACE.'
                  : `Meta: 08:00:00 (actual: ${totalFormatted}).`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={handleAddManualActivity}
                className="px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1 shadow-2xs"
                title="Agregar una actividad manual a la jornada"
              >
                <Plus className="w-3.5 h-3.5 text-slate-500" />
                <span>+ Actividad manual</span>
              </button>

              {!isTargetMet && missingSeconds > 0 && (
                <button
                  type="button"
                  onClick={handleAddClosingSync}
                  className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1 shadow-2xs"
                  title="Ajuste automático de cierre"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>+ Completar faltante ({missingFormatted})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onNavigate('revisar')}
                disabled={activities.length === 0}
                className={`w-full sm:w-auto px-4 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-2xs ${
                  activities.length > 0
                    ? isTargetMet
                      ? 'bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white shadow-blue-500/20 cursor-pointer'
                      : 'bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white shadow-indigo-500/20 cursor-pointer'
                    : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                }`}
              >
                <span>Continuar a Revisión</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
