const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const fs = require('fs/promises');
const http = require('http');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const BACKEND_HOST = process.env.QUOTE_GENERATOR_HOST || '127.0.0.1';
const DEFAULT_BACKEND_PORT = Number(process.env.QUOTE_GENERATOR_PORT || 5127);
const BACKEND_PORT_FIXED = Boolean(process.env.QUOTE_GENERATOR_PORT);

const BACKEND_SCRIPT = path.join(__dirname, '..', 'quote-generator', 'backend', 'app.py');

let mainWindow = null;
let backendProcess = null;
let backendPort = DEFAULT_BACKEND_PORT;
let backendUrl = `http://${BACKEND_HOST}:${backendPort}`;

function buildBackendUrl(port) {
  return `http://${BACKEND_HOST}:${port}`;
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();

    server.once('error', () => {
      resolve(false);
    });

    server.once('listening', () => {
      server.close(() => resolve(true));
    });

    server.listen(port, BACKEND_HOST);
  });
}

async function chooseBackendPort(startPort, maxAttempts = 20) {
  if (BACKEND_PORT_FIXED) {
    return startPort;
  }

  for (let offset = 0; offset < maxAttempts; offset += 1) {
    const candidate = startPort + offset;
    // eslint-disable-next-line no-await-in-loop
    const free = await isPortFree(candidate);
    if (free) {
      return candidate;
    }
  }

  return startPort;
}

function startBackendProcess() {
  if (backendProcess) {
    return;
  }

  backendProcess = spawn('python3', [BACKEND_SCRIPT], {
    cwd: path.dirname(BACKEND_SCRIPT),
    env: {
      ...process.env,
      QUOTE_GENERATOR_HOST: BACKEND_HOST,
      QUOTE_GENERATOR_PORT: String(backendPort),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  backendProcess.stdout.on('data', (chunk) => {
    console.log(`[backend] ${chunk.toString().trim()}`);
  });

  backendProcess.stderr.on('data', (chunk) => {
    console.error(`[backend] ${chunk.toString().trim()}`);
  });

  backendProcess.on('exit', (code, signal) => {
    console.log(`[backend] exited (code=${code}, signal=${signal})`);
    backendProcess = null;
  });
}

function stopBackendProcess() {
  if (!backendProcess) {
    return;
  }

  backendProcess.kill('SIGTERM');
}

function checkBackendHealth() {
  return new Promise((resolve) => {
    const req = http.get(`${backendUrl}/api/health`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });

    req.on('error', () => {
      resolve(false);
    });

    req.setTimeout(1200, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForBackend(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    // eslint-disable-next-line no-await-in-loop
    const healthy = await checkBackendHealth();
    if (healthy) {
      return;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  throw new Error(`Backend did not become ready within ${timeoutMs}ms`);
}

async function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1160,
    minHeight: 760,
    backgroundColor: '#f3f5f9',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  try {
    await mainWindow.loadURL(backendUrl);
  } catch (error) {
    const errorHtml = `
      <html>
        <body style="font-family: Arial, sans-serif; padding: 24px; color: #1f2b43;">
          <h2>Quote Studio failed to load</h2>
          <p>${String(error)}</p>
          <p>Backend URL: ${backendUrl}</p>
        </body>
      </html>
    `;
    await mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(errorHtml)}`);
  }
}

ipcMain.handle('desktop:export-pdf', async (_event, args) => {
  const html = typeof args?.html === 'string' ? args.html : '';
  const suggestedName = typeof args?.suggestedName === 'string' && args.suggestedName.trim()
    ? args.suggestedName.trim()
    : 'quotation.pdf';

  if (!html) {
    return { ok: false, error: 'No HTML payload provided.' };
  }

  const printWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const pdfBuffer = await printWindow.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: {
        marginType: 'default',
      },
    });

    const saveResult = await dialog.showSaveDialog({
      title: 'Save Quotation PDF',
      defaultPath: path.join(app.getPath('documents'), suggestedName),
      filters: [{ name: 'PDF Files', extensions: ['pdf'] }],
    });

    if (saveResult.canceled || !saveResult.filePath) {
      return { ok: false, canceled: true };
    }

    await fs.writeFile(saveResult.filePath, pdfBuffer);
    return { ok: true, path: saveResult.filePath };
  } catch (error) {
    return { ok: false, error: String(error) };
  } finally {
    printWindow.destroy();
  }
});

app.whenReady().then(async () => {
  backendPort = await chooseBackendPort(DEFAULT_BACKEND_PORT);
  backendUrl = buildBackendUrl(backendPort);
  console.log(`[backend] selected ${backendUrl}`);

  startBackendProcess();

  try {
    await waitForBackend();
  } catch (error) {
    console.error(`Backend startup failed: ${String(error)}`);
  }

  await createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow().catch((error) => {
        console.error(`Failed to create window: ${String(error)}`);
      });
    }
  });
});

app.on('before-quit', () => {
  stopBackendProcess();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    stopBackendProcess();
    app.quit();
  }
});
