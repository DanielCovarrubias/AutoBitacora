export interface AppSettings {
  username: string;
  password: string;
  headlessBrowser: boolean;
  portalUrl: string;
  templateFileName: string | null;
  templateFileSize: number | null;
  templateLoadedAt: string | null;
  templateBinaryBase64?: string | null;
  isConfigured: boolean;
}

export type TabType = 'preparar' | 'revisar' | 'ajustes';

export interface DailyActivity {
  id: string;
  project: string;
  client?: string;
  description: string;
  category: string;
  hours: number;
  timeFormatted?: string;
  timeSlot?: string;
  ticketReference?: string;
  sourceEvidence?: string;
}

export interface IngestEvidence {
  cliqSynced: boolean;
  cliqChannelsCount?: number;
  cliqSyncTime?: string;
  uploadedFiles: {
    id: string;
    name: string;
    size: number;
    type: string;
  }[];
  quickNotes: string;
}
