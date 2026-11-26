import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EngineBackend } from './backend'
import { engineFake, engineLogPath, projectRoot } from './paths'
import { TITLE_BAR_HEIGHT, windowChrome } from './window'
import { isCommandName, PROTOCOL_VERSION, type CommandName, type EngineStatus } from '../shared/protocol'

/** Keep the taskbar entry grouped with the Tkinter app that came before. */
const APP_ID = 'MeikLabs.Transcriptor'

interface WindowState {
  width: number
  height: number
  x?: number
  y?: number
  maximized?: boolean
}

let window: BrowserWindow | null = null
let backend: EngineBackend | null = null
let allowQuit = false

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

function sendToRenderer(channel: string, ...args: unknown[]): void {
  if (window && !window.isDestroyed()) window.webContents.send(channel, ...args)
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
    sendToRenderer('engine:status-changed', status)
  })
  engine.onEvent((frame) => sendToRenderer('engine:event', frame))
  return engine
}

function createWindow(): BrowserWindow {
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
    window = null
  })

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

  if (process.env.ELECTRON_RENDERER_URL) {
    const suffix = process.env.MEIK_PAGE === 'dev' ? '?dev=1' : ''
    void created.loadURL(`${process.env.ELECTRON_RENDERER_URL}${suffix}`)
  } else if (process.env.MEIK_PAGE === 'dev') {
    void created.loadFile(join(__dirname, '../renderer/index.html'), { query: { dev: '1' } })
  } else {
    void created.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return created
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

  app.on('second-instance', () => {
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  })

  app.whenReady().then(async () => {
    backend = createEngine()
    registerIpc(() => backend)
    window = createWindow()
    await backend.start()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) window = createWindow()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', (event) => {
    if (allowQuit) return
    event.preventDefault()
    void (async () => {
      await backend?.stop()
      allowQuit = true
      app.quit()
    })()
  })
}
