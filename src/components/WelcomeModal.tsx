import React, { useState, useRef } from 'react';
import { AppSettings } from '../types';
import { formatFileSize, DEFAULT_PORTAL_URL } from '../utils/storage';
import {
  Eye,
  EyeOff,
  Upload,
  CheckCircle2,
  FileSpreadsheet,
  ShieldCheck,
  User,
  KeyRound,
  Globe,
  Monitor,
  Sparkles,
  RefreshCw,
} from 'lucide-react';

interface WelcomeModalProps {
  initialSettings: AppSettings;
  onSaveAndStart: (settings: AppSettings) => void;
  isEditing?: boolean;
  onCancel?: () => void;
}

export const WelcomeModal: React.FC<WelcomeModalProps> = ({
  initialSettings,
  onSaveAndStart,
  isEditing = false,
  onCancel,
}) => {
  const [username, setUsername] = useState(initialSettings.username || '');
  const [password, setPassword] = useState(initialSettings.password || '');
  const [showPassword, setShowPassword] = useState(false);
  const [headlessBrowser, setHeadlessBrowser] = useState<boolean>(
    initialSettings.headlessBrowser ?? false
  );
  const [portalUrl, setPortalUrl] = useState(
    initialSettings.portalUrl || DEFAULT_PORTAL_URL
  );

  const [templateFileName, setTemplateFileName] = useState<string | null>(
    initialSettings.templateFileName || null
  );
  const [templateFileSize, setTemplateFileSize] = useState<number | null>(
    initialSettings.templateFileSize || null
  );
  const [templateLoadedAt, setTemplateLoadedAt] = useState<string | null>(
    initialSettings.templateLoadedAt || null
  );
  const [templateBinaryBase64, setTemplateBinaryBase64] = useState<string | null>(
    initialSettings.templateBinaryBase64 || null
  );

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

  const handleUseSampleTemplate = () => {
    setTemplateFileName('Config.xlsx');
    setTemplateFileSize(24576); // ~24 KB
    setTemplateLoadedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    setTemplateBinaryBase64(null); // When null, excelInjection generates the clean default workbook
  };

  const isFormValid =
    username.trim().length > 0 &&
    password.trim().length > 0 &&
    portalUrl.trim().length > 0 &&
    templateFileName !== null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFormValid) return;

    onSaveAndStart({
      username: username.trim(),
      password: password,
      headlessBrowser,
      portalUrl: portalUrl.trim(),
      templateFileName,
      templateFileSize,
      templateLoadedAt: templateLoadedAt || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      templateBinaryBase64,
      isConfigured: true,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs overflow-y-auto">
      <div className="w-full max-w-2xl my-8 bg-white rounded-xl shadow-2xl border border-slate-200/90 overflow-hidden">
        {/* Header Bar */}
        <div className="px-6 py-5 bg-gradient-to-r from-slate-900 via-slate-850 to-slate-900 text-white border-b border-slate-800">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-blue-600 flex items-center justify-center text-white font-bold shadow-md">
                <span className="text-lg">AB</span>
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight text-white flex items-center gap-2">
                  <span>AutoBitácora</span>
                  <span className="text-xs font-medium px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-400/30">
                    Configuración Inicial
                  </span>
                </h1>
                <p className="text-xs text-slate-300 mt-0.5">
                  Prepara tu entorno de trabajo para registrar tus actividades diarias en pocos segundos.
                </p>
              </div>
            </div>

            {isEditing && onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="text-slate-400 hover:text-slate-200 text-sm font-medium px-2.5 py-1 rounded hover:bg-slate-800 transition-colors"
              >
                Cerrar
              </button>
            )}
          </div>
        </div>

        {/* Content Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {/* SECCIÓN A: Datos de acceso para el registro */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
              <div className="w-6 h-6 rounded-md bg-blue-50 text-blue-700 flex items-center justify-center text-xs font-bold">
                A
              </div>
              <h2 className="text-sm font-semibold text-slate-900 tracking-tight">
                Datos de acceso para el registro
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Usuario */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Usuario
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="ej. dcovarrubias"
                    required
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Tu identificador corporativo de red o soporte.
                </p>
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
                    placeholder="••••••••••••"
                    required
                    className="w-full pl-9 pr-10 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 transition-colors"
                    title={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Utilizada exclusivamente para ingresar tu bitácora.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              {/* Navegador en Segundo Plano (SI / NO, por defecto NO) */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Navegador en Segundo Plano
                </label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setHeadlessBrowser(false)}
                    className={`flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-md transition-all ${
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
                    className={`flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-md transition-all ${
                      headlessBrowser
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>SÍ</span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  {!headlessBrowser
                    ? 'Podrás ver la ventana del navegador al registrar tus actividades.'
                    : 'El registro se ejecutará discretamente sin abrir ventanas.'}
                </p>
              </div>

              {/* Dirección web del portal */}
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
                    className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 font-mono focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Enlace de acceso a la bitácora institucional.
                </p>
              </div>
            </div>
          </div>

          {/* SECCIÓN B: Plantilla base de Excel */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-md bg-emerald-50 text-emerald-700 flex items-center justify-center text-xs font-bold">
                  B
                </div>
                <h2 className="text-sm font-semibold text-slate-900 tracking-tight">
                  Plantilla base de Excel
                </h2>
              </div>

              {!templateFileName && (
                <button
                  type="button"
                  onClick={handleUseSampleTemplate}
                  className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800 font-medium hover:underline cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Usar plantilla ejemplo "Config.xlsx"
                </button>
              )}
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Sube aquí tu archivo base para que el sistema aprenda tus tareas, proyectos y conserve exactamente el mismo diseño de tus hojas.
            </p>

            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileInputChange}
              accept=".xlsx,.xls"
              className="hidden"
            />

            {/* Zona de Arrastrar o Seleccionar / Confirmación Verde */}
            {templateFileName ? (
              <div className="p-4 rounded-xl bg-emerald-50/80 border border-emerald-200 flex items-start justify-between gap-4 transition-all">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 shadow-xs">
                    <CheckCircle2 className="w-6 h-6 text-emerald-600" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-emerald-900">
                        Plantilla cargada correctamente
                      </span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-200/80 text-emerald-800">
                        Confirmada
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
                          <span className="text-emerald-600">Cargada a las {templateLoadedAt}</span>
                        </>
                      )}
                    </p>
                    <p className="text-[11px] text-emerald-700 mt-1">
                      El formato de tus proyectos, columnas y fórmulas de Excel se preservará intacto.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="shrink-0 flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-100/90 hover:bg-emerald-200 rounded-md transition-colors border border-emerald-300/80 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Cambiar archivo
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
                <div className="w-12 h-12 mx-auto rounded-full bg-blue-50 flex items-center justify-center text-blue-600 mb-3 shadow-xs">
                  <Upload className="w-6 h-6" />
                </div>
                <p className="text-sm font-semibold text-slate-800">
                  Arrastra aquí tu archivo <span className="text-blue-700">Config.xlsx</span>
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  o haz clic para examinar en tu equipo (formatos admitidos: .xlsx, .xls)
                </p>
              </div>
            )}
          </div>

          {/* Botón Principal y Nota al Pie */}
          <div className="pt-2 border-t border-slate-100 space-y-3">
            <button
              type="submit"
              disabled={!isFormValid}
              className={`w-full py-3 px-4 rounded-lg font-semibold text-sm transition-all shadow-sm flex items-center justify-center gap-2 ${
                isFormValid
                  ? 'bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white cursor-pointer shadow-blue-500/20'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              <span>Guardar y Empezar</span>
            </button>

            {!isFormValid && (
              <p className="text-[11px] text-center text-slate-500">
                Completa tus datos de acceso y sube tu plantilla base para activar el botón.
              </p>
            )}

            {/* Nota al pie requerida */}
            <div className="flex items-center justify-center gap-2 text-xs text-slate-500 pt-1">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Toda tu información se guarda de forma segura en este navegador.</span>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
