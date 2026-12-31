/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

import type { KinetikDesktopAPI } from './lib/desktopBridge';

declare global {
  const __APP_VERSION__: string;

  interface Window {
    kinetikDesktop?: KinetikDesktopAPI;
  }
}

export {};
