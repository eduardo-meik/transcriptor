import type {
  AppInfo,
  CommandName,
  CommandPayloads,
  EngineEvent,
  EngineStatus,
  EventName,
} from './protocol'

/**
 * What `contextBridge` exposes as `window.meik`.
 *
 * The preload implements this interface, so a channel that is not declared here
 * cannot reach the renderer, and the renderer sees a typed surface instead of
 * `ipcRenderer`.
 */
export interface MeikApi {
  platform: NodeJS.Platform
  commands: readonly CommandName[]
  events: readonly EventName[]
  app: {
    info(): Promise<AppInfo>
    /** Open a folder or file with the OS handler; false when it failed. */
    openPath(path: string): Promise<boolean>
    /** Bring the main window back, used by the compact recording pill. */
    showMain(): Promise<boolean>
  }
  engine: {
    status(): Promise<EngineStatus>
    start(): Promise<EngineStatus>
    restart(): Promise<EngineStatus>
    send<K extends CommandName>(cmd: K, payload?: CommandPayloads[K]): Promise<boolean>
    onStatus(callback: (status: EngineStatus) => void): () => void
    onEvent(callback: (frame: EngineEvent) => void): () => void
  }
}
