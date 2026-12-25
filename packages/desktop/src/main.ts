import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  screen,
  shell,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  IPC_CHANNELS,
  type DesktopConfig,
  type DesktopMenuAction,
  type RunningServer,
  type ServerModule,
} from './types';

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
}

const DEFAULT_WINDOW_WIDTH = 1440;
const DEFAULT_WINDOW_HEIGHT = 920;
const MIN_WINDOW_WIDTH = 960;
const MIN_WINDOW_HEIGHT = 640;
const WINDOW_BG_COLOR = '#120604';
const DEV_SERVER_HOST = '127.0.0.1';
const DEV_SERVER_PORT = 3456;
const SHUTDOWN_TIMEOUT_MS = 5000;

let mainWindow: BrowserWindow | null = null;
let embeddedServer: RunningServer | null = null;
let desktopConfig: DesktopConfig | null = null;
let loadTargetUrl = '';
let allowedOrigins = new Set<string>();
let isQuitting = false;
let shutdownPromise: Promise<void> | null = null;

/**
 * Preserves native ESM dynamic import() when bundled to CommonJS by esbuild,
 * ensuring ESM packages such as @strata/server load cleanly in Electron.
 */
const nativeDynamicImport = new Function(
  'specifier',
  'return import(specifier)'
) as <T = unknown>(specifier: string) => Promise<T>;

