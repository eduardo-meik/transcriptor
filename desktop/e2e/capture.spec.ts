import { expect, test } from '@playwright/test'
import { launchApp } from './launch'

/**
 * The capture screen against `--fake`: sources come from the engine, the meters
 * move, minimising shows the pill and a full session reaches a result.
 */
test('la captura elige fuentes, muestra niveles y termina en un resultado', async () => {
  const { app, window } = await launchApp()

  try {
    await expect(window.getByText('Motor listo')).toBeVisible({ timeout: 60_000 })
    await expect(window.getByText('LISTO PARA GRABAR')).toBeVisible()

    // The two source pickers are populated from the engine's device list.
    const sources = window.getByRole('combobox', { name: 'Audio de la reunión' })
    await expect(sources).toBeEnabled()
    await expect(sources.locator('option')).not.toHaveCount(0)
    await expect(window.getByRole('combobox', { name: 'Tu micrófono' })).toBeEnabled()

    const clock = window.getByRole('timer', { name: 'Tiempo de grabación' })
    await expect(clock).toHaveText('00:00:00')

    await window.getByRole('button', { name: 'Iniciar grabación' }).click()
    await expect(window.getByText('GRABANDO', { exact: true })).toBeVisible({ timeout: 30_000 })

    // The engine publishes at 4 Hz, so a couple of seconds is plenty for the
    // clock to move off zero and for the meters to leave the floor.
    await expect(clock).not.toHaveText('00:00:00', { timeout: 15_000 })
    await expect(window.getByRole('meter', { name: 'Audio de la reunión' })).toHaveAttribute(
      'aria-valuenow',
      /^-\d+$/,
    )
    await expect(window.getByRole('meter', { name: 'Tu micrófono' })).toHaveAttribute('aria-valuenow', /^-\d+$/)

    // Minimising during a capture brings up the always-on-top pill, and its
    // "Volver" button is what brings the main window back.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]!.minimize()
    })
    await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(2)

    const pill = app.windows()[1]!
    await expect(pill.getByText('Grabando', { exact: true })).toBeVisible()
    await expect(pill.getByRole('timer', { name: 'Tiempo de grabación' })).not.toHaveText('00:00:00')
    await pill.getByRole('button', { name: 'Volver' }).click()

    await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(1)
    await expect(clock).not.toHaveText('00:00:00')

    await window.getByRole('button', { name: 'Detener y procesar' }).click()

    const result = window.getByRole('heading', { name: 'Resultado de la reunión' })
    await expect(result).toBeVisible({ timeout: 120_000 })
    await expect(window.getByRole('button', { name: /Abrir carpeta/ }).first()).toBeEnabled()
  } finally {
    await app.close()
  }
})
