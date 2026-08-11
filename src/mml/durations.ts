import type { MidiNote } from './types'

/** Internal unit: quarter note = 960 (same as MabiMML). */
export const QUARTER = 960
export const SIXTY_FOURTH = QUARTER / 16 // 60

export interface LengthPiece {
  /** Duration in internal units */
  units: number
  /** MML length token without L, e.g. "4", "8.", "16" */
  name: string
}

const LENGTH_TABLE: LengthPiece[] = (() => {
  const table: LengthPiece[] = []
  for (let i = 1; i <= 64; i++) {
    const plain = Math.round((QUARTER * 4) / i)
    const dotted = Math.round(plain * 1.5)
    table.push({ units: dotted, name: `${i}.` })
    table.push({ units: plain, name: `${i}` })
  }
  // Keep shortest name per unique unit value
  const best = new Map<number, LengthPiece>()
  for (const piece of table) {
    const prev = best.get(piece.units)
    if (!prev || piece.name.length < prev.name.length) {
      best.set(piece.units, piece)
    }
  }
  return [...best.values()]
})()

export function beatsToUnits(beats: number, { min = 0 }: { min?: number } = {}): number {
  const snapped = Math.round((beats * QUARTER) / SIXTY_FOURTH) * SIXTY_FOURTH
  return Math.max(min, snapped)
}

export function durationToUnits(beats: number): number {
  return beatsToUnits(beats, { min: SIXTY_FOURTH })
}

export function unitsToBeats(units: number): number {
  return units / QUARTER
}

/**
 * Snap each note's start AND end to the 64th grid (like MabiMML MIDI import).
 * Duration = end − start so notes stay aligned to the same grid.
 */
export function quantizeNotes(notes: MidiNote[]): MidiNote[] {
  return notes.map((n) => {
    const startU = beatsToUnits(n.start)
    const endU = Math.max(startU + SIXTY_FOURTH, beatsToUnits(n.start + n.duration))
    return {
      ...n,
      start: unitsToBeats(startU),
      duration: unitsToBeats(endU - startU),
    }
  })
}

/**
 * Monophonic cleanup: MIDI legato often overlaps consecutive notes slightly.
 * If we leave overlaps, the encoder plays them sequentially and every later
 * note drifts later ("lệch nhịp"). Truncate the earlier note to the next onset.
 */
export function resolveMonophonicOverlaps(notes: MidiNote[]): MidiNote[] {
  if (notes.length === 0) return []
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const out: MidiNote[] = []

  for (const note of sorted) {
    const next = { ...note }
    if (out.length > 0) {
      const prev = out[out.length - 1]
      const prevEnd = prev.start + prev.duration
      if (next.start < prevEnd - 1e-12) {
        if (next.start <= prev.start + 1e-12) {
          // Same onset on one voice — keep the one already chosen (higher if split favored high)
          continue
        }
        prev.duration = Math.max(unitsToBeats(SIXTY_FOURTH), next.start - prev.start)
      }
    }
    if (next.duration > 1e-12) out.push(next)
  }

  return out
}

/** Quantize + fix legato overlaps — call before encoding a monophonic part. */
export function prepareMonophonicNotes(notes: MidiNote[]): MidiNote[] {
  return resolveMonophonicOverlaps(quantizeNotes(notes))
}

/**
 * Split a duration into the fewest MML length tokens (tied with &).
 * Uses DP similar to MabiMML's getMinCharLengthWidth.
 */
export function splitDuration(units: number): LengthPiece[] {
  const amount = Math.round(units)
  if (amount <= 0) return []

  const INF = 1e9
  const dp = new Int32Array(amount + 1)
  const prev = new Int32Array(amount + 1)
  const last = new Int32Array(amount + 1)
  dp.fill(INF)
  prev.fill(-1)
  last.fill(-1)
  dp[0] = 0

  for (let j = 0; j < LENGTH_TABLE.length; j++) {
    const noteValue = LENGTH_TABLE[j].units
    const noteChars = LENGTH_TABLE[j].name.length + 1 // +1 for L or &
    for (let i = noteValue; i <= amount; i++) {
      const candidate = dp[i - noteValue] + noteChars
      if (candidate < dp[i]) {
        dp[i] = candidate
        prev[i] = i - noteValue
        last[i] = j
      }
    }
  }

  if (dp[amount] === INF) {
    // Fallback: chain 64ths
    const count = Math.max(1, Math.round(amount / SIXTY_FOURTH))
    return Array.from({ length: count }, () => ({ units: SIXTY_FOURTH, name: '64' }))
  }

  const result: LengthPiece[] = []
  let i = amount
  while (i > 0) {
    const j = last[i]
    result.push(LENGTH_TABLE[j])
    i = prev[i]
  }
  return result.reverse()
}
