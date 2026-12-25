import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC_CHANNELS,
  type DesktopBridge,
  type DesktopConfig,
  type DesktopMenuAction,
} from './types';

const initialConfig = ipcRenderer.sendSync(IPC_CHANNELS.GET_CONFIG_SYNC) as DesktopConfig | null;

if (initialConfig) {
  const bridge: DesktopBridge = {
    apiBaseUrl: initialConfig.apiBaseUrl,
    authToken: initialConfig.authToken,
    platform: process.platform,
    version: initialConfig.version,
    isDesktop: true,
    getConfig: () => ipcRenderer.invoke(IPC_CHANNELS.GET_CONFIG) as Promise<DesktopConfig>,
    onMenuAction: (callback: (action: DesktopMenuAction) => void) => {
      const listener = (_event: IpcRendererEvent, action: DesktopMenuAction) => {
        callback(action);
      };
      ipcRenderer.on(IPC_CHANNELS.MENU_ACTION, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.MENU_ACTION, listener);
      };
    },
  };

  contextBridge.exposeInMainWorld('strataDesktop', Object.freeze(bridge));
}
