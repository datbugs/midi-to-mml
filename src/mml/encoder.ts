import {
  beatsToUnits,
  durationToUnits,
  prepareMonophonicNotes,
  splitDuration,
  QUARTER,
} from './durations'
import type { EncodeOptions, MidiNote } from './types'

const NOTE_NAMES = ['c', 'c+', 'd', 'd+', 'e', 'f', 'f+', 'g', 'g+', 'a', 'a+', 'b'] as const

type Token =
  | { type: 'TEMPO'; tempo: number; start: number }
  | { type: 'NOTE'; pitch: number; octave: number; name: string; lengthName: string; units: number; volume: number; start: number; tied: boolean }
  | { type: 'REST'; lengthName: string; units: number; start: number }

function velocityToVolume(velocity: number): number {
  return Math.max(1, Math.min(15, Math.floor(velocity / 8)))
}

/** Keep pitch class, move into [min, max] by octaves (wiki: extreme octaves sound wrong). */
export function foldPitch(midi: number, min: number, max: number): number {
  if (max - min < 12) return Math.max(min, Math.min(max, midi))
  let p = midi
  while (p > max) p -= 12
  while (p < min) p += 12
  return p
}

export function applyPitchOptions(notes: MidiNote[], options: EncodeOptions): MidiNote[] {
  const transpose = options.transpose ?? 0
  const foldMin = options.foldMin ?? 36
  const foldMax = options.foldMax ?? 84
  return notes.map((n) => ({
    ...n,
    // Wiki: N only reliable to 96 (= MIDI 108 with Mabi MIDI−12 naming)
    pitch: Math.max(12, Math.min(108, foldPitch(n.pitch + transpose, foldMin, foldMax))),
  }))
}

function buildTokens(notes: MidiNote[], options: EncodeOptions): Token[] {
  // Notes must already be quantized + non-overlapping (see prepareMonophonicNotes).
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const tokens: Token[] = []

  if (options.bpm !== 120) {
    tokens.push({ type: 'TEMPO', tempo: Math.round(Math.min(255, Math.max(32, options.bpm))), start: 0 })
  }

  for (const note of sorted) {
    const start = beatsToUnits(note.start)
    const units = durationToUnits(note.duration)
    const pieces = splitDuration(units)
    const midiPitch = note.pitch
    // Mabinogi note number = MIDI − 12 (o4c = MIDI 60, N48; o7c = N84 per wiki ranges)
    // https://wiki.mabinogiworld.com/view/User:LexisMikaya/MML_101_Guide/Instrument_Ranges
    const mabiPitch = midiPitch - 12
    const octave = Math.floor(mabiPitch / 12)
    const name = NOTE_NAMES[((mabiPitch % 12) + 12) % 12]
    const volume = velocityToVolume(note.velocity)
    let offset = 0
    pieces.forEach((piece, idx) => {
      tokens.push({
        type: 'NOTE',
        pitch: mabiPitch,
        octave,
        name,
        lengthName: piece.name,
        units: piece.units,
        volume,
        start: start + offset,
        tied: idx > 0,
      })
      offset += piece.units
    })
  }

  tokens.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start
    if (a.type === 'TEMPO') return -1
    if (b.type === 'TEMPO') return 1
    return 0
  })

  // Insert rests for gaps
  const withRests: Token[] = []
  let cursor = 0
  for (const raw of tokens) {
    if (raw.type === 'TEMPO') {
      withRests.push(raw)
      continue
    }
    let token = raw
    const gap = token.start - cursor
    if (gap > 0) {
      for (const piece of splitDuration(gap)) {
        withRests.push({
          type: 'REST',
          lengthName: piece.name,
          units: piece.units,
          start: cursor,
        })
        cursor += piece.units
      }
    } else if (gap < 0 && token.type === 'NOTE') {
      // Safety: still overlapping somehow — pin note to cursor so later notes don't drift
      token = { ...token, start: cursor }
    }
    withRests.push(token)
    cursor = token.start + token.units
  }

  return withRests
}

/**
 * Greedy MML renderer with length/octave/volume state.
 * Shorter than full Dijkstra but produces valid Mabinogi MML.
 */
