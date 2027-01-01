const { app, BrowserWindow, Tray, Menu, ipcMain, shell, session, nativeImage } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch {
  autoUpdater = null;
}

const APP_ID = 'com.kinetik.app';
const PREFERRED_PORT = 41735;
const PARTITION = 'persist:kinetik';
const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours
const RELEASES_PAGE_URL = 'https://github.com/Gavosta/Kinetik/releases/latest';

const DEFAULT_PREFS = {
  minimizeToTray: true,
  launchAtStartup: false,
  startMinimized: false,
  maximizeOnStart: true,
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const ALLOWED_OAUTH_HOST_SUFFIXES = [
  'accounts.google.com',
  'firebaseapp.com',
  'google.com',
  'googleusercontent.com',
  'gstatic.com',
  'googleapis.com',
];

let mainWindow = null;
let tray = null;
let localServer = null;
let localOrigin = null;
let isQuitting = false;
let hasShownTrayNotice = false;
let hasShownMainWindowOnce = false;
let updateTimer = null;

let currentPrefs = { ...DEFAULT_PREFS };
let updateState = {
  status: 'idle',
  message: '',
};

function getPrefsPath() {
  return path.join(app.getPath('userData'), 'desktop-prefs.json');
}

function sanitizePrefs(input, base = DEFAULT_PREFS) {
  const src = input && typeof input === 'object' ? input : {};
  return {
    minimizeToTray:
      typeof src.minimizeToTray === 'boolean' ? src.minimizeToTray : base.minimizeToTray,
    launchAtStartup:
      typeof src.launchAtStartup === 'boolean' ? src.launchAtStartup : base.launchAtStartup,
    startMinimized:
      typeof src.startMinimized === 'boolean' ? src.startMinimized : base.startMinimized,
    maximizeOnStart:
      typeof src.maximizeOnStart === 'boolean' ? src.maximizeOnStart : base.maximizeOnStart,
  };
}

function loadPrefs() {
  try {
    const file = getPrefsPath();
    if (!fs.existsSync(file)) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return sanitizePrefs(parsed, DEFAULT_PREFS);
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(prefs) {
  try {
    const file = getPrefsPath();
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(prefs, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    // ignore persistence errors
  }
}

function applyLoginItemSettings(prefs) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    return;
  }
  if (!app.isPackaged) {
    return;
  }
  try {
    const enabled = Boolean(prefs.launchAtStartup);
    const args =
      enabled && prefs.startMinimized && prefs.minimizeToTray ? ['--hidden'] : [];
    app.setLoginItemSettings({
      openAtLogin: enabled,
      enabled,
      name: APP_ID,
      path: process.execPath,
      args,
    });
  } catch {
    // ignore OS login item errors if blocked by policy
  }
}

function broadcast(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function setUpdateState(next) {
  updateState = {
    ...next,
    checkedAt: next.checkedAt || new Date().toISOString(),
  };
  broadcast('kinetik:update-state', updateState);
}

function updatePrefs(partial) {
  const next = sanitizePrefs(partial, currentPrefs);
  currentPrefs = next;
  savePrefs(next);
  applyLoginItemSettings(next);
  rebuildTrayMenu();
  broadcast('kinetik:preferences-changed', next);
  return next;
}

function isAllowedExternalUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl));
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isAllowedPopupHost(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl));
    if (localOrigin && parsed.origin === localOrigin) {
      return true;
    }
    if (parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_OAUTH_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

function getAppIconPath() {
  const candidates = [
    path.join(__dirname, '..', 'public', 'pwa-512x512.png'),
    path.join(__dirname, '..', 'public', 'pwa-192x192.png'),
    path.join(__dirname, '..', 'dist', 'pwa-512x512.png'),
    path.join(__dirname, '..', 'dist', 'pwa-192x192.png'),
    path.join(__dirname, '..', 'public', 'favicon.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function createTrayImage() {
  const iconPath = getAppIconPath();
  if (!iconPath) return nativeImage.createEmpty();
  const img = nativeImage.createFromPath(iconPath);
  return process.platform === 'win32'
    ? img.resize({ width: 16, height: 16, quality: 'best' })
    : img.resize({ width: 18, height: 18, quality: 'best' });
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow(false);
    return;
  }
  if (!hasShownMainWindowOnce) {
    hasShownMainWindowOnce = true;
    if (currentPrefs.maximizeOnStart && !mainWindow.isMaximized()) {
      mainWindow.maximize();
    }
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
}

function rebuildTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    {
      label: 'Ouvrir Kinetik',
      click: () => showMainWindow(),
    },
    {
      label: 'Vérifier les mises à jour',
      click: () => {
        showMainWindow();
        void checkForUpdates();
      },
    },
    { type: 'separator' },
    {
      label: 'Réduire à la fermeture',
      type: 'checkbox',
      checked: currentPrefs.minimizeToTray,
      click: (item) => {
        updatePrefs({ minimizeToTray: item.checked });
      },
    },
    {
      label: 'Lancer au démarrage de Windows',
      type: 'checkbox',
      checked: currentPrefs.launchAtStartup,
      click: (item) => {
        updatePrefs({ launchAtStartup: item.checked });
      },
    },
    { type: 'separator' },
    {
      label: 'Quitter Kinetik',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function setupTray() {
  if (tray) return;
  try {
    tray = new Tray(createTrayImage());
    tray.setToolTip('Kinetik — Musculation, Cardio & Santé');
    tray.on('click', () => {
      if (mainWindow && mainWindow.isVisible() && mainWindow.isFocused()) {
        mainWindow.hide();
      } else {
        showMainWindow();
      }
    });
    tray.on('double-click', () => showMainWindow());
    rebuildTrayMenu();
  } catch {
    tray = null;
  }
}

function startStaticServer(distDir) {
  const resolvedBase = path.resolve(distDir);

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const method = req.method || 'GET';
        if (method !== 'GET' && method !== 'HEAD') {
          res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Method Not Allowed');
          return;
        }

        const rawUrl = new URL(req.url || '/', 'http://localhost');
        let pathname = decodeURIComponent(rawUrl.pathname || '/');
        if (pathname === '/' || pathname === '') {
          pathname = '/index.html';
        }

        const candidatePath = path.resolve(resolvedBase, `.${pathname}`);
        const isInsideBase =
          candidatePath === resolvedBase || candidatePath.startsWith(resolvedBase + path.sep);

        if (!isInsideBase) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }

        let targetPath = candidatePath;
        if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
          // SPA fallback for client routes (skip obvious missing asset files)
          const ext = path.extname(targetPath);
          if (ext && ext !== '.html') {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not Found');
            return;
          }
          targetPath = path.join(resolvedBase, 'index.html');
        }

        const ext = path.extname(targetPath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        const data = fs.readFileSync(targetPath);

        res.writeHead(200, {
          'Content-Type': contentType,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control':
            ext === '.html' ? 'no-cache, no-store, must-revalidate' : 'public, max-age=3600',
        });
        if (method === 'HEAD') {
          res.end();
        } else {
          res.end(data);
        }
      } catch {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error');
      }
    });

    const tryListen = (port) => {
      server.once('error', (err) => {
        if (port !== 0 && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
          tryListen(0);
          return;
        }
        reject(err);
      });

      server.listen(port, '127.0.0.1', () => {
        const address = server.address();
        const boundPort = address && typeof address === 'object' ? address.port : PREFERRED_PORT;
        resolve({ server, origin: `http://localhost:${boundPort}` });
      });
    };

    tryListen(PREFERRED_PORT);
  });
}

