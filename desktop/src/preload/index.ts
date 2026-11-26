import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { COMMAND_NAMES, EVENT_NAMES, isCommandName, isEventName } from '../shared/protocol'
import type { MeikApi } from '../shared/api'
import type { CommandName, CommandPayloads, EngineEvent, EngineStatus } from '../shared/protocol'

/**
 * Every channel the renderer may use. Anything else stays in the main process.
 */
const api: MeikApi = {
  platform: process.platform,
  commands: COMMAND_NAMES,
  events: EVENT_NAMES,
  app: {
    info: () => ipcRenderer.invoke('app:info'),
    openPath: (path: string) => ipcRenderer.invoke('app:open-path', path),
    showMain: () => ipcRenderer.invoke('app:show-main'),
    openFile: () => ipcRenderer.invoke('app:open-file'),
    pickFolder: () => ipcRenderer.invoke('app:pick-folder'),
    pathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        // A File that never came from the OS (a synthesised drop) has no path.
        return ''
      }
    },
  },
  engine: {
    status: () => ipcRenderer.invoke('engine:status'),
    start: () => ipcRenderer.invoke('engine:start'),
    restart: () => ipcRenderer.invoke('engine:restart'),
    send: <K extends CommandName>(cmd: K, payload?: CommandPayloads[K]) => {
      if (!isCommandName(cmd)) return Promise.resolve(false)
      return ipcRenderer.invoke('engine:send', cmd, payload)
    },
    onStatus: (callback: (status: EngineStatus) => void) => {
      const listener = (_event: unknown, status: EngineStatus) => callback(status)
      ipcRenderer.on('engine:status-changed', listener)
      return () => ipcRenderer.removeListener('engine:status-changed', listener)
    },
    onEvent: (callback: (frame: EngineEvent) => void) => {
      const listener = (_event: unknown, frame: { event?: unknown; payload?: unknown }) => {
        if (!isEventName(frame.event)) return
        callback({ event: frame.event, payload: frame.payload ?? {} } as EngineEvent)
      }
      ipcRenderer.on('engine:event', listener)
      return () => ipcRenderer.removeListener('engine:event', listener)
    },
  },
}

contextBridge.exposeInMainWorld('meik', api)
