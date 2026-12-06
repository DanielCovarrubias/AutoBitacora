import React from 'react';
import { TabType, AppSettings } from '../types';
import { CalendarCheck, FileSpreadsheet, Settings, Upload } from 'lucide-react';

interface NavbarProps {
  currentTab: TabType;
  onSelectTab: (tab: TabType) => void;
  settings: AppSettings;
  onOpenTemplateModal?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  onSelectTab,
  settings,
  onOpenTemplateModal,
}) => {
  const tabs: { id: TabType; label: string; icon: React.ReactNode }[] = [
    {
      id: 'preparar',
      label: 'Preparar Día',
      icon: <CalendarCheck className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'revisar',
      label: 'Revisar y Descargar',
      icon: <FileSpreadsheet className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'ajustes',
      label: 'Mis Ajustes',
      icon: <Settings className="w-4 h-4 shrink-0" />,
    },
  ];

  const handleTemplateClick = () => {
    if (onOpenTemplateModal) {
      onOpenTemplateModal();
    } else {
      onSelectTab('ajustes');
    }
  };

  return (
    <header className="sticky top-0 z-30 bg-slate-900 text-slate-100 border-b border-slate-800 shadow-sm shrink-0">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-6">
          {/* Brand Zone */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white font-bold shadow-inner">
              <span className="text-base tracking-tight">AB</span>
            </div>
            <span className="text-lg font-semibold tracking-tight text-white whitespace-nowrap">
              AutoBitácora
            </span>
          </div>

          {/* Navigation Links / Tabs */}
          <nav className="flex items-center gap-1 sm:gap-2">
            {tabs.map((tab) => {
              const isActive = currentTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  className={`flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    isActive
                      ? 'bg-slate-800 text-white shadow-sm border border-slate-700/80'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                  }`}
                >
                  <span className={isActive ? 'text-blue-400' : 'text-slate-400'}>
                    {tab.icon}
                  </span>
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Quick Action: Prominent Config.xlsx Template Button */}
          <div className="flex items-center gap-3 shrink-0">
            {settings.templateFileName ? (
              <button
                type="button"
                onClick={handleTemplateClick}
                className="flex items-center gap-2.5 px-4 py-2 rounded-lg bg-emerald-950/80 hover:bg-emerald-900/80 border border-emerald-600/60 hover:border-emerald-400/80 text-emerald-200 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                title="Haz clic para cargar o sustituir tu plantilla Config.xlsx"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="max-w-[140px] truncate text-white">
                  {settings.templateFileName}
                </span>
                <span className="text-emerald-400/70" aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Cambiar</span>
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleTemplateClick}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span>Cargar Config.xlsx</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
