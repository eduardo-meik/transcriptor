import { app, BrowserWindow, ipcMain, screen, shell } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EngineBackend } from './backend'
import { engineFake, engineLogPath, projectRoot } from './paths'
import { TITLE_BAR_HEIGHT, windowChrome } from './window'
import {
  isCommandName,
  PROTOCOL_VERSION,
  type CommandName,
  type EngineStatus,
  type StatePayload,
} from '../shared/protocol'

/** Keep the taskbar entry grouped with the Tkinter app that came before. */
const APP_ID = 'MeikLabs.Transcriptor'

const COMPACT_WIDTH = 320
const COMPACT_HEIGHT = 116

interface WindowState {
  width: number
  height: number
  x?: number
  y?: number
  maximized?: boolean
}

let mainWindow: BrowserWindow | null = null
let compactWindow: BrowserWindow | null = null
let backend: EngineBackend | null = null
let allowQuit = false
/** Latest state the engine published; the compact window depends on it. */
let captureState: StatePayload | null = null

const stateFile = () => join(app.getPath('userData'), 'window-state.json')

function readWindowState(): WindowState {
  try {
    const parsed = JSON.parse(readFileSync(stateFile(), 'utf8')) as Partial<WindowState>
    if (typeof parsed.width === 'number' && typeof parsed.height === 'number') {
      return {
        width: parsed.width,
        height: parsed.height,
        x: typeof parsed.x === 'number' ? parsed.x : undefined,
        y: typeof parsed.y === 'number' ? parsed.y : undefined,
        maximized: parsed.maximized === true,
      }
    }
  } catch {
    // First run, or a corrupted file: fall back to the defaults.
  }
  return { width: 1080, height: 760 }
}

function saveWindowState(target: BrowserWindow): void {
  if (target.isDestroyed() || target.isFullScreen()) return
  try {
    const bounds = target.getNormalBounds()
    const state: WindowState = { ...bounds, maximized: target.isMaximized() }
    writeFileSync(stateFile(), JSON.stringify(state), 'utf8')
  } catch {
    // A read-only profile directory must not stop the app from closing.
  }
}

/** Every window hears the engine: the capture screen and the compact pill. */
function broadcast(channel: string, ...args: unknown[]): void {
  for (const target of BrowserWindow.getAllWindows()) {
    if (!target.isDestroyed()) target.webContents.send(channel, ...args)
  }
}

function createEngine(): EngineBackend {
  const engine = new EngineBackend({
    root: projectRoot(),
    fake: engineFake(),
    log: (line) => console.error(`[motor] ${line}`),
  })
  engine.onStatus((status: EngineStatus) => {
    // The window is the only UI; this is how a headless run and the log tell
    // whether the engine came up.
    const detail = status.kind === 'ready' ? ` (Python ${status.ready.python})` : ''
    console.error(`[motor] ${status.kind}${detail}`)
    broadcast('engine:status-changed', status)
  })
  engine.onEvent((frame) => {
    if (frame.event === 'state') {
      captureState = frame.payload
      if (frame.payload.state !== 'recording') hideCompact()
    }
    broadcast('engine:event', frame)
  })
  return engine
}

function rendererQuery(): { search: string; hash: string } {
  return { search: process.env.MEIK_PAGE === 'dev' ? 'dev=1' : '', hash: '' }
}

function loadRenderer(target: BrowserWindow, page: 'index' | 'compact'): void {
  const devServer = process.env.ELECTRON_RENDERER_URL
  const { search } = rendererQuery()
  if (devServer) {
    const suffix = page === 'compact' ? '#compact' : search ? `?${search}` : ''
    void target.loadURL(`${devServer}/${page === 'compact' ? 'compact.html' : ''}${suffix}`)
    return
  }
  const file = join(__dirname, `../renderer/${page === 'compact' ? 'compact.html' : 'index.html'}`)
  if (page === 'compact') void target.loadFile(file)
  else if (search) void target.loadFile(file, { query: { dev: '1' } })
  else void target.loadFile(file)
}

/**
 * The small always-on-top pill shown while the meeting keeps recording and the
 * main window is minimised. It never takes focus: `showInactive` keeps the app
 * the user is working in on top.
 */
