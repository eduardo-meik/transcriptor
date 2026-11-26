import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/**
 * Phase 3 smoke test: the window loads, the preload surface exists, and the
 * renderer can drive `meik_daemon.py` through main and back. Runs against
 * `--fake`, so no GPU, microphone or API key is involved.
 */
test('la ventana arranca, habla con el motor y se cierra', async () => {
  const app = await electron.launch({
    args: [resolve(__dirname, '..')],
    env: {
      ...process.env,
      MEIK_FAKE: '1',
      MEIK_LOG_DIR: mkdtempSync(join(tmpdir(), 'quique-e2e-logs-')),
      MEIK_OUTPUT_ROOT: mkdtempSync(join(tmpdir(), 'quique-e2e-out-')),
    },
  })

  try {
    const window = await app.firstWindow()
    await expect(window).toHaveTitle('Quique')

    await expect(window.getByText('Quique', { exact: true })).toBeVisible()
    await expect(window.getByText(/Motor listo/)).toBeVisible({ timeout: 60_000 })

    // The preload exposes the typed surface, not ipcRenderer.
    const surface = await window.evaluate(() => ({
      send: typeof window.meik?.engine?.send,
      hasIpcRenderer: 'ipcRenderer' in (window as unknown as Record<string, unknown>),
      hasRequire: 'require' in (window as unknown as Record<string, unknown>),
    }))
    expect(surface.send).toBe('function')
    expect(surface.hasIpcRenderer).toBe(false)
    expect(surface.hasRequire).toBe(false)

    // Renderer -> preload -> main -> daemon -> back.
    await window.getByRole('button', { name: 'Dispositivos' }).click()
    await expect(window.getByText('Altavoces (fake)')).toBeVisible()

    await window.getByRole('button', { name: 'Ajustes' }).click()
    await expect(window.getByText('openrouter', { exact: true })).toBeVisible()

    await window.getByRole('button', { name: 'Pedir estado' }).click()
    await expect(window.getByText('idle', { exact: true })).toBeVisible()
  } finally {
    await app.close()
  }
})
