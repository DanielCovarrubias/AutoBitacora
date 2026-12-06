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
  const [portalUrl, setPortalUrl] = useState(settings.portalUrl || DEFAULT_PORTAL_URL);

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
                    required
                    className="w-full pl-9 pr-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors"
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

            {templateFileName ? (
              <div className="p-4 rounded-xl bg-emerald-50/80 border border-emerald-200 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-6 h-6 text-emerald-600" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-emerald-900">
                        Plantilla Activa
                      </span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-200/70 text-emerald-800">
                        Enlazada
                      </span>
                    </div>
                    <p className="text-xs font-medium text-emerald-800 mt-0.5 flex items-center gap-2">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                      <span>{templateFileName}</span>
                      {templateFileSize && (
                        <>
                          <span className="text-emerald-500">·</span>
                          <span className="text-emerald-700">{formatFileSize(templateFileSize)}</span>
                        </>
                      )}
                      {templateLoadedAt && (
                        <>
                          <span className="text-emerald-500">·</span>
                          <span className="text-emerald-600">Actualizada {templateLoadedAt}</span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="shrink-0 flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-white hover:bg-emerald-100 rounded-md transition-colors border border-emerald-300 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Reemplazar plantilla</span>
                </button>
              </div>
            ) : (
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all ${
                  isDragging
                    ? 'border-blue-500 bg-blue-50/60'
                    : 'border-slate-300 hover:border-slate-400 bg-slate-50/50 hover:bg-slate-50'
                }`}
              >
                <div className="w-10 h-10 mx-auto rounded-full bg-blue-50 flex items-center justify-center text-blue-600 mb-2">
                  <Upload className="w-5 h-5" />
                </div>
                <p className="text-xs font-semibold text-slate-800">
                  Arrastra aquí tu nueva plantilla <span className="text-blue-700">Config.xlsx</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  o haz clic para examinar
                </p>
              </div>
            )}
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
