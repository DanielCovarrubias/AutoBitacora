import React, { useState, useMemo, useEffect } from 'react';
import { AppSettings, DailyActivity, TabType } from '../types';
import {
  injectTemplateAndExport,
  formatSecondsToHHMMSS,
  parseTimeToSeconds,
  normalizeTimeToHHMMSS,
  getActivityTimeHHMMSS,
  extractCatalogsFromWorkbook,
} from '../utils/excelInjection';
import { TimeSegmentedInput } from './TimeSegmentedInput';
import {
  Download,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  Clock,
  ShieldCheck,
  Check,
  FileText,
  Trash2,
  Lock,
  Unlock,
  Sparkles,
  Cpu,
  Layers,
  Edit3,
  X,
} from 'lucide-react';

interface RevisarDescargarViewProps {
  settings: AppSettings;
  activities: DailyActivity[];
  onSetActivities: (activities: DailyActivity[]) => void;
  onNavigate: (tab: TabType) => void;
  selectedDate?: string;
  onSelectDate?: (date: string) => void;
}

export const RevisarDescargarView: React.FC<RevisarDescargarViewProps> = ({
  settings,
  activities,
  onSetActivities,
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

  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [mappedCount, setMappedCount] = useState<number | null>(null);
  const [csvSuccess, setCsvSuccess] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  // Modal de edición espaciosa de descripción
  const [editingDescriptionActivity, setEditingDescriptionActivity] = useState<{
    id: string;
    project: string;
    sheetLabel: string;
    description: string;
  } | null>(null);
  const [tempDescription, setTempDescription] = useState<string>('');

  const handleOpenDescriptionModal = (act: DailyActivity, sheetLabel: string) => {
    setEditingDescriptionActivity({
      id: act.id,
      project: act.project,
      sheetLabel,
      description: act.description,
    });
    setTempDescription(act.description);
  };

  const handleCloseDescriptionModal = () => {
    setEditingDescriptionActivity(null);
    setTempDescription('');
  };

  const handleSaveDescriptionModal = () => {
    if (editingDescriptionActivity) {
      handleUpdateActivity(editingDescriptionActivity.id, 'description', tempDescription);
    }
    handleCloseDescriptionModal();
  };

  // Atajos de teclado para el modal: Escape cierra, Ctrl+Enter guarda
  useEffect(() => {
    if (!editingDescriptionActivity) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleCloseDescriptionModal();
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        handleSaveDescriptionModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editingDescriptionActivity, tempDescription]);

  // Modal de confirmación de eliminación de fila
  const [activityToDelete, setActivityToDelete] = useState<{
    id: string;
    project: string;
    sheetLabel: string;
    timeFormatted: string;
  } | null>(null);

  const handleConfirmDelete = () => {
    if (activityToDelete) {
      handleRemoveActivity(activityToDelete.id);
      setActivityToDelete(null);
    }
  };

  useEffect(() => {
    if (!activityToDelete) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActivityToDelete(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activityToDelete]);

  // Extract dynamic catalogs from active Config.xlsx template
  const catalogs = useMemo(() => {
    return extractCatalogsFromWorkbook(settings);
  }, [settings]);

  // Compute total time in seconds across all activities using their HH:MM:SS format
  const totalSeconds = useMemo(() => {
    return activities.reduce((acc, curr) => {
      const timeStr = getActivityTimeHHMMSS(curr);
      return acc + parseTimeToSeconds(timeStr);
    }, 0);
  }, [activities]);

  const targetSeconds = 8 * 3600; // 28800 segundos = 08:00:00 exactas
  const isTargetMet = totalSeconds === targetSeconds;
  const missingSeconds = targetSeconds - totalSeconds;

  const totalFormatted = formatSecondsToHHMMSS(totalSeconds);
  const targetFormatted = '08:00:00';
  const missingFormatted = formatSecondsToHHMMSS(Math.max(0, missingSeconds));
  const excessFormatted = formatSecondsToHHMMSS(Math.max(0, totalSeconds - targetSeconds));

  // Edit single field of an activity
  const handleUpdateActivity = (
    id: string,
    field: keyof DailyActivity,
    val: string | number
  ) => {
    const updated = activities.map((item) => {
      if (item.id === id) {
        return {
          ...item,
          [field]: val,
        };
      }
      return item;
    });
    onSetActivities(updated);
  };

  // Update time for a single activity in HH:MM:SS format
  const handleUpdateTime = (id: string, newTimeFormatted: string) => {
    const normalized = normalizeTimeToHHMMSS(newTimeFormatted);
    const sec = parseTimeToSeconds(normalized);
    const decimalHours = Number((sec / 3600).toFixed(4));

    const updated = activities.map((item) => {
      if (item.id === id) {
        return {
          ...item,
          timeFormatted: normalized,
          hours: decimalHours,
        };
      }
      return item;
    });
    onSetActivities(updated);
  };

  // Remove an activity
  const handleRemoveActivity = (id: string) => {
    const updated = activities.filter((a) => a.id !== id);
    onSetActivities(updated);
  };

  // Quick button: "+ Asignar tiempo faltante (HH:MM:SS)..."
  const handleCoverRemainingTime = () => {
    if (missingSeconds <= 0) return;

    const diffFormatted = formatSecondsToHHMMSS(missingSeconds);
    const diffHours = Number((missingSeconds / 3600).toFixed(4));

    // Buscar si existe una actividad de cierre o documentación para expandirla
    const existingClosingIndex = activities.findIndex(
      (a) =>
        a.category === 'FAB-SINCRONIZACION Y CIERRE' ||
        a.category === 'Documentación' ||
        a.description.toLowerCase().includes('cierre') ||
        a.project.toLowerCase().includes('cierre')
    );

    if (existingClosingIndex !== -1) {
      const currentSec = parseTimeToSeconds(
        getActivityTimeHHMMSS(activities[existingClosingIndex])
      );
      const newSec = currentSec + missingSeconds;
      const newFormatted = formatSecondsToHHMMSS(newSec);
      const updated = [...activities];
      updated[existingClosingIndex] = {
        ...updated[existingClosingIndex],
        timeFormatted: newFormatted,
        hours: Number((newSec / 3600).toFixed(4)),
      };
      onSetActivities(updated);
    } else {
      const newActivity: DailyActivity = {
        id: `act-${Date.now()}-cierre`,
        project: 'Cierre de Jornada y Sincronización',
        client: 'SIN CLIENTE',
        description:
          'Cierre de jornada, conciliación de bitácora y sincronización de entregables',
        category: 'SELECCIONAR',
        timeFormatted: diffFormatted,
        hours: diffHours,
        sourceEvidence: 'Cierre de Jornada (Reglamentario)',
      };
      onSetActivities([...activities, newActivity]);
    }
  };

  // Primary Action: Descargar Config.xlsx (Para Script SACE) with Agnostic Template Injection
  const handleDownloadConfigXlsx = () => {
    if (!isTargetMet) return;

    setIsExporting(true);
    setTimeout(() => {
      try {
        const result = injectTemplateAndExport(settings, activities, selectedDate);
        setMappedCount(result.mappedVariablesCount);
        setDownloadSuccess(true);
        setTimeout(() => setDownloadSuccess(false), 5000);
      } catch (err) {
        console.error('Error in template injection:', err);
      } finally {
        setIsExporting(false);
      }
    }, 400);
  };

  // Secondary Action: Exportar Resumen (.csv) con BOM UTF-8 para visualización perfecta en Excel
  const handleExportCsv = () => {
    // BOM UTF-8 (\uFEFF) para que Microsoft Excel en Windows/Mac reconozca tildes, acentos y la ñ
    const UTF8_BOM = '\uFEFF';
    const headers = 'Hoja,Actividad,Cliente,Tipo de Tarea,Tiempo (HH:MM:SS),Descripción\n';
    const rows = activities
      .map(
        (a, i) =>
          `"actividad${i + 1}","${(a.project || '').replace(/"/g, '""')}","${(
            a.client || 'SIN CLIENTE'
          ).replace(/"/g, '""')}","${(
            a.category || 'SELECCIONAR'
          ).replace(/"/g, '""')}","${getActivityTimeHHMMSS(a)}","${(
            a.description || ''
          ).replace(/"/g, '""')}"`
      )
      .join('\n');
    const content = UTF8_BOM + headers + rows;
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute(
      'download',
      `Resumen_Bitacora_${selectedDate}_${settings.username || 'SACE'}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setCsvSuccess(true);
    setTimeout(() => setCsvSuccess(false), 3000);
  };

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 mb-1">
              <span>Supervisión Human-in-the-Loop (HITL)</span>
              <span className="text-slate-300">·</span>
              <span className="text-slate-500">
                Inyección en plantilla original: {settings.templateFileName || 'Config.xlsx'}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Revisar y Descargar Bitácora
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Edita cualquier celda con un clic antes de generar el archivo binario para el script local de SACE.
            </p>
          </div>

          <div className="flex items-center gap-2.5 self-start sm:self-auto">
            {/* Componente de Fecha / Calendario para CP001_FECHA_INICIO_ACTIVIDAD_INPUT */}
            <div className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100/80 rounded-lg border border-slate-200 text-xs transition-colors">
              <span className="font-semibold text-slate-600">Fecha SACE:</span>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent font-bold text-slate-900 focus:outline-none cursor-pointer"
                title="Fecha que se inyectará en CP001_FECHA_INICIO_ACTIVIDAD_INPUT (formato YYYY-MM-DD)"
              />
            </div>

            <button
              onClick={() => onNavigate('preparar')}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Volver a Ingesta</span>
            </button>
          </div>
        </div>

        {/* Status Indicators & Candado Summary */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-5">
          {/* Card 1: Candado de Horas en Formato HH:MM:SS */}
          <div
            className={`p-4 rounded-xl border transition-colors ${
              isTargetMet
                ? 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
                : 'bg-amber-50/80 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="font-semibold flex items-center gap-1">
                {isTargetMet ? (
                  <Unlock className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                )}
                <span>Candado Reglamentario</span>
              </span>
              <Clock className="w-3.5 h-3.5 opacity-60" />
            </div>

            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-black font-mono tracking-wider tabular-nums">
                {totalFormatted}
              </span>
              <span className="text-xs font-mono font-medium opacity-80">
                / {targetFormatted}
              </span>
            </div>

            <div className="mt-2 text-xs font-semibold">
              {isTargetMet ? (
                <span className="text-emerald-700 flex items-center gap-1 font-mono">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                  Jornada Completa: {targetFormatted} / {targetFormatted}
                </span>
              ) : (
                <span className="text-amber-800 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                  {missingSeconds > 0
                    ? `Faltan ${missingFormatted} para completar la jornada`
                    : `Exceso de ${excessFormatted} sobre la meta`}
                </span>
              )}
            </div>
          </div>

          {/* Card 2: Plantilla Base & Motor Dinámico Agnóstico */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
              <span className="font-semibold">Motor de Inyección</span>
              <Cpu className="w-3.5 h-3.5 text-blue-600" />
            </div>
            <div className="text-sm font-bold text-slate-900 truncate flex items-center gap-1.5">
              <span>Motor Dinámico Agnóstico</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-blue-100 text-blue-800">
                SheetJS
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-600">
              Inyecta directamente el texto <strong>HH:MM:SS</strong> en <strong>CP001_NUMERO_HORAS_TRABAJADAS_INPUT</strong> sin redondeos.
            </p>
          </div>

          {/* Card 3: Datos de SACE */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
              <span className="font-semibold">Parámetros SACEREGISTRO</span>
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
            </div>
            <div className="text-sm font-bold text-slate-900">
              Usuario: <span className="font-mono">{settings.username || 'dcovarrubias'}</span>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Modo segundo plano: <strong>{settings.headlessBrowser ? 'SÍ' : 'NO'}</strong> · URL SAFI configurada.
            </p>
          </div>
        </div>

        {/* ALERTA ÁMBAR + BOTÓN RÁPIDO SI FALTAN HORAS */}
        {!isTargetMet && missingSeconds > 0 && (
          <div className="mt-4 p-4 rounded-xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 animate-in fade-in duration-200">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-amber-900">
                  Candado de 8 horas activo: Faltan <span className="font-mono">{missingFormatted}</span> para completar la jornada
                </p>
                <p className="text-[11px] text-amber-700 mt-0.5">
                  El Sistema Administrativo de Costos Empresariales (SACE) exige que el archivo sume exactamente 08:00:00 para evitar observaciones laborales.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCoverRemainingTime}
              className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 active:bg-amber-800 text-white text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>+ Asignar tiempo faltante ({missingFormatted})</span>
            </button>
          </div>
        )}
      </div>

      {/* TABLA DE REVISIÓN INTERACTIVA */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <span>Tabla de Revisión Interactiva</span>
              <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                {activities.length} hojas a inyectar
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Entrada segmentada con separadores fijos [ HH ] : [ MM ] : [ SS ]. Haz clic en cualquier casilla para sobrescribir directamente.
            </p>
            <div className="flex items-center gap-2 mt-1.5 text-[11px] text-slate-500">
              <Layers className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>Catálogos dinámicos:</span>
              <span className="font-semibold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded">
                {catalogs.clients.length} clientes en 'Listas de Nombres'
              </span>
              <span>·</span>
              <span className="font-semibold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded">
                {catalogs.tasks.length} tareas en 'LISTA TAREAS'
              </span>
            </div>
          </div>

          <div className="text-xs text-slate-500">
            Total registrado:{' '}
            <strong
              className={`text-sm tabular-nums font-mono font-bold tracking-wider ${
                isTargetMet ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {totalFormatted} / {targetFormatted}
            </strong>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200/80">
              <tr>
                <th className="w-[85px] px-2.5 py-2.5 whitespace-nowrap">Hoja Excel</th>
                <th className="w-[14%] min-w-[110px] px-2.5 py-2.5">Actividad</th>
                <th className="w-[16%] min-w-[130px] px-2.5 py-2.5">Cliente</th>
                <th className="w-[18%] min-w-[140px] px-2.5 py-2.5">Tipo de Tarea</th>
                <th className="w-[115px] px-2 py-2.5 whitespace-nowrap text-center">Tiempo (HH:MM:SS)</th>
                <th className="px-2.5 py-2.5">Descripción de la Actividad</th>
                <th className="w-[45px] px-1.5 py-2.5 text-center whitespace-nowrap">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {activities.map((act, index) => {
                const sheetLabel = `actividad${index + 1}`;
                const currentTimeVal = getActivityTimeHHMMSS(act);

                return (
                  <tr
                    key={act.id}
                    className="hover:bg-slate-50/80 transition-colors group"
                  >
                    {/* 1. Hoja Excel (Ancho mínimo indispensable) */}
                    <td className="w-[85px] px-2.5 py-2 whitespace-nowrap">
                      <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 block text-center truncate">
                        {sheetLabel}
                      </span>
                    </td>

                    {/* 2. Actividad (Ancho flexible y compacto) */}
                    <td className="w-[14%] min-w-[110px] px-2.5 py-2">
                      <input
                        type="text"
                        value={act.project}
                        onChange={(e) =>
                          handleUpdateActivity(act.id, 'project', e.target.value)
                        }
                        className="w-full px-2 py-1 bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-slate-300 focus:border-blue-500 rounded text-xs font-semibold text-slate-900 transition-colors truncate"
                        title="Clic para editar nombre de actividad"
                      />
                    </td>

                    {/* 3. Cliente (<select> dinámico compacto) */}
                    <td className="w-[16%] min-w-[130px] px-2.5 py-2">
                      <select
                        value={act.client && act.client.trim() !== '' ? act.client : 'SIN CLIENTE'}
                        onChange={(e) =>
                          handleUpdateActivity(act.id, 'client', e.target.value)
                        }
                        className={`w-full px-2 py-1 text-xs font-semibold rounded-lg border transition-all cursor-pointer truncate ${
                          (!act.client || act.client === 'SIN CLIENTE')
                            ? 'bg-amber-50 border-amber-300 text-amber-900 focus:border-amber-500'
                            : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 focus:border-blue-500'
                        }`}
                        title="Cliente corporativo de la hoja 'Listas de Nombres'"
                      >
                        {act.client && !catalogs.clients.includes(act.client) && (
                          <option value={act.client}>{act.client}</option>
                        )}
                        {catalogs.clients.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </td>

                    {/* 4. Tipo de Tarea (<select> dinámico compacto) */}
                    <td className="w-[18%] min-w-[140px] px-2.5 py-2">
                      <select
                        value={act.category && act.category.trim() !== '' ? act.category : 'SELECCIONAR'}
                        onChange={(e) =>
                          handleUpdateActivity(act.id, 'category', e.target.value)
                        }
                        className={`w-full px-2 py-1 text-[11px] font-semibold rounded-lg border transition-all cursor-pointer truncate ${
                          (!act.category || act.category === 'SELECCIONAR')
                            ? 'bg-amber-50 border-amber-300 text-amber-900 focus:border-amber-500'
                            : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 focus:border-blue-500'
                        }`}
                        title="Tipo de tarea del catálogo de la hoja 'LISTA TAREAS'"
                      >
                        {act.category && !catalogs.tasks.includes(act.category) && (
                          <option value={act.category}>{act.category}</option>
                        )}
                        {catalogs.tasks.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </td>

                    {/* 5. Tiempo (Componente segmentado compacto) */}
                    <td className="w-[115px] px-2 py-2 whitespace-nowrap text-center">
                      <div className="inline-flex flex-col items-center">
                        <TimeSegmentedInput
                          value={currentTimeVal}
                          onChange={(newTime) => handleUpdateTime(act.id, newTime)}
                        />
                        <span className="text-[10px] text-slate-400 font-mono mt-0.5 select-none tracking-wider">
                          HH : MM : SS
                        </span>
                      </div>
                    </td>

                    {/* 6. Descripción de la Actividad: Vista previa + Botón para abrir Modal amplio */}
                    <td className="px-2.5 py-2">
                      <div
                        onClick={() => handleOpenDescriptionModal(act, sheetLabel)}
                        className="group/desc flex items-start justify-between gap-2 p-1.5 rounded-lg border border-transparent hover:border-blue-200 hover:bg-blue-50/40 cursor-pointer transition-all"
                        title="Clic para ver y editar la descripción completa en pantalla amplia"
                      >
                        <p className="text-xs text-slate-700 leading-snug line-clamp-2 select-none pr-1">
                          {act.description || (
                            <span className="italic text-slate-400">Sin descripción...</span>
                          )}
                        </p>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenDescriptionModal(act, sheetLabel);
                          }}
                          className="p-1 rounded text-slate-400 group-hover/desc:text-blue-600 group-hover/desc:bg-white border border-transparent group-hover/desc:border-blue-200 shrink-0 transition-colors shadow-2xs"
                          title="Editar descripción completa"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>

                    {/* 7. Acción: Eliminar con confirmación de seguridad (45px) */}
                    <td className="w-[45px] px-1.5 py-2 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          setActivityToDelete({
                            id: act.id,
                            project: act.project,
                            sheetLabel,
                            timeFormatted: currentTimeVal,
                          })
                        }
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center"
                        title={`Eliminar actividad ${act.project}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
              <tr>
                <td colSpan={4} className="px-2.5 py-2.5 text-right font-bold text-xs">
                  Total de Tiempo Computado:
                </td>
                <td className="px-2 py-2.5 text-center">
                  <span
                    className={`text-sm tabular-nums font-mono font-black tracking-wider ${
                      isTargetMet ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {totalFormatted}
                  </span>
                </td>
                <td colSpan={2} className="px-2.5 py-2.5 text-xs font-normal text-slate-500">
                  {isTargetMet
                    ? '✓ Cumple con las 08:00:00 obligatorias de SACE'
                    : '⚠ Debe cuadrar a 08:00:00 para habilitar la descarga'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* BOTTOM ACTION BAR */}
        <div className="p-6 bg-slate-50/70 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-xs text-slate-500 max-w-md">
            Al pulsar en descargar se inyectarán las actividades en la plantilla original{' '}
            <strong className="text-slate-700">{settings.templateFileName || 'Config.xlsx'}</strong>{' '}
            escribiendo los valores exactos en <strong>HH:MM:SS</strong> en la celda de horas.
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto">
            {/* Botón Secundario Discreto: Exportar Resumen (.csv) */}
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors flex items-center justify-center gap-2 shadow-2xs cursor-pointer"
              title="Exportar archivo CSV ligero con el desglose"
            >
              {csvSuccess ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600" />
                  <span className="text-emerald-700">¡CSV Exportado!</span>
                </>
              ) : (
                <>
                  <FileText className="w-4 h-4 text-slate-500" />
                  <span>Exportar Resumen (.csv)</span>
                </>
              )}
            </button>

            {/* Botón Principal: Descargar Config.xlsx (Para Script SACE) */}
            <button
              type="button"
              onClick={handleDownloadConfigXlsx}
              disabled={!isTargetMet || isExporting}
              className={`px-6 py-2.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-sm ${
                isTargetMet
                  ? 'bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white shadow-blue-500/20 cursor-pointer'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed border border-slate-300/80'
              }`}
            >
              {isExporting ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                  <span>Inyectando en plantilla Config.xlsx...</span>
                </>
              ) : downloadSuccess ? (
                <>
                  <Check className="w-4 h-4 text-white" />
                  <span>¡Config.xlsx Descargado ({mappedCount || 12} vars mapeadas)!</span>
                </>
              ) : !isTargetMet ? (
                <>
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Completa 08:00:00 para habilitar descarga</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Descargar Config.xlsx (Para Script SACE)</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* MODAL DE EDICIÓN AMPLIA DE DESCRIPCIÓN */}
      {editingDescriptionActivity && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={handleCloseDescriptionModal}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full flex flex-col overflow-hidden animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Encabezado del Modal */}
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200/80 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900 truncate max-w-md">
                      Editar Descripción — {editingDescriptionActivity.project}
                    </h3>
                    <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-100/70 text-blue-800 border border-blue-200">
                      {editingDescriptionActivity.sheetLabel}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Modifica el detalle técnico completo sin restricciones de espacio.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCloseDescriptionModal}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition-colors cursor-pointer"
                title="Cerrar (Escape)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Cuerpo del Modal con Textarea Amplio */}
            <div className="p-6 space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <label htmlFor="modal-description-textarea" className="font-semibold text-slate-700">
                  Texto descriptivo de la actividad:
                </label>
                <span className="tabular-nums font-mono text-[11px] text-slate-400">
                  {tempDescription.length} caracteres
                </span>
              </div>

              <textarea
                id="modal-description-textarea"
                rows={8}
                value={tempDescription}
                onChange={(e) => setTempDescription(e.target.value)}
                autoFocus
                placeholder="Escribe la redacción técnica detallada de las tareas ejecutadas, tickets atendidos, despliegues o validaciones..."
                className="w-full p-3.5 text-sm text-slate-800 bg-slate-50/70 hover:bg-white focus:bg-white border border-slate-200 focus:border-blue-500 focus:ring-3 focus:ring-blue-100 rounded-xl leading-relaxed resize-y font-normal transition-all"
              />

              <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                <span>
                  Se inyectará directamente en la celda <strong>CP001_DESCRIPCION_ACTIVIDAD_INPUT</strong> (Fila 14) de Config.xlsx.
                </span>
                <span className="hidden sm:inline font-mono text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded border border-slate-200">
                  Ctrl + Enter para guardar
                </span>
              </div>
            </div>

            {/* Pie del Modal con Botones */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200/80 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={handleCloseDescriptionModal}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveDescriptionModal}
                className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Guardar Cambios</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE CONFIRMACIÓN DE ELIMINACIÓN */}
      {activityToDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setActivityToDelete(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header del Diálogo */}
            <div className="p-6 pb-3 flex items-start gap-4">
              <div className="w-11 h-11 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="flex-1">
                <h3 className="text-base font-bold text-slate-900">
                  Confirmar eliminación
                </h3>
                <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                  ¿Estás seguro de que deseas eliminar la actividad{' '}
                  <strong className="text-slate-900 font-bold">
                    "{activityToDelete.project}"
                  </strong>
                  ?
                </p>
              </div>
            </div>

            {/* Resumen de impacto de tiempo */}
            <div className="mx-6 p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-200 text-slate-700">
                  {activityToDelete.sheetLabel}
                </span>
                <span className="text-slate-500">Tiempo de la tarea:</span>
              </div>
              <span className="font-mono font-bold text-amber-700 tabular-nums">
                {activityToDelete.timeFormatted}
              </span>
            </div>

            {/* Advertencia reglamentaria */}
            <div className="px-6 py-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-800 bg-amber-50 p-3 rounded-xl border border-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="text-[11px] leading-relaxed">
                  Esta acción descontará el tiempo registrado del total de la jornada acumulada y reordenará las hojas del archivo Excel consecutivamente.
                </p>
              </div>
            </div>

            {/* Acciones */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200/80 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setActivityToDelete(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-5 py-2 rounded-lg bg-red-600 hover:bg-red-700 active:bg-red-800 text-white text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Eliminar actividad</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
