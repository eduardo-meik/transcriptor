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
    /** Native "open file" dialog filtered to the formats the engine accepts. */
    openFile(): Promise<string | null>
    /** Native "choose folder" dialog. */
    pickFolder(): Promise<string | null>
    /**
     * The absolute path of a dropped file. Electron removed `File.path`, so the
     * preload resolves it with `webUtils.getPathForFile`.
     */
    pathForFile(file: File): string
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
