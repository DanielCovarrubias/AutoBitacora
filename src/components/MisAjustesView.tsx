import React, { useState, useRef } from 'react';
import { AppSettings } from '../types';
import { formatFileSize, DEFAULT_PORTAL_URL } from '../utils/storage';
import {
  User,
  KeyRound,
  Eye,
  EyeOff,
  Globe,
  Monitor,
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  Save,
  Check,
  ShieldCheck,
  Sparkles,
  RefreshCw,
  FolderOpen,
} from 'lucide-react';

interface MisAjustesViewProps {
  settings: AppSettings;
  onUpdateSettings: (newSettings: AppSettings) => void;
  onReopenWelcome: () => void;
}

export const MisAjustesView: React.FC<MisAjustesViewProps> = ({
  settings,
  onUpdateSettings,
  onReopenWelcome,
}) => {
  const [username, setUsername] = useState(settings.username);
  const [password, setPassword] = useState(settings.password);
  const [showPassword, setShowPassword] = useState(false);
  const [headlessBrowser, setHeadlessBrowser] = useState(settings.headlessBrowser);
  const [portalUrl, setPortalUrl] = useState(settings.portalUrl || '');

  const [templateFileName, setTemplateFileName] = useState<string | null>(
    settings.templateFileName
  );
  const [templateFileSize, setTemplateFileSize] = useState<number | null>(
    settings.templateFileSize
  );
  const [templateLoadedAt, setTemplateLoadedAt] = useState<string | null>(
    settings.templateLoadedAt
  );
  const [templateBinaryBase64, setTemplateBinaryBase64] = useState<string | null>(
    settings.templateBinaryBase64 || null
  );

  const [isSaved, setIsSaved] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFile = (file: File) => {
    setTemplateFileName(file.name);
    setTemplateFileSize(file.size);
    setTemplateLoadedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

    const reader = new FileReader();
    reader.onload = (e) => {
      const result = e.target?.result;
      if (result && typeof result === 'string') {
        const b64 = result.includes(',') ? result.split(',')[1] : result;
        setTemplateBinaryBase64(b64);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFile(e.target.files[0]);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSettings({
      username: username.trim(),
      password,
      headlessBrowser,
      portalUrl: portalUrl.trim(),
      templateFileName,
      templateFileSize,
      templateLoadedAt: templateLoadedAt || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      templateBinaryBase64,
      isConfigured: true,
    });

    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 3000);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Title Card */}
      <div className="bg-white rounded-xl border border-slate-200/90 shadow-xs p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Mis Ajustes
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Modifica tus credenciales de acceso, la modalidad de navegación o actualiza tu plantilla base de Excel.
            </p>
          </div>

          <button
            type="button"
            onClick={onReopenWelcome}
            className="text-xs text-blue-600 hover:text-blue-800 font-semibold hover:underline flex items-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Ver pantalla de bienvenida</span>
          </button>
        </div>

        {isSaved && (
          <div className="mt-4 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs font-semibold text-emerald-800 animate-in fade-in duration-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Tus ajustes han sido guardados correctamente en este navegador.</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-6">
          {/* Bloque 1: Credenciales */}
          <div className="space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 pb-2 border-b border-slate-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded bg-blue-50 text-blue-700 flex items-center justify-center text-xs font-bold">1</span>
              <span>Datos de Acceso al Portal</span>
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Usuario */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Usuario Corporativo
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    placeholder="ej. dcovarrubias"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors"
                  />
                </div>
              </div>

              {/* Contraseña */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Contraseña
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <KeyRound className="w-4 h-4" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    placeholder="••••••••••••"
                    className="w-full pl-9 pr-10 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Portal URL & Navegador */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Dirección web del portal
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Globe className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    value={portalUrl}
                    onChange={(e) => setPortalUrl(e.target.value)}
                    placeholder={`ej. ${DEFAULT_PORTAL_URL}`}
                    required
                    className="w-full pl-9 pr-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Navegador en Segundo Plano
                </label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setHeadlessBrowser(false)}
                    className={`flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                      !headlessBrowser
                        ? 'bg-white text-slate-900 shadow-xs border border-slate-200/80'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    <span>NO (Recomendado)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setHeadlessBrowser(true)}
                    className={`flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                      headlessBrowser
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>SÍ</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Bloque 2: Plantilla de Excel */}
          <div className="space-y-4 pt-3">
            <h2 className="text-sm font-semibold text-slate-900 pb-2 border-b border-slate-100 flex items-center gap-2">
              <span className="w-5 h-5 rounded bg-emerald-50 text-emerald-700 flex items-center justify-center text-xs font-bold">2</span>
              <span>Plantilla Base de Excel</span>
            </h2>

            <p className="text-xs text-slate-600">
              Sube aquí tu archivo base para que el sistema aprenda tus tareas, proyectos y conserve exactamente el mismo diseño de tus hojas.
            </p>

            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileInputChange}
              accept=".xlsx,.xls"
              className="hidden"
            />

            {templateFileName && (
              <div className="px-4 py-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-emerald-900">
                      Plantilla Activa Enlazada
                    </div>
                    <p className="text-xs font-medium text-emerald-800 mt-0.5 flex flex-wrap items-center gap-1.5">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span className="font-semibold">{templateFileName}</span>
                      {templateFileSize && (
                        <>
                          <span className="text-emerald-500" aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatFileSize(templateFileSize)}</span>
                        </>
                      )}
                      {templateLoadedAt && (
                        <>
                          <span className="text-emerald-500" aria-hidden="true">·</span>
                          <span className="tabular-nums">Actualizada {templateLoadedAt}</span>
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-emerald-700">Activa</span>
              </div>
            )}

            {/* Área Amplia y Prominente para Cargar o Reemplazar Config.xlsx */}
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`group border-2 border-dashed rounded-xl min-h-[195px] px-6 py-8 flex flex-col items-center justify-center text-center cursor-pointer transition-all duration-200 select-none ${
                isDragging
                  ? 'border-emerald-600 bg-emerald-50 ring-4 ring-emerald-500/20 scale-[1.01] shadow-md'
                  : templateFileName
                  ? 'border-emerald-300 hover:border-emerald-500 bg-slate-50/70 hover:bg-emerald-50/40'
                  : 'border-blue-300 hover:border-blue-500 bg-blue-50/30 hover:bg-blue-50/60'
              }`}
            >
              <div
                className={`w-14 h-14 rounded-2xl flex items-center justify-center mb-4 transition-all duration-200 ${
                  isDragging
                    ? 'bg-emerald-600 text-white scale-110 shadow-md'
                    : templateFileName
                    ? 'bg-white border border-emerald-200 text-emerald-600 group-hover:bg-emerald-50 group-hover:scale-105 shadow-xs'
                    : 'bg-white border border-blue-200 text-blue-600 group-hover:bg-blue-50 group-hover:scale-105 shadow-xs'
                }`}
              >
                <Upload className="w-7 h-7 stroke-[2]" />
              </div>

              <p className="text-base font-bold text-slate-900">
                {isDragging
                  ? 'Suelta aquí tu archivo Config.xlsx'
                  : templateFileName
                  ? 'Arrastra aquí tu nueva plantilla Config.xlsx para reemplazarla'
                  : 'Arrastra aquí tu plantilla base Config.xlsx'}
              </p>
              <p className="text-xs text-slate-500 mt-1.5 max-w-md">
                Puedes arrastrar y soltar el archivo directamente sobre toda esta zona o hacer clic en el botón inferior (.xlsx, .xls).
              </p>

              <div className="mt-5">
                <span
                  className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white shadow-xs transition-colors ${
                    templateFileName
                      ? 'bg-emerald-600 group-hover:bg-emerald-700'
                      : 'bg-blue-600 group-hover:bg-blue-700'
                  }`}
                >
                  {templateFileName ? (
                    <>
                      <RefreshCw className="w-4 h-4" />
                      <span>Reemplazar plantilla Config.xlsx</span>
                    </>
                  ) : (
                    <>
                      <FolderOpen className="w-4 h-4" />
                      <span>Seleccionar plantilla Config.xlsx</span>
                    </>
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* Botón Guardar Cambios */}
          <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Toda tu información se guarda de forma segura en este navegador.</span>
            </div>

            <button
              type="submit"
              className="w-full sm:w-auto px-6 py-2.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 shadow-xs shadow-blue-500/20 cursor-pointer"
            >
              {isSaved ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>¡Cambios Guardados!</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>Guardar Ajustes</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
