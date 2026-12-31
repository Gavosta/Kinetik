export interface DesktopPreferences {
  minimizeToTray: boolean;
  launchAtStartup: boolean;
  startMinimized: boolean;
  maximizeOnStart: boolean;
}

export type DesktopUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'unsupported'
  | 'error';

export interface DesktopUpdateState {
  status: DesktopUpdateStatus;
  version?: string;
  progress?: number;
  message?: string;
  releaseUrl?: string;
  checkedAt?: string;
}

export interface KinetikDesktopAPI {
  isDesktop: boolean;
  platform: string;
  getVersion: () => Promise<string>;
  getPreferences: () => Promise<DesktopPreferences>;
  setPreferences: (partial: Partial<DesktopPreferences>) => Promise<DesktopPreferences>;
  getUpdateState: () => Promise<DesktopUpdateState>;
  checkForUpdates: () => Promise<DesktopUpdateState>;
  downloadUpdate: () => Promise<void>;
  installUpdate: () => Promise<void>;
  onUpdateState: (callback: (state: DesktopUpdateState) => void) => () => void;
  onPreferencesChange: (callback: (prefs: DesktopPreferences) => void) => () => void;
  quitApp: () => Promise<void>;
  openExternal: (url: string) => Promise<boolean>;
  toggleMaximize: () => Promise<boolean>;
}

export const DEFAULT_DESKTOP_PREFERENCES: DesktopPreferences = {
  minimizeToTray: true,
  launchAtStartup: false,
  startMinimized: false,
  maximizeOnStart: true,
};

export function getDesktopAPI(): KinetikDesktopAPI | null {
  if (typeof window === 'undefined') return null;
  const api = window.kinetikDesktop;
  return api && api.isDesktop ? api : null;
}

export function isDesktopApp(): boolean {
  return getDesktopAPI() !== null;
}

export function isWindowsDesktop(): boolean {
  const api = getDesktopAPI();
  return Boolean(api && api.platform === 'win32');
}
