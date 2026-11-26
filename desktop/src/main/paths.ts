import { app } from 'electron'
import { resolve } from 'node:path'

/**
 * Repository root: where `meik_daemon.py`, `core/`, `outputs/` and the virtual
 * environment live. `MEIK_ROOT` wins so an end-to-end run can point somewhere
 * else without repackaging.
 */
export function projectRoot(): string {
  const override = process.env.MEIK_ROOT?.trim()
  if (override) return resolve(override)
  if (app.isPackaged) return process.resourcesPath
  // out/main/index.js -> out/main -> out -> desktop -> repository root
  return resolve(__dirname, '..', '..', '..')
}

/** `MEIK_FAKE=1` runs the whole app against synthetic audio and transcripts. */
export function engineFake(): boolean {
  return process.env.MEIK_FAKE === '1'
}

/** The engine's rotating log, next to the app in development. */
export function engineLogPath(): string {
  return resolve(projectRoot(), 'logs', 'transcriptor.log')
}
