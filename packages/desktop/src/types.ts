export type DesktopMenuAction = 'new-connection' | 'new-query';

export interface DesktopConfig {
  apiBaseUrl: string;
  authToken: string;
  platform: NodeJS.Platform;
  version: string;
  isDesktop: true;
}

export interface DesktopBridge extends DesktopConfig {
  getConfig: () => Promise<DesktopConfig>;
  onMenuAction: (callback: (action: DesktopMenuAction) => void) => () => void;
}

export interface StartServerOptions {
  host?: string;
  port?: number;
  authToken?: string;
  webDistDir?: string;
  dataDir?: string;
  mode?: 'web' | 'desktop';
}

export interface RunningServer {
  port: number;
  host?: string;
  close: () => Promise<void> | void;
}

export interface ServerModule {
  startServer: (options?: StartServerOptions) => Promise<RunningServer>;
}

export const IPC_CHANNELS = {
  GET_CONFIG: 'strata:get-config',
  GET_CONFIG_SYNC: 'strata:get-config-sync',
  MENU_ACTION: 'strata:menu-action',
} as const;

declare global {
  interface Window {
    strataDesktop?: DesktopBridge;
  }
}
