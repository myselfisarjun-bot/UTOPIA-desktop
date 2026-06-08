const { app, BrowserWindow, globalShortcut, nativeTheme, nativeImage, ipcMain, shell, clipboard, powerMonitor } = require('electron');
const { fork } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { fileURLToPath } = require('url');
const isDev = !app.isPackaged;
const DEFAULT_BACKEND_PORT = 5000;
const PACKAGED_BACKEND_READY_TIMEOUT_MS = 30000;
const appAuthToken = crypto.randomBytes(32).toString('hex');
const CHROMIUM_RESTRICTED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53,
  69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115,
  117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512,
  513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587,
  601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045,
  5060, 5061, 6000, 6566, 6697, 10080,
]);

let mainWindow;
let backendProcess;

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const sendRendererLifecycleEvent = (type) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  mainWindow.webContents.send('system-lifecycle', {
    type,
    occurredAt: Date.now(),
  });
};

const checkBackendHealth = (port) => new Promise((resolve) => {
  const req = http.get({
    host: '127.0.0.1',
    port,
    path: '/health',
    timeout: 1000,
  }, (res) => {
    res.resume();
    resolve(res.statusCode >= 200 && res.statusCode < 300);
  });

  req.on('timeout', () => {
    req.destroy();
    resolve(false);
  });
  req.on('error', () => resolve(false));
});

const waitForBackendHealth = async (port, timeoutMs = 15000) => {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await checkBackendHealth(port)) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  return false;
};

const getPackagedBackendEntry = () => {
  if (isDev) {
    return path.join(__dirname, 'backend', 'server.js');
  }

  const packagedAppDir = path.basename(__dirname) === 'app.asar'
    ? path.join(path.dirname(__dirname), 'app.asar.unpacked')
    : __dirname;

  return path.join(packagedAppDir, 'backend', 'server.js');
};

const getBackendPort = () => {
  const configuredPort = Number.parseInt(process.env.PORT, 10);
  const isChromiumRestrictedPort = CHROMIUM_RESTRICTED_PORTS.has(configuredPort) ||
    (configuredPort >= 6665 && configuredPort <= 6669);

  if (
    Number.isInteger(configuredPort) &&
    configuredPort > 0 &&
    configuredPort <= 65535 &&
    !isChromiumRestrictedPort
  ) {
    return configuredPort;
  }

  if (Number.isInteger(configuredPort) && isChromiumRestrictedPort) {
    console.warn(`Ignoring backend port ${configuredPort}; Chromium blocks renderer requests to this port.`);
  }

  return DEFAULT_BACKEND_PORT;
};

// Start the bundled backend when running a packaged build
async function startBackend() {
  if (isDev) return true;
  if (backendProcess) return true;

  const backendEntry = getPackagedBackendEntry();
  const backendRuntimeDir = path.join(app.getPath('userData'), 'backend-runtime');
  const backendPort = getBackendPort();

  try {
    fs.mkdirSync(backendRuntimeDir, { recursive: true });

    backendProcess = fork(backendEntry, [], {
      cwd: backendRuntimeDir,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: backendPort,
        UTOPIA_APP_TOKEN: appAuthToken,
      },
      stdio: 'inherit',
    });

    backendProcess.on('exit', (code) => {
      console.info(`Backend process exited with code ${code}`);
      backendProcess = null;
    });

    backendProcess.on('error', (err) => {
      console.error('Failed to start backend:', err);
      backendProcess = null;
    });

    const isHealthy = await waitForBackendHealth(backendPort, PACKAGED_BACKEND_READY_TIMEOUT_MS);
    if (!isHealthy) {
      console.error(`Bundled backend did not become healthy on port ${backendPort} within ${PACKAGED_BACKEND_READY_TIMEOUT_MS}ms.`);
    }
    return isHealthy;
  } catch (err) {
    console.error('Error launching backend process:', err);
    return false;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    backgroundColor: '#0a0a0a',
    title: 'UTOPIA Music Player',
    icon: path.join(__dirname, 'build/logo-dark.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js'),
    },
    frame: true,
    autoHideMenuBar: true,
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrustedRendererUrl(targetUrl)) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Load the app
  if (isDev) {
    // Development mode - load from Vite dev server
    mainWindow.loadURL('http://localhost:3002');
    mainWindow.webContents.openDevTools();
  } else {
    // Production mode - load from built files
    mainWindow.loadFile(path.join(__dirname, 'Frontend/dist/index.html'), {
      query: {
        apiPort: String(getBackendPort()),
        appToken: appAuthToken,
      },
    });
  }

  const sendRendererPlaybackCommand = (command) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    mainWindow.webContents.send('playback-command', {
      command,
      source: 'media-key',
      occurredAt: Date.now(),
    });
  };

  const registerMediaShortcut = (accelerator, command) => {
    const registered = globalShortcut.register(accelerator, () => {
      sendRendererPlaybackCommand(command);
    });

    if (!registered) {
      console.warn(`Failed to register ${accelerator}; ${command} media-key command will be unavailable.`);
    }

    return registered;
  };

  // Register media keyboard shortcuts
  registerMediaShortcut('MediaPlayPause', 'playPause');
  registerMediaShortcut('MediaNextTrack', 'next');
  registerMediaShortcut('MediaPreviousTrack', 'previous');

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function updateAppIcon() {
  if (!mainWindow) return;

  const isDarkMode = nativeTheme.shouldUseDarkColors;
  // OS dark mode → use white logo (visible on dark taskbar)
  // OS light mode → use dark logo (visible on light taskbar)
  const iconPath = isDarkMode
    ? path.join(__dirname, 'build', 'logo-white.png')
    : path.join(__dirname, 'build', 'logo-dark.png');

  const icon = nativeImage.createFromPath(iconPath);
  mainWindow.setIcon(icon);

  if (process.platform === 'darwin') {
    app.dock.setIcon(icon);
  }

  // Notify renderer of theme change for in-app logo switching
  mainWindow.webContents.send('theme-changed', isDarkMode);
}