function getSanitizedUserAgent(baseUa) {
  return String(baseUa || '')
    .replace(/\s*Electron\/[^\s]+/gi, '')
    .replace(/\s*Kinetik\/[^\s]+/gi, '')
    .trim();
}

function configureSession(ses) {
  const cleanUa = getSanitizedUserAgent(ses.getUserAgent());
  if (cleanUa) {
    ses.setUserAgent(cleanUa);
  }

  ses.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = new Set(['media', 'notifications', 'clipboard-read', 'clipboard-sanitized-write']);
    callback(allowed.has(permission));
  });
}

function setupAutoUpdater() {
  if (!app.isPackaged || !autoUpdater) {
    setUpdateState({
      status: 'unsupported',
      message: 'Les mises à jour automatiques Windows sont actives dans la version installée (.exe).',
    });
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on('checking-for-update', () => {
    setUpdateState({
      status: 'checking',
      message: 'Recherche de mise à jour…',
    });
  });

  autoUpdater.on('update-available', (info) => {
    setUpdateState({
      status: 'available',
      version: info?.version,
      message: `Mise à jour v${info?.version || ''} détectée — téléchargement automatique…`,
      releaseUrl: RELEASES_PAGE_URL,
    });
  });

  autoUpdater.on('update-not-available', () => {
    setUpdateState({
      status: 'not-available',
      version: app.getVersion(),
      message: `Kinetik Windows est à jour (v${app.getVersion()}).`,
    });
  });

  autoUpdater.on('download-progress', (progressObj) => {
    const pct = Math.max(0, Math.min(100, Math.round(progressObj?.percent || 0)));
    setUpdateState({
      status: 'downloading',
      version: updateState.version,
      progress: pct,
      message: `Téléchargement de la mise à jour… ${pct}%`,
      releaseUrl: RELEASES_PAGE_URL,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    setUpdateState({
      status: 'downloaded',
      version: info?.version,
      progress: 100,
      message: `Mise à jour v${info?.version || ''} prête à installer sans réinstallation.`,
      releaseUrl: RELEASES_PAGE_URL,
    });
  });

  autoUpdater.on('error', (err) => {
    setUpdateState({
      status: 'error',
      message: `Impossible de vérifier les mises à jour : ${err?.message || 'erreur réseau'}.`,
      releaseUrl: RELEASES_PAGE_URL,
    });
  });
}

async function checkForUpdates() {
  if (!app.isPackaged || !autoUpdater) {
    setUpdateState({
      status: 'unsupported',
      message: 'Les mises à jour automatiques Windows sont actives dans la version installée (.exe).',
    });
    return updateState;
  }

  try {
    setUpdateState({
      status: 'checking',
      message: 'Recherche de mise à jour…',
    });
    await autoUpdater.checkForUpdates();
  } catch (err) {
    setUpdateState({
      status: 'error',
      message: `Impossible de vérifier les mises à jour : ${err?.message || 'erreur réseau'}.`,
      releaseUrl: RELEASES_PAGE_URL,
    });
  }
  return updateState;
}

function createMainWindow(startHidden) {
  const iconPath = getAppIconPath();

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#F7F8FA',
    title: 'Kinetik',
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: PARTITION,
      spellcheck: false,
    },
  });

  win.removeMenu();

  win.webContents.on('did-finish-load', () => {
    win.webContents.setZoomFactor(1);
    void win.webContents.setVisualZoomLevelLimits(1, 1);
  });

  win.webContents.on('zoom-changed', (event) => {
    event.preventDefault();
    win.webContents.setZoomFactor(1);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedPopupHost(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 700,
          autoHideMenuBar: true,
          parent: win,
          modal: false,
          backgroundColor: '#FFFFFF',
          icon: iconPath,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            partition: PARTITION,
          },
        },
      };
    }
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (localOrigin && url.startsWith(localOrigin)) {
      return;
    }
    if (isAllowedPopupHost(url)) {
      return;
    }
    event.preventDefault();
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
  });

  win.on('session-end', () => {
    isQuitting = true;
  });

  win.on('close', (event) => {
    if (!isQuitting && currentPrefs.minimizeToTray) {
      event.preventDefault();
      if (tray) {
        win.hide();
        if (!hasShownTrayNotice && process.platform === 'win32') {
          hasShownTrayNotice = true;
          try {
            tray.displayBalloon({
              title: 'Kinetik reste actif',
              content:
                'L’application est réduite dans la zone de notification. Double-cliquez sur l’icône pour la rouvrir.',
            });
          } catch {
            // ignore unsupported balloon errors
          }
        }
      } else {
        win.minimize();
      }
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  win.once('ready-to-show', () => {
    if (startHidden && tray) {
      win.hide();
      return;
    }
    hasShownMainWindowOnce = true;
    if (currentPrefs.maximizeOnStart) {
      win.maximize();
    }
    win.show();
  });

  if (localOrigin) {
    void win.loadURL(localOrigin);
  }

  mainWindow = win;
}

function registerIpcHandlers() {
  ipcMain.handle('kinetik:get-version', () => app.getVersion());
  ipcMain.handle('kinetik:get-preferences', () => currentPrefs);
  ipcMain.handle('kinetik:set-preferences', (_event, partial) => updatePrefs(partial));
  ipcMain.handle('kinetik:get-update-state', () => updateState);
  ipcMain.handle('kinetik:check-for-updates', () => checkForUpdates());
  ipcMain.handle('kinetik:download-update', async () => {
    if (app.isPackaged && autoUpdater) {
      await autoUpdater.downloadUpdate();
    }
  });
  ipcMain.handle('kinetik:install-update', () => {
    if (app.isPackaged && autoUpdater) {
      isQuitting = true;
      autoUpdater.quitAndInstall(false, true);
    }
  });
  ipcMain.handle('kinetik:quit-app', () => {
    isQuitting = true;
    app.quit();
  });
  ipcMain.handle('kinetik:open-external', async (_event, url) => {
    if (!isAllowedExternalUrl(url)) return false;
    await shell.openExternal(String(url));
    return true;
  });
  ipcMain.handle('kinetik:toggle-maximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });
}

async function bootstrap() {
  app.setAppUserModelId(APP_ID);

  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }

  app.on('second-instance', () => {
    showMainWindow();
  });

  await app.whenReady();

  currentPrefs = loadPrefs();
  applyLoginItemSettings(currentPrefs);

  const appSession = session.fromPartition(PARTITION);
  configureSession(appSession);
  configureSession(session.defaultSession);

  const distDir = path.join(__dirname, '..', 'dist');
  const started = await startStaticServer(distDir);
  localServer = started.server;
  localOrigin = started.origin;

  registerIpcHandlers();
  setupTray();

  const launchedWithHiddenFlag =
    process.argv.includes('--hidden') ||
    (app.getLoginItemSettings && app.getLoginItemSettings().wasOpenedAsHidden);
  const startHidden = Boolean(launchedWithHiddenFlag && currentPrefs.minimizeToTray);

  createMainWindow(startHidden);
  setupAutoUpdater();

  // Check for updates automatically shortly after startup, then every 4 hours
  if (app.isPackaged && autoUpdater) {
    setTimeout(() => {
      void checkForUpdates();
    }, 6_000);
    updateTimer = setInterval(() => {
      void checkForUpdates();
    }, UPDATE_CHECK_INTERVAL_MS);
  }

  app.on('activate', () => {
    showMainWindow();
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  if (updateTimer) {
    clearInterval(updateTimer);
    updateTimer = null;
  }
  if (localServer) {
    try {
      localServer.close();
    } catch {
      // ignore close errors
    }
    localServer = null;
  }
});

app.on('window-all-closed', () => {
  if (!currentPrefs.minimizeToTray || !tray || isQuitting) {
    app.quit();
  }
});

void bootstrap();