function showCompact(): void {
  if (compactWindow && !compactWindow.isDestroyed()) {
    compactWindow.showInactive()
    return
  }

  const { workArea } = screen.getPrimaryDisplay()
  const created = new BrowserWindow({
    width: COMPACT_WIDTH,
    height: COMPACT_HEIGHT,
    x: workArea.x + workArea.width - COMPACT_WIDTH - 24,
    y: workArea.y + workArea.height - COMPACT_HEIGHT - 24,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: '#1b1b1d',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  compactWindow = created
  created.setAlwaysOnTop(true, 'screen-saver')
  created.once('ready-to-show', () => {
    if (!created.isDestroyed()) created.showInactive()
  })
  created.on('closed', () => {
    compactWindow = null
  })
  created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  loadRenderer(created, 'compact')
}

function hideCompact(): void {
  if (compactWindow && !compactWindow.isDestroyed()) compactWindow.destroy()
  compactWindow = null
}

function createMainWindow(): BrowserWindow {
  const state = readWindowState()
  const isMac = process.platform === 'darwin'

  const created = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 720,
    minHeight: 560,
    title: 'Quique',
    show: false,
    icon: join(__dirname, '../../build/icon.ico'),
    ...windowChrome(process.platform),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  if (state.maximized) created.maximize()
  if (!isMac) created.setMenuBarVisibility(false)

  created.once('ready-to-show', () => created.show())
  created.on('close', () => saveWindowState(created))
  created.on('closed', () => {
    mainWindow = null
    hideCompact()
  })

  // Minimising during a capture keeps the elapsed time and levels reachable.
  created.on('minimize', () => {
    if (captureState?.state === 'recording') showCompact()
  })
  const restore = () => hideCompact()
  created.on('restore', restore)
  created.on('show', restore)
  created.on('focus', restore)

  created.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  created.webContents.on('will-navigate', (event, url) => {
    const devServer = process.env.ELECTRON_RENDERER_URL
    const isOwnPage = devServer ? url.startsWith(devServer) : url.startsWith('file://')
    if (!isOwnPage) {
      event.preventDefault()
      void shell.openExternal(url)
    }
  })

  loadRenderer(created, 'index')
  return created
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function registerIpc(engine: () => EngineBackend | null): void {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    protocol: PROTOCOL_VERSION,
    root: projectRoot(),
    fake: engineFake(),
    titleBarHeight: TITLE_BAR_HEIGHT,
    logPath: engineLogPath(),
  }))

  ipcMain.handle('app:show-main', () => {
    showMainWindow()
    return true
  })

  ipcMain.handle('app:open-path', async (_event, target: unknown) => {
    if (typeof target !== 'string' || !target) return false
    const failure = await shell.openPath(target)
    if (failure) console.error(`[shell] no se pudo abrir ${target}: ${failure}`)
    return failure === ''
  })

  ipcMain.handle('engine:status', () => engine()?.currentStatus ?? { kind: 'stopped' })

  ipcMain.handle('engine:start', async () => {
    const current = engine()
    if (!current) return { kind: 'failed', message: 'El motor no esta inicializado.', command: '' }
    await current.start()
    return current.currentStatus
  })

  ipcMain.handle('engine:restart', async () => {
    const current = engine()
    if (!current) return { kind: 'failed', message: 'El motor no esta inicializado.', command: '' }
    await current.stop()
    await current.start()
    return current.currentStatus
  })

  ipcMain.handle('engine:send', (_event, cmd: unknown, payload: unknown) => {
    if (!isCommandName(cmd)) return false
    return engine()?.send(cmd as CommandName, payload as never) ?? false
  })
}

const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) {
  app.quit()
} else {
  app.setAppUserModelId(APP_ID)

  app.on('second-instance', showMainWindow)

  app.whenReady().then(async () => {
    backend = createEngine()
    registerIpc(() => backend)
    mainWindow = createMainWindow()
    await backend.start()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', (event) => {
    if (allowQuit) return
    event.preventDefault()
    hideCompact()
    void (async () => {
      await backend?.stop()
      allowQuit = true
      app.quit()
    })()
  })
}
