import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { launchApp } from './launch'

/** The glossary screen writes a real file, so the test uses a throwaway one. */
test('el glosario edita, guarda y avisa de los cambios sin guardar', async () => {
  const { app, window, glossaryPath } = await launchApp()

  try {
    await expect(window.getByText('Motor listo')).toBeVisible({ timeout: 60_000 })
    await window.getByRole('navigation', { name: 'Secciones' }).getByRole('button', { name: 'Glosario' }).click()

    await expect(window.getByText('2 términos alimentan el prompt de Whisper')).toBeVisible()
    await expect(window.getByRole('textbox', { name: 'Término' }).first()).toHaveValue('Dynasub')
    await expect(window.getByRole('textbox', { name: 'Variantes' }).first()).toHaveValue('dina sub')

    const save = window.getByRole('button', { name: 'Guardar' })
    await expect(save).toBeDisabled()

    await window.getByRole('button', { name: 'Añadir término' }).click()

    // An empty row is not a change yet; filling it is.
    await expect(window.getByText('Guardado')).toBeVisible()
    const terms = window.getByRole('textbox', { name: 'Término' })
    await terms.nth(2).fill('Aquabim')
    await expect(window.getByText('Cambios sin guardar')).toBeVisible()
    await expect(save).toBeEnabled()

    await window.getByRole('textbox', { name: 'Variantes' }).nth(2).fill('agua bim, aquavim')
    await save.click()

    await expect(window.getByText('Guardado')).toBeVisible({ timeout: 20_000 })
    const written = readFileSync(glossaryPath, 'utf8')
    expect(written).toContain('Aquabim | agua bim, aquavim')
    expect(written).toContain('Dynasub | dina sub')

    // Deleting a term is unsaved work until it is saved again.
    await window.getByRole('button', { name: 'Eliminar OKR' }).click()
    await expect(window.getByText('Cambios sin guardar')).toBeVisible()
    await save.click()
    await expect(window.getByText('Guardado')).toBeVisible({ timeout: 20_000 })
    expect(readFileSync(glossaryPath, 'utf8')).not.toContain('OKR')
  } finally {
    await app.close()
  }
})

test('los ajustes muestran la configuración efectiva', async () => {
  const { app, window, outputRoot } = await launchApp()

  try {
    await expect(window.getByText('Motor listo')).toBeVisible({ timeout: 60_000 })
    await window.getByRole('navigation', { name: 'Secciones' }).getByRole('button', { name: 'Ajustes' }).click()

    await expect(window.getByRole('heading', { name: 'Motor de voz' })).toBeVisible()
    await expect(window.getByText('openrouter', { exact: true })).toBeVisible()
    await expect(window.getByText('Motor simulado (MEIK_FAKE)')).toBeVisible()

    // The effective output root is the one the engine was started with.
    await expect(window.getByText(outputRoot)).toBeVisible()
  } finally {
    await app.close()
  }
})
