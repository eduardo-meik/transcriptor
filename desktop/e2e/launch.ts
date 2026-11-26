import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export interface LaunchedApp {
  app: ElectronApplication
  window: Page
  /** The throwaway output root the engine writes into, also used for seeding. */
  outputRoot: string
}

export interface LaunchOptions {
  page?: 'dev'
  /** Runs before the app starts, so the engine finds the files on first list. */
  seed?: (outputRoot: string) => void
}

/**
 * Launch the built app against the fake engine, with throwaway directories so a
 * test never writes into the real `outputs/`.
 */
export async function launchApp(options: LaunchOptions = {}): Promise<LaunchedApp> {
  const outputRoot = mkdtempSync(join(tmpdir(), 'quique-e2e-out-'))
  options.seed?.(outputRoot)

  const app = await electron.launch({
    args: [resolve(__dirname, '..')],
    env: {
      ...process.env,
      MEIK_FAKE: '1',
      MEIK_LOG_DIR: mkdtempSync(join(tmpdir(), 'quique-e2e-logs-')),
      MEIK_OUTPUT_ROOT: outputRoot,
      ...(options.page === 'dev' ? { MEIK_PAGE: 'dev' } : {}),
    },
  })
  const window = await app.firstWindow()
  await window.waitForLoadState('domcontentloaded')
  return { app, window, outputRoot }
}
