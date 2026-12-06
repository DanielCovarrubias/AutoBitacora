import React from 'react';
import { TabType, AppSettings } from '../types';
import { CalendarCheck, FileSpreadsheet, Settings, CheckCircle2, ChevronRight } from 'lucide-react';

interface NavbarProps {
  currentTab: TabType;
  onSelectTab: (tab: TabType) => void;
  settings: AppSettings;
  onOpenSettingsModal?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  onSelectTab,
  settings,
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

  return (
    <header className="sticky top-0 z-30 bg-slate-900 text-slate-100 border-b border-slate-800 shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-6">
          {/* Brand Zone */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white font-bold shadow-inner">
              <span className="text-base tracking-tight">AB</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-semibold tracking-tight text-white whitespace-nowrap">
                AutoBitácora
              </span>
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold bg-slate-800 text-slate-300 border border-slate-700/80">
                v1
              </span>
            </div>
          </div>

          {/* Navigation Links / Tabs */}
          <nav className="flex items-center gap-1 sm:gap-2">
            {tabs.map((tab) => {
              const isActive = currentTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => onSelectTab(tab.id)}
                  className={`flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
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

          {/* Right Status Indicator: "Plantilla activa" */}
          <div className="flex items-center gap-3 shrink-0">
            {settings.templateFileName ? (
              <div 
                className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-emerald-950/60 border border-emerald-800/60 text-emerald-300 text-xs font-medium"
                title={`Plantilla en uso: ${settings.templateFileName}`}
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="whitespace-nowrap font-medium">Plantilla activa</span>
                <span className="hidden xl:inline text-emerald-400/80 max-w-[120px] truncate">
                  ({settings.templateFileName})
                </span>
              </div>
            ) : (
              <button
                onClick={() => onSelectTab('ajustes')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-950/50 border border-amber-800/60 text-amber-300 text-xs font-medium hover:bg-amber-900/40 transition-colors"
              >
                <span>Configurar plantilla</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}

            {settings.username && (
              <div className="hidden md:flex items-center gap-2 pl-2 border-l border-slate-800 text-xs text-slate-300">
                <span className="w-6 h-6 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center font-medium text-slate-300 text-[11px]">
                  {settings.username.slice(0, 2).toUpperCase()}
                </span>
                <span className="max-w-[110px] truncate">{settings.username}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
