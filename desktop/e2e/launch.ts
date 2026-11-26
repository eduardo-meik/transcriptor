import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export interface LaunchedApp {
  app: ElectronApplication
  window: Page
  /** The throwaway output root the engine writes into, also used for seeding. */
  outputRoot: string
  /** The throwaway glossary file, so a screen test never edits the repository. */
  glossaryPath: string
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

  // The glossary is a real file the screen writes; keep it out of the repository.
  const glossaryPath = join(mkdtempSync(join(tmpdir(), 'quique-e2e-glossary-')), 'whisper_glossary.txt')
  writeFileSync(glossaryPath, '# Glosario de prueba\nDynasub | dina sub\nOKR\n', 'utf8')

  const app = await electron.launch({
    args: [resolve(__dirname, '..')],
    env: {
      ...process.env,
      MEIK_FAKE: '1',
      MEIK_LOG_DIR: mkdtempSync(join(tmpdir(), 'quique-e2e-logs-')),
      MEIK_OUTPUT_ROOT: outputRoot,
      WHISPER_GLOSSARY_PATH: glossaryPath,
      ...(options.page === 'dev' ? { MEIK_PAGE: 'dev' } : {}),
    },
  })
  const window = await app.firstWindow()
  await window.waitForLoadState('domcontentloaded')
  return { app, window, outputRoot, glossaryPath }
}
