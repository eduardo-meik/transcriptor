import { expect, test } from '@playwright/test'
import { launchApp } from './launch'
import { seedMeetings } from './seed'

/**
 * The library against a seeded output root: list, detail tabs, markdown, audio
 * over `meik-audio://`, rename, transcribe and the Ctrl+K palette.
 */
test('la biblioteca lista, lee, reproduce y renombra reuniones', async () => {
  const { app, window } = await launchApp({ seed: seedMeetings })

  try {
    await expect(window.getByText('Motor listo')).toBeVisible({ timeout: 60_000 })
    await window.getByRole('button', { name: 'Reuniones' }).click()

    // Both folders are listed; the one without a transcript says so.
    await expect(window.getByText('2 reuniones')).toBeVisible({ timeout: 30_000 })
    await expect(window.getByRole('button', { name: /Cierre del trimestre/ })).toBeVisible()
    await expect(window.getByRole('button', { name: /20261125_080000/ })).toBeVisible()

    await window.getByRole('button', { name: /Cierre del trimestre/ }).click()
    await expect(window.getByRole('heading', { name: 'Cierre del trimestre', level: 2 })).toBeVisible()

    // The tabs come from the flags the engine reports.
    const tabs = window.getByRole('tablist', { name: 'Documentos de la reunión' })
    await expect(tabs.getByRole('tab')).toHaveText(['Transcripción', 'Informe', 'Análisis'])
    await expect(window.getByText('Cerramos el trimestre con tres clientes nuevos')).toBeVisible()

    // The report renders as GFM: heading, paragraph and a real table.
    await tabs.getByRole('tab', { name: 'Informe' }).click()
    await expect(window.getByRole('heading', { name: 'Resumen ejecutivo' })).toBeVisible()
    await expect(window.getByRole('cell', { name: 'Dynasub' })).toBeVisible()

    // Audio arrives over meik-audio://, so a real duration means the main
    // process served the file and its range handling did not break the header.
    await expect(window.getByRole('button', { name: 'Reproducir audio' })).toBeEnabled()
    await expect(window.getByText(/00:00:02$/)).toBeVisible({ timeout: 20_000 })

    // Rename rewrites the title file and the list follows.
    await window.getByRole('button', { name: 'Renombrar' }).click()
    const field = window.getByRole('textbox', { name: 'Nombre' })
    await field.fill('Cierre Q4')
    await window.getByRole('button', { name: 'Guardar' }).click()
    await expect(window.getByRole('button', { name: /Cierre Q4/ })).toBeVisible({ timeout: 20_000 })
    await expect(window.getByRole('heading', { name: 'Cierre Q4', level: 2 })).toBeVisible()

    // The folder with audio only offers the transcription instead of tabs.
    await window.getByRole('button', { name: /20261125_080000/ }).click()
    await expect(window.getByRole('heading', { name: '20261125_080000', level: 2 })).toBeVisible()
    await expect(window.getByText('Esta reunión solo tiene audio')).toBeVisible()

    await window.getByRole('button', { name: 'Transcribir audio' }).click()
    await window.getByRole('dialog').getByRole('button', { name: 'Transcribir' }).click()
    await expect(window.getByRole('tablist', { name: 'Documentos de la reunión' })).toBeVisible({ timeout: 60_000 })
    await expect(window.getByRole('heading', { name: 'Raw Meeting Transcript' })).toBeVisible({ timeout: 20_000 })

    // Ctrl+K finds a word that only appears inside a transcript.
    await window.keyboard.press('Control+K')
    const search = window.getByRole('combobox', { name: 'Buscar' })
    await search.fill('Dynasub')
    const hit = window.getByRole('option', { name: /Cierre Q4/ })
    await expect(hit).toBeVisible({ timeout: 20_000 })
    await expect(hit).toContainText('Dynasub')
    await window.keyboard.press('Enter')
    await expect(window.getByRole('heading', { name: 'Cierre Q4', level: 2 })).toBeVisible()
  } finally {
    await app.close()
  }
})
