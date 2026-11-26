import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** A minimal but valid 16-bit PCM WAV, so Chromium can read a real duration. */
export function writeWav(path: string, seconds = 2, rate = 8000): void {
  const samples = Math.round(seconds * rate)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + samples * 2, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(samples * 2, 40)
  writeFileSync(path, Buffer.concat([header, Buffer.alloc(samples * 2)]))
}

export const TRANSCRIPT = `# Raw Meeting Transcript

**Date:** \`2026-11-26\`
**Duration:** \`00:12:30\`

---

[Yo] Cerramos el trimestre con tres clientes nuevos y una renovación pendiente.
[Participante 1] La renovación de Dynasub queda para la primera semana de enero.
[Yo] Perfecto, entonces la revisamos en la próxima sesión.
`

export const REPORT = `# Resumen ejecutivo

Se revisó el cierre del trimestre y la renovación pendiente.

# Decisiones

| Tema | Decisión | Estado |
|------|----------|--------|
| Dynasub | Renovar en enero | Pendiente |
| Clientes | Alta de tres cuentas | Hecho |
`

export const ANALYSIS = `# Análisis

La reunión duró doce minutos y no dejó acciones sin responsable.
`

export interface SeedOptions {
  /** The meeting with everything a folder can hold. */
  completeDir?: string
  /** A folder that only has the microphone track. */
  audioOnlyDir?: string
}

/** A loose file for the Transcribe screen; the fake engine never reads it. */
export const LOOSE_FILE = 'muestra.mp3'

export function seedLooseFile(outputRoot: string): string {
  const path = join(outputRoot, LOOSE_FILE)
  writeFileSync(path, Buffer.alloc(256), 'utf8')
  return path
}

/** Two meetings: one complete, one waiting to be transcribed. */
export function seedMeetings(outputRoot: string, options: SeedOptions = {}): void {
  const completeDir = join(outputRoot, options.completeDir ?? '20261126_091017')
  mkdirSync(completeDir, { recursive: true })
  writeFileSync(join(completeDir, 'transcript_raw.md'), TRANSCRIPT, 'utf8')
  writeFileSync(join(completeDir, 'meeting_report.md'), REPORT, 'utf8')
  writeFileSync(join(completeDir, 'meeting_analysis.md'), ANALYSIS, 'utf8')
  writeFileSync(join(completeDir, 'meeting_title.txt'), 'Cierre del trimestre\n', 'utf8')
  writeWav(join(completeDir, 'meeting_audio.wav'))

  const audioOnlyDir = join(outputRoot, options.audioOnlyDir ?? '20261125_080000')
  mkdirSync(audioOnlyDir, { recursive: true })
  writeWav(join(audioOnlyDir, 'microphone_raw.wav'))
}