function getWindowStatePath(): string {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function isRectVisibleOnAnyDisplay(bounds: {
  x: number;
  y: number;
  width: number;
  height: number;
}): boolean {
  const displays = screen.getAllDisplays();
  return displays.some((display) => {
    const area = display.workArea;
    const overlapX = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapY = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    return overlapX >= 100 && overlapY >= 60;
  });
}

function loadWindowState(): WindowState {
  const fallback: WindowState = {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
  };

  try {
    const raw = fs.readFileSync(getWindowStatePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<WindowState>;

    const width =
      typeof parsed.width === 'number' && Number.isFinite(parsed.width)
        ? Math.max(MIN_WINDOW_WIDTH, Math.round(parsed.width))
        : DEFAULT_WINDOW_WIDTH;
    const height =
      typeof parsed.height === 'number' && Number.isFinite(parsed.height)
        ? Math.max(MIN_WINDOW_HEIGHT, Math.round(parsed.height))
        : DEFAULT_WINDOW_HEIGHT;

    const state: WindowState = {
      width,
      height,
      isMaximized: Boolean(parsed.isMaximized),
    };

    if (
      typeof parsed.x === 'number' &&
      Number.isFinite(parsed.x) &&
      typeof parsed.y === 'number' &&
      Number.isFinite(parsed.y)
    ) {
      const candidate = {
        x: Math.round(parsed.x),
        y: Math.round(parsed.y),
        width,
        height,
      };
      if (isRectVisibleOnAnyDisplay(candidate)) {
        state.x = candidate.x;
        state.y = candidate.y;
      }
    }

    return state;
  } catch {
    return fallback;
  }
}

function saveWindowState(win: BrowserWindow): void {
  if (win.isDestroyed()) return;

  try {
    const isMaximized = win.isMaximized();
    const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
    const state: WindowState = {
      x: bounds.x,
      y: bounds.y,
      width: Math.max(MIN_WINDOW_WIDTH, bounds.width),
      height: Math.max(MIN_WINDOW_HEIGHT, bounds.height),
      isMaximized,
    };

    const filePath = getWindowStatePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.warn('[desktop] Failed to persist window state:', err);
  }
}

function resolveWebDistDir(): string | undefined {
  const candidates = app.isPackaged
    ? [
        path.join(process.resourcesPath, 'web'),
        path.join(process.resourcesPath, 'web', 'dist'),
      ]
    : [path.resolve(__dirname, '../../web/dist')];

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return candidates[0];
}

async function importServerModule(): Promise<ServerModule> {
  const loadErrors: string[] = [];

  // Prefer workspace/packaged node_modules resolution first when packaged so
  // server dependencies (hono, pg, mongodb, @strata/shared) resolve cleanly.
  if (app.isPackaged) {
    try {
      const mod = await nativeDynamicImport<Partial<ServerModule> & { default?: Partial<ServerModule> }>(
        '@strata/server'
      );
      const startServer = mod.startServer ?? mod.default?.startServer;
      if (typeof startServer === 'function') {
        return { startServer };
      }
      loadErrors.push('@strata/server: missing startServer export');
    } catch (err) {
      loadErrors.push(`@strata/server: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const fileCandidates = app.isPackaged
    ? [
        path.join(process.resourcesPath, 'server', 'dist', 'index.js'),
        path.join(process.resourcesPath, 'server', 'index.js'),
      ]
    : [path.resolve(__dirname, '../../server/dist/index.js')];

  for (const candidate of fileCandidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const mod = await nativeDynamicImport<Partial<ServerModule> & { default?: Partial<ServerModule> }>(
        pathToFileURL(candidate).href
      );
      const startServer = mod.startServer ?? mod.default?.startServer;
      if (typeof startServer === 'function') {
        return { startServer };
      }
      loadErrors.push(`${candidate}: missing startServer export`);
    } catch (err) {
      loadErrors.push(`${candidate}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  try {
    const mod = await nativeDynamicImport<Partial<ServerModule> & { default?: Partial<ServerModule> }>(
      '@strata/server'
    );
    const startServer = mod.startServer ?? mod.default?.startServer;
    if (typeof startServer === 'function') {
      return { startServer };
    }
    loadErrors.push('@strata/server: missing startServer export');
  } catch (err) {
    loadErrors.push(`@strata/server: ${err instanceof Error ? err.message : String(err)}`);
  }

  throw new Error(
    `Unable to load @strata/server.\nChecked:\n- ${loadErrors.join('\n- ') || fileCandidates.join('\n- ')}`
  );
}

async function isServerHealthy(baseUrl: string): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/api/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(1500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function initializeBackend(): Promise<{
  config: DesktopConfig;
  targetUrl: string;
}> {
  const generatedToken = crypto.randomBytes(32).toString('hex');
  const dataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  const devUrl = process.env.STRATA_DEV_URL?.trim();

  if (devUrl) {
    const devApiUrl = `http://${DEV_SERVER_HOST}:${DEV_SERVER_PORT}`;

    if (await isServerHealthy(devApiUrl)) {
      const externalToken = process.env.STRATA_AUTH_TOKEN ?? '';
      return {
        config: {
          apiBaseUrl: devApiUrl,
          authToken: externalToken,
          platform: process.platform,
          version: app.getVersion(),
          isDesktop: true,
        },
        targetUrl: devUrl,
      };
    }

    const { startServer } = await importServerModule();
    embeddedServer = await startServer({
      host: DEV_SERVER_HOST,
      port: DEV_SERVER_PORT,
      authToken: generatedToken,
      dataDir,
      mode: 'desktop',
    });

    const apiBaseUrl = `http://${DEV_SERVER_HOST}:${embeddedServer.port}`;
    return {
      config: {
        apiBaseUrl,
        authToken: generatedToken,
        platform: process.platform,
        version: app.getVersion(),
        isDesktop: true,
      },
      targetUrl: devUrl,
    };
  }

  const webDistDir = resolveWebDistDir();
  const { startServer } = await importServerModule();
  embeddedServer = await startServer({
    host: '127.0.0.1',
    port: 0,
    authToken: generatedToken,
    webDistDir,
    dataDir,
    mode: 'desktop',
  });

  const apiBaseUrl = `http://127.0.0.1:${embeddedServer.port}`;
  return {
    config: {
      apiBaseUrl,
      authToken: generatedToken,
      platform: process.platform,
      version: app.getVersion(),
      isDesktop: true,
    },
    targetUrl: apiBaseUrl,
  };
}

function isTrustedSender(sender: WebContents, frameUrl?: string): boolean {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (sender.id !== mainWindow.webContents.id) return false;
  if (!frameUrl || frameUrl === 'about:blank') return true;

  try {
    const origin = new URL(frameUrl).origin;
    return allowedOrigins.has(origin);
  } catch {
    return false;
  }
}

function registerIpcHandlers(): void {
  ipcMain.removeHandler(IPC_CHANNELS.GET_CONFIG);
  ipcMain.removeAllListeners(IPC_CHANNELS.GET_CONFIG_SYNC);

  ipcMain.handle(IPC_CHANNELS.GET_CONFIG, (event): DesktopConfig => {
    if (!desktopConfig || !isTrustedSender(event.sender, event.senderFrame?.url)) {
      throw new Error('Unauthorized desktop config request');
    }
    return desktopConfig;
  });

  ipcMain.on(IPC_CHANNELS.GET_CONFIG_SYNC, (event) => {
    if (!desktopConfig || !isTrustedSender(event.sender, event.senderFrame?.url)) {
      event.returnValue = null;
      return;
    }
    event.returnValue = desktopConfig;
  });
}

function sendMenuAction(action: DesktopMenuAction): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(IPC_CHANNELS.MENU_ACTION, action);
}

function openExternalIfHttps(rawUrl: string): void {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') {
      void shell.openExternal(parsed.toString());
    }
  } catch {
    // Ignore malformed URLs
  }
}

function buildApplicationMenu(): void {
  const isMac = process.platform === 'darwin';

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'New Connection',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => sendMenuAction('new-connection'),
        },
        {
          label: 'New Query',
          accelerator: 'CmdOrCtrl+T',
          click: () => sendMenuAction('new-query'),
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac
          ? [
              { role: 'pasteAndMatchStyle' as const },
              { role: 'delete' as const },
              { role: 'selectAll' as const },
            ]
          : [
              { role: 'delete' as const },
              { type: 'separator' as const },
              { role: 'selectAll' as const },
            ]),
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: isMac
        ? [
            { role: 'minimize' },
            { role: 'zoom' },
            { type: 'separator' },
            { role: 'front' },
          ]
        : [{ role: 'minimize' }, { role: 'close' }],
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'About strata',
          click: () => {
            void dialog.showMessageBox({
              type: 'info',
              title: 'About strata',
              message: 'strata',
              detail: `Version ${app.getVersion()}\nCross-platform GUI for PostgreSQL and MongoDB.`,
            });
          },
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function createMainWindow(): BrowserWindow {
  const savedState = loadWindowState();
  const isMac = process.platform === 'darwin';
  const isWin = process.platform === 'win32';

  const win = new BrowserWindow({
    width: savedState.width,
    height: savedState.height,
    x: savedState.x,
    y: savedState.y,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    title: 'strata',
    backgroundColor: WINDOW_BG_COLOR,
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 14, y: 14 },
        }
      : {}),
    ...(isWin
      ? {
          autoHideMenuBar: true,
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleSave = (): void => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveWindowState(win);
    }, 250);
  };

  win.on('resize', scheduleSave);
  win.on('move', scheduleSave);
  win.on('close', () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    saveWindowState(win);
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  win.once('ready-to-show', () => {
    if (savedState.isMaximized) {
      win.maximize();
    }
    win.show();
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalIfHttps(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    try {
      const origin = new URL(url).origin;
      if (allowedOrigins.has(origin)) {
        return;
      }
    } catch {
      // Non-standard URL
    }
    event.preventDefault();
    openExternalIfHttps(url);
  });

  mainWindow = win;
  void win.loadURL(loadTargetUrl);
  return win;
}

async function shutdownEmbeddedServer(): Promise<void> {
  if (!embeddedServer) return;
  if (shutdownPromise) return shutdownPromise;

  const serverToClose = embeddedServer;
  embeddedServer = null;

  shutdownPromise = (async () => {
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve(serverToClose.close()),
        new Promise<void>((resolve) => {
          timeoutHandle = setTimeout(() => {
            console.warn('[desktop] Timed out waiting for embedded server to close.');
            resolve();
          }, SHUTDOWN_TIMEOUT_MS);
          timeoutHandle.unref();
        }),
      ]);
    } catch (err) {
      console.error('[desktop] Error closing embedded server:', err);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  })();

  return shutdownPromise;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.setName('strata');

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.focus();
  });

  app.on('before-quit', (event) => {
    if (!embeddedServer || isQuitting) return;
    event.preventDefault();
    isQuitting = true;
    void shutdownEmbeddedServer().finally(() => {
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && loadTargetUrl) {
      createMainWindow();
    }
  });

  const handleTerminationSignal = (): void => {
    if (!isQuitting) {
      app.quit();
    }
  };
  process.on('SIGINT', handleTerminationSignal);
  process.on('SIGTERM', handleTerminationSignal);

  void app
    .whenReady()
    .then(async () => {
      const { config, targetUrl } = await initializeBackend();
      desktopConfig = config;
      loadTargetUrl = targetUrl;

      allowedOrigins = new Set<string>();
      for (const candidateUrl of [config.apiBaseUrl, targetUrl]) {
        try {
          allowedOrigins.add(new URL(candidateUrl).origin);
        } catch {
          // Ignore invalid URL
        }
      }

      registerIpcHandlers();
      buildApplicationMenu();
      createMainWindow();
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[desktop] Fatal startup error:', err);
      dialog.showErrorBox('strata Failed to Start', message);
      app.quit();
    });
}
