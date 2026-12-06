import { AppSettings, DailyActivity } from '../types';

const SETTINGS_KEY = 'autobitacora_settings';
const ACTIVITIES_KEY = 'autobitacora_activities';

export const DEFAULT_PORTAL_URL = 'http://sace.corporativo.local/entrada.htm';

export const DEFAULT_SETTINGS: AppSettings = {
  username: '',
  password: '',
  headlessBrowser: false,
  portalUrl: DEFAULT_PORTAL_URL,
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
  return [
    {
      id: 'act-1',
      project: 'Apoyo pruebas QA cliente Progressa',
      client: 'Progressa',
      description:
        'Soporte a pruebas integrales de QA en ambiente Staging y resolución de incidencias en pasarela de autenticación.',
      category: 'FAB-PRUEBAS QA',
      hours: 2.5,
      timeFormatted: '02:30:00',
      ticketReference: 'INC-4029',
    },
    {
      id: 'act-2',
      project: 'Revisión de certificados de ambiente',
      client: 'Operaciones Internas',
      description:
        'Revisión y actualización de certificados SSL en balanceadores de carga y validación de endpoints de ambiente Pre-Prod.',
      category: 'FAB-REVISION DE CERTIFICADOS',
      hours: 2.0,
      timeFormatted: '02:00:00',
      ticketReference: 'INF-882',
    },
    {
      id: 'act-3',
      project: 'Integración Folio 6587',
      client: 'Retail Payments',
      description:
        'Despliegue y validación de hotfix para módulo de transferencias interbancarias y conciliación de logs en producción.',
      category: 'FAB-INTEGRACION DE RAMA',
      hours: 2.0,
      timeFormatted: '02:00:00',
      ticketReference: 'DEV-1184',
    },
    {
      id: 'act-4',
      project: 'Sincronización técnica en canal de despliegue',
      client: 'Célula DevOps / QA',
      description:
        'Sincronización diaria con el equipo técnico y atención de solicitudes emergentes en canal de despliegues.',
      category: 'FAB-ACTIVIDAD EXPRESS',
      hours: 1.0,
      timeFormatted: '01:00:00',
      ticketReference: '0',
    },
    {
      id: 'act-5',
      project: 'Cierre operativo de jornada y conciliación',
      client: 'SIN CLIENTE',
      description:
        'Cierre de jornada, conciliación de bitácora y reporte operativo de cambios con el líder técnico.',
      category: 'FAB-SINCRONIZACION Y CIERRE',
      hours: 0.5,
      timeFormatted: '00:30:00',
      ticketReference: '0',
    },
  ];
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
