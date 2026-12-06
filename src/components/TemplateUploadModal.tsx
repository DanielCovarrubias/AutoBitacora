import React, { useState, useRef } from 'react';
import { AppSettings } from '../types';
import { formatFileSize } from '../utils/storage';
import {
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  X,
  RefreshCw,
  FolderOpen,
} from 'lucide-react';

interface TemplateUploadModalProps {
  settings: AppSettings;
  onUpdateTemplate: (templateData: {
    templateFileName: string;
    templateFileSize: number;
    templateLoadedAt: string;
    templateBinaryBase64: string | null;
  }) => void;
  onClose: () => void;
}

export const TemplateUploadModal: React.FC<TemplateUploadModalProps> = ({
  settings,
  onUpdateTemplate,
  onClose,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [justUploaded, setJustUploaded] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const processTemplateFile = (file: File) => {
    const loadedAt = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });

    const reader = new FileReader();
    reader.onload = (e) => {
      const result = e.target?.result;
      const b64 =
        result && typeof result === 'string'
          ? result.includes(',')
            ? result.split(',')[1]
            : result
          : null;

      onUpdateTemplate({
        templateFileName: file.name,
        templateFileSize: file.size,
        templateLoadedAt: loadedAt,
        templateBinaryBase64: b64,
      });
      setJustUploaded(file.name);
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
      processTemplateFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      processTemplateFile(e.target.files[0]);
    }
  };

  const handleUseDefaultSample = () => {
    const loadedAt = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    onUpdateTemplate({
      templateFileName: 'Config.xlsx',
      templateFileSize: 24576,
      templateLoadedAt: loadedAt,
      templateBinaryBase64: null,
    });
    setJustUploaded('Config.xlsx');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-600/20 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-tight text-white">
                Plantilla Base de Excel (Config.xlsx)
              </h2>
              <p className="text-xs text-slate-300">
                Arrastra o selecciona tu plantilla para conservar columnas, catálogos y formato.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            title="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {/* Active template status strip */}
          {settings.templateFileName && (
            <div className="px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-emerald-900">
                    {justUploaded
                      ? 'Plantilla actualizada correctamente'
                      : 'Plantilla actualmente en uso'}
                  </div>
                  <div className="text-xs text-emerald-800 flex items-center gap-1.5 mt-0.5 truncate">
                    <span className="font-semibold truncate">
                      {settings.templateFileName}
                    </span>
                    {settings.templateFileSize && (
                      <>
                        <span className="text-emerald-500">·</span>
                        <span className="tabular-nums">
                          {formatFileSize(settings.templateFileSize)}
                        </span>
                      </>
                    )}
                    {settings.templateLoadedAt && (
                      <>
                        <span className="text-emerald-500">·</span>
                        <span className="tabular-nums">
                          {settings.templateLoadedAt}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <span className="text-xs font-semibold text-emerald-700 shrink-0">
                Activa
              </span>
            </div>
          )}

          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            accept=".xlsx,.xls"
            className="hidden"
          />

          {/* Large Ergonomic Dropzone */}
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`group border-2 border-dashed rounded-xl min-h-[210px] p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-all duration-200 select-none ${
              isDragging
                ? 'border-emerald-600 bg-emerald-50 ring-4 ring-emerald-500/20 scale-[1.01]'
                : 'border-slate-300 hover:border-emerald-500 bg-slate-50/70 hover:bg-emerald-50/40'
            }`}
          >
            <div
              className={`w-14 h-14 rounded-2xl flex items-center justify-center mb-4 transition-all duration-200 ${
                isDragging
                  ? 'bg-emerald-600 text-white scale-110 shadow-md'
                  : 'bg-white border border-slate-200 text-emerald-600 group-hover:border-emerald-300 group-hover:bg-emerald-50 group-hover:scale-105 shadow-xs'
              }`}
            >
              <Upload className="w-7 h-7 stroke-[2]" />
            </div>

            <p className="text-base font-bold text-slate-900">
              {isDragging
                ? 'Suelta aquí tu archivo Config.xlsx'
                : settings.templateFileName
                ? 'Arrastra aquí una nueva plantilla Config.xlsx para reemplazarla'
                : 'Arrastra aquí tu archivo Config.xlsx'}
            </p>
            <p className="text-xs text-slate-500 mt-1.5 max-w-md">
              Suelta el archivo en cualquier parte de este recuadro o usa el botón inferior para buscarlo en tu equipo (.xlsx, .xls).
            </p>

            <div className="mt-5">
              <span className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-600 group-hover:bg-emerald-700 text-white text-sm font-semibold shadow-xs transition-colors">
                {settings.templateFileName ? (
                  <>
                    <RefreshCw className="w-4 h-4" />
                    <span>Seleccionar archivo Config.xlsx</span>
                  </>
                ) : (
                  <>
                    <FolderOpen className="w-4 h-4" />
                    <span>Examinar en mi equipo</span>
                  </>
                )}
              </span>
            </div>
          </div>

          {/* Footer actions */}
          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={handleUseDefaultSample}
              className="text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline cursor-pointer"
            >
              Restaurar plantilla base de ejemplo (Config.xlsx)
            </button>

            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Listo
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
