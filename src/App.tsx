/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect } from 'react';
import { AppSettings, TabType, DailyActivity } from './types';
import {
  loadSettings,
  saveSettings,
  loadDailyActivities,
  saveDailyActivities,
} from './utils/storage';
import { Navbar } from './components/Navbar';
import { WelcomeModal } from './components/WelcomeModal';
import { PrepararDiaView } from './components/PrepararDiaView';
import { RevisarDescargarView } from './components/RevisarDescargarView';
import { MisAjustesView } from './components/MisAjustesView';
import { TemplateUploadModal } from './components/TemplateUploadModal';
import { ShieldCheck } from 'lucide-react';

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [activities, setActivities] = useState<DailyActivity[]>(() =>
    loadDailyActivities()
  );
  const [currentTab, setCurrentTab] = useState<TabType>('preparar');
  const [isWelcomeModalOpen, setIsWelcomeModalOpen] = useState<boolean>(() => {
    const loaded = loadSettings();
    return !loaded.isConfigured;
  });
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState<boolean>(false);

  const [selectedDate, setSelectedDate] = useState<string>(() => {
    const today = new Date();
    return today.toISOString().split('T')[0];
  });

  // Save settings on update
  const handleSaveSettings = (newSettings: AppSettings) => {
    setSettings(newSettings);
    saveSettings(newSettings);
    setIsWelcomeModalOpen(false);
  };

  // Quick update template (Config.xlsx) from top bar or modal
  const handleUpdateTemplate = (templateData: {
    templateFileName: string;
    templateFileSize: number;
    templateLoadedAt: string;
    templateBinaryBase64: string | null;
  }) => {
    const updated: AppSettings = {
      ...settings,
      ...templateData,
    };
    setSettings(updated);
    saveSettings(updated);
  };

  // Remove daily activity
  const handleRemoveActivity = (id: string) => {
    const updated = activities.filter((a) => a.id !== id);
    setActivities(updated);
    saveDailyActivities(updated);
  };

  // Keep saved activities in sync
  useEffect(() => {
    saveDailyActivities(activities);
  }, [activities]);

  return (
    <div className={`flex flex-col bg-slate-100/60 text-slate-800 ${currentTab === 'preparar' ? 'lg:h-screen lg:overflow-hidden min-h-screen' : 'min-h-screen'}`}>
      {/* Barra de Navegación Superior */}
      <Navbar
        currentTab={currentTab}
        onSelectTab={(tab) => setCurrentTab(tab)}
        settings={settings}
        onOpenTemplateModal={() => setIsTemplateModalOpen(true)}
      />

      {/* Main View Area */}
      <main
        className={`flex-1 w-full mx-auto px-4 sm:px-6 lg:px-8 ${
          currentTab === 'preparar'
            ? 'max-w-7xl lg:h-[calc(100vh-4rem)] flex flex-col min-h-0 py-3 lg:py-3.5 lg:overflow-hidden'
            : 'max-w-7xl py-8'
        }`}
      >
        {currentTab === 'preparar' && (
          <PrepararDiaView
            settings={settings}
            activities={activities}
            onSetActivities={(newActivities) => {
              setActivities(newActivities);
              saveDailyActivities(newActivities);
            }}
            onRemoveActivity={handleRemoveActivity}
            onNavigate={(tab) => setCurrentTab(tab)}
            onOpenTemplateModal={() => setIsTemplateModalOpen(true)}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
          />
        )}

        {currentTab === 'revisar' && (
          <RevisarDescargarView
            settings={settings}
            activities={activities}
            onSetActivities={(newActivities) => {
              setActivities(newActivities);
              saveDailyActivities(newActivities);
            }}
            onNavigate={(tab) => setCurrentTab(tab)}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
          />
        )}

        {currentTab === 'ajustes' && (
          <MisAjustesView
            settings={settings}
            onUpdateSettings={handleSaveSettings}
            onReopenWelcome={() => setIsWelcomeModalOpen(true)}
          />
        )}
      </main>

      {/* Pantalla de Bienvenida (Configuración Inicial) */}
      {isWelcomeModalOpen && (
        <WelcomeModal
          initialSettings={settings}
          onSaveAndStart={handleSaveSettings}
          isEditing={settings.isConfigured}
          onCancel={() => setIsWelcomeModalOpen(false)}
        />
      )}

      {/* Modal Rápido de Plantilla Base (Config.xlsx) */}
      {isTemplateModalOpen && (
        <TemplateUploadModal
          settings={settings}
          onUpdateTemplate={handleUpdateTemplate}
          onClose={() => setIsTemplateModalOpen(false)}
        />
      )}

      {/* Clean Corporate Footer - Displayed on scrolling views, hidden in preparar fixed app-shell */}
      {currentTab !== 'preparar' && (
        <footer className="mt-auto border-t border-slate-200 bg-white py-4 text-xs text-slate-500">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-700">AutoBitácora</span>
              <span>·</span>
              <span>Reporte diario de actividades para soporte y desarrollo</span>
            </div>
            <div className="flex items-center gap-2 text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Toda tu información se guarda de forma segura en este navegador</span>
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
