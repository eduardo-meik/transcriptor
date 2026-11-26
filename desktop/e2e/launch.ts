import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export interface LaunchedApp {
  app: ElectronApplication
  window: Page
}

/**
 * Launch the built app against the fake engine, with throwaway directories so a
 * test never writes into the real `outputs/`.
 */
export async function launchApp(options: { page?: 'dev' } = {}): Promise<LaunchedApp> {
  const app = await electron.launch({
    args: [resolve(__dirname, '..')],
    env: {
      ...process.env,
      MEIK_FAKE: '1',
      MEIK_LOG_DIR: mkdtempSync(join(tmpdir(), 'quique-e2e-logs-')),
      MEIK_OUTPUT_ROOT: mkdtempSync(join(tmpdir(), 'quique-e2e-out-')),
      ...(options.page === 'dev' ? { MEIK_PAGE: 'dev' } : {}),
    },
  })
  const window = await app.firstWindow()
  await window.waitForLoadState('domcontentloaded')
  return { app, window }
}