export function encodeNotesToMml(notes: MidiNote[], options: EncodeOptions): string {
  if (notes.length === 0) return ''

  const pitched = applyPitchOptions(notes, options)
  const tokens = buildTokens(prepareMonophonicNotes(pitched), options)
  let out = ''
  let implicitLen = '4'
  let implicitOct = 4
  let implicitVol = 8

  for (const token of tokens) {
    if (token.type === 'TEMPO') {
      out += `T${token.tempo}`
      continue
    }

    if (token.type === 'REST') {
      if (token.lengthName === implicitLen) {
        out += 'r'
      } else {
        // Prefer shorter of Lxxr vs rxx
        const withL = `L${token.lengthName}r`
        const withSuffix = `r${token.lengthName}`
        if (withL.length <= withSuffix.length) {
          out += withL
          implicitLen = token.lengthName
        } else {
          out += withSuffix
        }
      }
      continue
    }

    // NOTE
    let prefix = ''
    if (options.includeVolume && token.volume !== implicitVol) {
      prefix += `V${token.volume}`
      implicitVol = token.volume
    }

    let octaveStr = ''
    const octDiff = token.octave - implicitOct
    if (octDiff !== 0) {
      if (Math.abs(octDiff) > 2) {
        octaveStr = `o${token.octave}`
      } else {
        octaveStr = (octDiff > 0 ? '>' : '<').repeat(Math.abs(octDiff))
      }
      implicitOct = token.octave
    }

    const noteName = (token.tied ? '&' : '') + token.name
    const pitchForm = options.allowPitchNotation && !token.tied ? `N${token.pitch}` : null

    type Candidate = { text: string; nextLen: string }
    const candidates: Candidate[] = []

    if (token.lengthName === implicitLen) {
      candidates.push({ text: `${prefix}${octaveStr}${noteName}`, nextLen: implicitLen })
      if (pitchForm) candidates.push({ text: `${prefix}${pitchForm}`, nextLen: implicitLen })
    } else {
      candidates.push({ text: `${prefix}L${token.lengthName}${octaveStr}${noteName}`, nextLen: token.lengthName })
      candidates.push({ text: `${prefix}${octaveStr}${noteName}${token.lengthName}`, nextLen: implicitLen })
      if (pitchForm) {
        candidates.push({ text: `${prefix}L${token.lengthName}${pitchForm}`, nextLen: token.lengthName })
      }
    }

    candidates.sort((a, b) => a.text.length - b.text.length)
    out += candidates[0].text
    implicitLen = candidates[0].nextLen
  }

  return out
}

export function hasOverlappingNotes(notes: MidiNote[]): boolean {
  const sorted = [...notes].sort((a, b) => a.start - b.start)
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    if (b.start < a.start + a.duration - 1e-6) return true
  }
  return false
}

/** Keep highest pitch when notes overlap (melody-friendly monophonic extract). */
export function forceMonophonic(notes: MidiNote[], prefer: 'high' | 'low' = 'high'): MidiNote[] {
  if (notes.length === 0) return []
  const sorted = [...notes].sort((a, b) => a.start - b.start || (prefer === 'high' ? b.pitch - a.pitch : a.pitch - b.pitch))
  const result: MidiNote[] = []
  let busyUntil = -1

  for (const note of sorted) {
    if (note.start >= busyUntil - 1e-9) {
      result.push({ ...note })
      busyUntil = note.start + note.duration
    } else if (prefer === 'high' && note.pitch > (result[result.length - 1]?.pitch ?? -1) && note.start <= result[result.length - 1].start + 1e-9) {
      // replace simultaneous lower note at same onset
      const last = result[result.length - 1]
      if (Math.abs(note.start - last.start) < 1e-6) {
        result[result.length - 1] = { ...note }
        busyUntil = note.start + note.duration
      }
    }
  }
  return result
}

export function formatMabinogiClipboard(melody: string, harmony1: string, harmony2: string): string {
  return `MML@${melody},${harmony1},${harmony2};`
}

export function estimateBeatsFromUnits(units: number): number {
  return units / QUARTER
}
