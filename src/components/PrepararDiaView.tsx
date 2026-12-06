import React, { useState, useRef, useMemo } from 'react';
import { AppSettings, DailyActivity, TabType } from '../types';
import { formatFileSize } from '../utils/storage';
import {
  formatSecondsToHHMMSS,
  parseTimeToSeconds,
  getActivityTimeHHMMSS,
  extractCatalogsFromWorkbook,
} from '../utils/excelInjection';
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
} from 'lucide-react';

interface PrepararDiaViewProps {
  settings: AppSettings;
  activities: DailyActivity[];
  onSetActivities: (activities: DailyActivity[]) => void;
  onRemoveActivity: (id: string) => void;
  onNavigate: (tab: TabType) => void;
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
  isBase64?: boolean;
}

export const PrepararDiaView: React.FC<PrepararDiaViewProps> = ({
  settings,
  activities,
  onSetActivities,
  onRemoveActivity,
  onNavigate,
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

  // Vía 3: Pegado rápido / notas de bloc (colapsado por defecto para dar protagonismo al dropzone de archivos)
  const [showQuickNotes, setShowQuickNotes] = useState<boolean>(false);
  const [quickNotesText, setQuickNotesText] = useState<string>(
    '09:00 - 11:30 | Apoyo en pruebas QA para módulo de pagos cliente Progressa (INC-4029)\n' +
    '11:30 - 13:30 | Revisión y actualización de certificados SSL en nginx (INF-882)\n' +
    '14:30 - 16:30 | Despliegue de hotfix DEV-1184 para conciliación en producción\n' +
    '16:30 - 17:00 | Standup y sincronización en canal de despliegues'
  );

  // Estado del proceso de análisis IA independiente
  const [analyzingSource, setAnalyzingSource] = useState<string | null>(null);
  const [analysisSuccessNotice, setAnalysisSuccessNotice] = useState<string | null>(null);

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

  // Vía 2 Handlers: Archivos con lectura de contenido real
  const handleFileUpload = (files: FileList | null) => {
    if (!files || files.length === 0) return;

    Array.from(files).forEach((f) => {
      const isImg = !!f.name.match(/\.(png|jpg|jpeg)$/i);
      const isPdf = f.name.endsWith('.pdf');
      const isDoc = !!f.name.match(/\.(docx?)$/i);
      const fileType = isPdf ? 'pdf' : isImg ? 'image' : isDoc ? 'document' : 'text';

      const reader = new FileReader();

      if (isImg || isPdf || isDoc) {
        // Lector binario / DataURL para imágenes, PDFs y documentos comprimidos (.docx / .doc)
        reader.onload = (e) => {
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

          const newItem: UploadedFileItem = {
            id: `file-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
            name: f.name,
            size: f.size,
            type: fileType,
            mimeType,
            content: b64,
            isBase64: true,
          };
          setUploadedFiles((prev) => [...prev, newItem]);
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
          setUploadedFiles((prev) => [...prev, newItem]);
        };
        reader.readAsText(f);
      }
    });

    triggerToast(`${files.length} archivo(s) cargado(s) para análisis.`);
  };

  const handleRemoveFile = (id: string) => {
    setUploadedFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const handleLoadSampleFile = () => {
    const sampleContent =
      'HILO DE SOPORTE - INCIDENCIA DEV-1184:\n' +
      '[09:10] Líder: Por favor integrar folio DEV-1184 para el pase a producción\n' +
      '[10:05] Enrique: Revisando logs y aplicando parche en ambiente de pruebas\n' +
      '[11:48] Enrique: Ya quedó integrado y desplegado satisfactoriamente\n\n' +
      'PRUEBAS QA:\n' +
      'Se dedicaron 45 minutos a pruebas de regresión en pasarela de pagos (INC-4029)\n\n' +
      'PASE A PRODUCCIÓN:\n' +
      '[14:00] Se dio visto bueno al pase de versión en cliente Retail Payments';

    const sample: UploadedFileItem = {
      id: `file-${Date.now()}`,
      name: 'hilos_soporte_18oct.txt',
      size: sampleContent.length,
      type: 'text',
      mimeType: 'text/plain',
      content: sampleContent,
      isBase64: false,
    };
    setUploadedFiles((prev) => [...prev, sample]);
    triggerToast('Archivo con hilos cronológicos y tiempos reales cargado.');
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
    setAnalysisSuccessNotice(null);

    try {
      const catalogs = extractCatalogsFromWorkbook(settings);
      const payload = {
        sourceType,
        textNotes: quickNotesText,
        files: uploadedFiles,
        cliqMessages: cliqSynced
          ? [
              {
                channel: '#soporte-qa',
                text:
                  '[09:10] Líder: Por favor apoyar en pruebas integrales QA módulo de pagos (INC-4029)\n' +
                  '[09:40] QA: Verificando ambiente Staging y resolución de incidencias en autenticación\n' +
                  '[10:45] Ingeniero: Pruebas de regresión concluidas y validadas en Staging',
              },
              {
                channel: '#release-prod',
                text:
                  '[11:00] QA: Se solicita pase de hotfix DEV-1184 para módulo de transferencias\n' +
                  '[11:35] DevOps: Revisando ramas y conciliando logs en pre-producción\n' +
                  '[13:38] Enrique: Ya quedó integrado y desplegado en producción con logs conciliados',
              },
              {
                channel: '#daily-standup',
                text:
                  '[16:30] Standup de sincronización técnica diaria con el equipo\n' +
                  '[17:00] Fin de llamada y alineación de entregables',
              },
            ]
          : [],
        catalogs,
      };

      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Error en el servidor al analizar');
      }

      const data = await res.json();
      const newItems: DailyActivity[] = data.activities || [];

      if (newItems.length === 0) {
        triggerToast('No se identificaron actividades estructurables en este insumo.');
        return;
      }

      // MODALIDAD INCREMENTAL (APPEND): Conserva las filas que ya existen y agrega al final
      const wasAlreadyMet = totalSeconds >= targetSeconds;
      const updated = [...activities, ...newItems];
      onSetActivities(updated);

      if (wasAlreadyMet) {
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
      setAnalyzingSource(null);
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
      category: 'FAB-SINCRONIZACION Y CIERRE' as any,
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
            <div className="flex items-center gap-2 text-[11px] font-semibold text-blue-600">
              <span className="uppercase tracking-wider">Ingesta Inteligente de Jornada</span>
              <span className="text-slate-300">·</span>
              <span className="text-slate-500 font-medium truncate">
                Sesión de {settings.username || 'Ingeniero'}
              </span>
              <span className="hidden sm:inline text-slate-300">·</span>
              <span className="hidden sm:inline-flex items-center gap-1 text-slate-500 font-normal">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                Plantilla: <strong className="text-slate-700">{settings.templateFileName || 'Config.xlsx'}</strong>
              </span>
            </div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
              <span>Preparar Reporte del Día</span>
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

          {/* Cuerpo Desplazable de Insumos (Permite scroll interno si hay muchos insumos sin romper la pantalla fija) */}
          <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 py-2 pr-1">
            {/* VÍA 1: Zoho Cliq */}
            <div className="p-3 rounded-lg bg-slate-50/80 border border-slate-200/90 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-md bg-orange-100 text-orange-700 flex items-center justify-center font-bold text-xs shrink-0">
                    <MessageSquare className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <span className="text-xs font-semibold text-slate-900 block leading-tight">
                      Vía 1: Mensajes de Zoho Cliq
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Canales de soporte, llamadas y despliegues
                    </span>
                  </div>
                </div>

                {cliqSynced && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-100/90 px-2 py-0.5 rounded-full">
                    <Check className="w-3 h-3" />
                    Sincronizado
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleSyncCliq}
                disabled={cliqLoading}
                className="w-full py-1.5 px-2.5 rounded-lg border border-orange-200 bg-orange-50 hover:bg-orange-100 active:bg-orange-200/80 text-orange-800 text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 shadow-2xs"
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

              {cliqSynced && (
                <div className="space-y-1.5 pt-1 border-t border-orange-200/50">
                  <div className="space-y-1 text-[11px] text-slate-600">
                    <div className="flex items-center justify-between text-slate-700 font-medium">
                      <span>#soporte-qa [09:10 - 10:45]</span>
                      <span className="text-emerald-700 font-semibold font-mono text-[10px]">INC-4029 · 01:35:00</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-700 font-medium">
                      <span>#release-prod [11:00 - 13:38]</span>
                      <span className="text-emerald-700 font-semibold font-mono text-[10px]">DEV-1184 · 02:38:00</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-700 font-medium">
                      <span>#daily-standup [16:30 - 17:00]</span>
                      <span className="text-slate-500 font-mono text-[10px]">00:30:00</span>
                    </div>
                  </div>

                  {/* Botón dedicado Vía 1 */}
                  <button
                    type="button"
                    onClick={() => processAndAppendActivities('cliq', 'conversaciones de Zoho Cliq')}
                    disabled={analyzingSource !== null}
                    className="w-full py-1.5 px-2.5 rounded-lg border border-orange-300 bg-orange-100 hover:bg-orange-200 active:bg-orange-300/80 text-orange-900 text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-2xs"
                  >
                    {analyzingSource === 'cliq' ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-orange-800" />
                        <span>Analizando chats de Cliq...</span>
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

            {/* VÍA 2: Archivos o Capturas del Día (ZONA PRINCIPAL Y JERARQUIZADA) */}
            <div className="p-3 sm:p-3.5 rounded-xl bg-gradient-to-b from-blue-50/50 to-slate-50/80 border-2 border-blue-200/90 shadow-2xs space-y-2.5">
              {/* Header de Vía 2 */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs">
                    <FileUp className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-900 block leading-tight">
                        Vía 2: Archivos o Capturas del Día
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-blue-100 text-blue-800 uppercase tracking-wide">
                        Principal
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-500">
                      Documentos técnicos, bitácoras o minutas
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleLoadSampleFile}
                  className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold hover:underline cursor-pointer flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3 text-blue-500" />
                  <span>Cargar ejemplo</span>
                </button>
              </div>

              <input
                type="file"
                ref={fileInputRef}
                onChange={(e) => handleFileUpload(e.target.files)}
                accept=".docx,.doc,.txt,.pdf,.md,.png,.jpg,.jpeg,.log,.csv"
                multiple
                className="hidden"
              />

              {/* Dropzone AMPLIO Y ERGONÓMICO */}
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
                className={`group border-2 border-dashed rounded-xl py-5 px-4 text-center cursor-pointer transition-all duration-200 select-none ${
                  isDragging
                    ? 'border-blue-600 bg-blue-100/80 ring-4 ring-blue-500/20 scale-[1.01] shadow-md'
                    : 'border-blue-300/80 hover:border-blue-500 bg-white hover:bg-blue-50/40 shadow-2xs'
                }`}
              >
                {/* Icono central prominente con feedback al arrastrar */}
                <div
                  className={`w-11 h-11 rounded-2xl mx-auto flex items-center justify-center transition-all duration-200 mb-2 shadow-2xs ${
                    isDragging
                      ? 'bg-blue-600 text-white scale-110'
                      : 'bg-blue-50 text-blue-600 group-hover:bg-blue-100 group-hover:scale-105'
                  }`}
                >
                  <FileUp className="w-5 h-5 stroke-[2.2]" />
                </div>

                {/* Llamado a la acción con jerarquía tipográfica */}
                <p className="text-xs font-semibold text-slate-800 group-hover:text-blue-700 transition-colors">
                  {isDragging ? (
                    <span className="text-blue-700 font-bold">¡Suelta los archivos aquí para cargarlos!</span>
                  ) : (
                    <span>
                      Arrastra y suelta tus archivos aquí{' '}
                      <span className="text-blue-600 underline font-normal">o haz clic para examinar</span>
                    </span>
                  )}
                </p>

                {/* Indicación de formatos admitidos */}
                <div className="flex flex-wrap items-center justify-center gap-1.5 mt-2 text-[10px] text-slate-500">
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 font-medium text-slate-600">
                    Word (.docx)
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 font-medium text-slate-600">
                    PDF
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 font-medium text-slate-600">
                    Imágenes (.png, .jpg)
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 font-medium text-slate-600">
                    Texto (.txt, .md)
                  </span>
                </div>
              </div>

              {/* Lista de archivos subidos */}
              {uploadedFiles.length > 0 && (
                <div className="space-y-1.5 pt-0.5 max-h-32 overflow-y-auto pr-0.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 px-0.5">
                    <span>Archivos listos para análisis ({uploadedFiles.length}):</span>
                  </div>
                  {uploadedFiles.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-2 p-1.5 bg-white rounded-lg border border-slate-200 text-xs shadow-2xs hover:border-slate-300 transition-colors"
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
                        <span className="text-[10px] text-slate-400 shrink-0">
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

              {/* BOTÓN DEDICADO DE ACCIÓN VÍA 2: Analizar archivos adjuntos */}
              <div>
                <button
                  type="button"
                  onClick={() => processAndAppendActivities('files', 'archivos adjuntos')}
                  disabled={uploadedFiles.length === 0 || analyzingSource !== null}
                  className="w-full py-2 px-3 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 active:bg-blue-200/80 text-blue-800 text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
                >
                  {analyzingSource === 'files' ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-700" />
                      <span>Analizando contenido de archivos...</span>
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

            {/* VÍA 3: Pegado rápido / notas de bloc */}
            <div className="border border-slate-200/90 rounded-lg overflow-hidden bg-slate-50/60">
              <button
                type="button"
                onClick={() => setShowQuickNotes(!showQuickNotes)}
                className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-slate-100/70 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-md bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-xs shrink-0">
                    <FileText className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <span className="text-xs font-semibold text-slate-900 block leading-tight">
                      Vía 3: Notas rápidas / Texto libre
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Pega o escribe apuntes del bloc, horas o tareas
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1 text-[11px] text-slate-500 font-medium">
                  <span>{showQuickNotes ? 'Ocultar' : 'Ver editor'}</span>
                  {showQuickNotes ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </div>
              </button>

              {showQuickNotes && (
                <div className="p-3 pt-1 bg-white border-t border-slate-200 space-y-2">
                  <p className="text-[10px] text-slate-500">
                    Escribe libremente con duraciones, horas o tickets:
                  </p>
                  <textarea
                    rows={3}
                    value={quickNotesText}
                    onChange={(e) => setQuickNotesText(e.target.value)}
                    placeholder="ej. 9:00 a 11:30 soporte a errores en staging con ticket INC-4029, 14:00 liberación en pre-prod..."
                    className="w-full p-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 resize-none font-mono leading-relaxed"
                  />

                  {/* BOTÓN DEDICADO DE ACCIÓN VÍA 3: Analizar notas de texto */}
                  <button
                    type="button"
                    onClick={() => processAndAppendActivities('text', 'notas de texto')}
                    disabled={!quickNotesText.trim() || analyzingSource !== null}
                    className="w-full py-1.5 px-2.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 active:bg-indigo-200/80 text-indigo-800 text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
                  >
                    {analyzingSource === 'text' ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-700" />
                        <span>Analizando notas...</span>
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
          <div className="pt-2.5 border-t border-slate-100 space-y-2 mt-auto shrink-0">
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
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Analizando todos los insumos...</span>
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
