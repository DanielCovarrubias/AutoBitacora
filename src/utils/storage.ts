import { AppSettings, DailyActivity } from '../types';

const SETTINGS_KEY = 'autobitacora_settings';
const ACTIVITIES_KEY = 'autobitacora_activities';

export const DEFAULT_PORTAL_URL = 'http://portal.corporativo.local/entradaAplicacion.htm';

export const DEFAULT_SETTINGS: AppSettings = {
  username: '',
  password: '',
  headlessBrowser: false,
  portalUrl: '',
  templateFileName: null,
  templateFileSize: null,
  templateLoadedAt: null,
  isConfigured: false,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
      };
    }
  } catch {
    // Graceful fallback
  }
  return DEFAULT_SETTINGS;
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Graceful fallback
  }
}

export function loadDailyActivities(): DailyActivity[] {
  try {
    const raw = localStorage.getItem(ACTIVITIES_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {
    // Graceful fallback
  }
  return [];
}

export function saveDailyActivities(activities: DailyActivity[]): void {
  try {
    localStorage.setItem(ACTIVITIES_KEY, JSON.stringify(activities));
  } catch {
    // Graceful fallback
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