// IPC handler for renderer to get current theme
ipcMain.handle('get-theme', () => {
  return nativeTheme.shouldUseDarkColors;
});

// --- PERSISTENT STORAGE IPC HANDLERS ---
// Uses app's userData directory instead of localStorage for data safety
const storageDir = path.join(app.getPath('userData'), 'store-data');

// Ensure storage directory exists
if (!fs.existsSync(storageDir)) {
  fs.mkdirSync(storageDir, { recursive: true });
}

function getStorageFilePath(key) {
  if (typeof key !== 'string' || !/^[a-zA-Z0-9._-]+$/.test(key)) {
    throw new Error('Invalid storage key');
  }

  const filePath = path.resolve(storageDir, `${key}.json`);
  const relativePath = path.relative(storageDir, filePath);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new Error('Storage key resolves outside app storage');
  }

  return filePath;
}

function getPackagedRendererPath() {
  return path.resolve(__dirname, 'Frontend', 'dist', 'index.html');
}

function isTrustedRendererUrl(senderUrl) {
  if (!senderUrl) return false;

  const trustedDevOrigins = [
    'http://localhost:3002',
    'http://127.0.0.1:3002',
  ];

  try {
    const parsedUrl = new URL(senderUrl);

    if (isDev) {
      return trustedDevOrigins.includes(parsedUrl.origin);
    }

    if (parsedUrl.protocol !== 'file:') return false;
    return path.resolve(fileURLToPath(parsedUrl)) === getPackagedRendererPath();
  } catch (error) {
    return false;
  }
}

function assertTrustedRenderer(event) {
  const senderUrl = event.senderFrame?.url || '';

  if (!isTrustedRendererUrl(senderUrl)) {
    throw new Error('Untrusted renderer origin');
  }
}

function isAllowedExternalUrl(targetUrl) {
  try {
    const parsedUrl = new URL(targetUrl);
    return parsedUrl.protocol === 'https:';
  } catch (error) {
    return false;
  }
}

ipcMain.handle('open-external-url', async (event, targetUrl) => {
  try {
    assertTrustedRenderer(event);

    if (!isAllowedExternalUrl(targetUrl)) {
      throw new Error('External URL must be HTTPS');
    }

    await shell.openExternal(targetUrl);
    return true;
  } catch (error) {
    console.error('[External] Failed to open URL:', error.message);
    return false;
  }
});

ipcMain.handle('clipboard-write-text', async (event, text) => {
  try {
    assertTrustedRenderer(event);

    if (typeof text !== 'string' || text.length === 0) {
      return false;
    }

    clipboard.writeText(text);
    return true;
  } catch (error) {
    console.error('[Clipboard] Failed to write text:', error.message);
    return false;
  }
});

ipcMain.handle('storage-get', async (event, key) => {
  try {
    assertTrustedRenderer(event);
    const filePath = getStorageFilePath(key);
    if (fs.existsSync(filePath)) {
      const data = fs.readFileSync(filePath, 'utf-8');
      return data;
    }
    return null;
  } catch (error) {
    console.error(`[Storage] Error reading ${key}:`, error.message);
    return null;
  }
});

ipcMain.handle('storage-set', async (event, key, value) => {
  try {
    assertTrustedRenderer(event);
    const filePath = getStorageFilePath(key);
    fs.writeFileSync(filePath, value, 'utf-8');
    return true;
  } catch (error) {
    console.error(`[Storage] Error writing ${key}:`, error.message);
    return false;
  }
});

ipcMain.handle('storage-remove', async (event, key) => {
  try {
    assertTrustedRenderer(event);
    const filePath = getStorageFilePath(key);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    return true;
  } catch (error) {
    console.error(`[Storage] Error removing ${key}:`, error.message);
    return false;
  }
});

app.whenReady().then(async () => {
  await startBackend();
  createWindow();

  // Set initial icon and listen for theme changes
  updateAppIcon();
  nativeTheme.on('updated', updateAppIcon);
  powerMonitor.on('lock-screen', () => sendRendererLifecycleEvent('lock-screen'));
  powerMonitor.on('unlock-screen', () => sendRendererLifecycleEvent('unlock-screen'));
  powerMonitor.on('suspend', () => sendRendererLifecycleEvent('suspend'));
  powerMonitor.on('resume', () => sendRendererLifecycleEvent('resume'));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  globalShortcut.unregisterAll();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (backendProcess) {
    backendProcess.kill();
    backendProcess = null;
  }
});
