/// <reference types="vite/client" />

export type DesktopMenuAction = 'new-connection' | 'new-query';

export interface StrataDesktopBridge {
  apiBaseUrl?: string;
  authToken?: string;
  platform?: 'darwin' | 'win32' | 'linux' | string;
  version?: string;
  isDesktop?: boolean;
  onMenuAction?: (callback: (action: DesktopMenuAction) => void) => () => void;
}

declare global {
  interface Window {
    strataDesktop?: StrataDesktopBridge;
  }
}
