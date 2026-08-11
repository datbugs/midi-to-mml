import { prepareMonophonicNotes, quantizeNotes } from './durations'
import type { MidiNote } from './types'

/**
 * Split overlapping notes into up to `maxVoices` monophonic voices.
 * Like MabiMML "Favor High Notes": process left→right, high→low;
 * each note goes to the first free voice (0 = Melody, 1 = H1, 2 = H2).
 * If all busy, steal the voice whose last pitch is closest and truncate it.
 */
export function splitIntoVoices(notes: MidiNote[], maxVoices = 3): MidiNote[][] {
  if (notes.length === 0) return Array.from({ length: maxVoices }, () => [])

  // Quantize first so voice busy-times share the same 64th grid as the encoder
  const quantized = quantizeNotes(notes)
  const sorted = [...quantized].sort((a, b) => a.start - b.start || b.pitch - a.pitch)
  const voices: MidiNote[][] = Array.from({ length: maxVoices }, () => [])
  const busyUntil = new Array(maxVoices).fill(0)
  const lastPitch = new Array(maxVoices).fill(60)

  for (const note of sorted) {
    let assigned = -1
    for (let v = 0; v < maxVoices; v++) {
      if (note.start >= busyUntil[v] - 1e-9) {
        assigned = v
        break
      }
    }

    if (assigned === -1) {
      let best = 0
      let bestScore = Infinity
      for (let v = 0; v < maxVoices; v++) {
        const score = Math.abs(lastPitch[v] - note.pitch) + (busyUntil[v] - note.start) * 0.01
        if (score < bestScore) {
          bestScore = score
          best = v
        }
      }
      assigned = best
    }

    // Always truncate previous note on this voice if it overruns (MIDI legato / steal)
    const prev = voices[assigned][voices[assigned].length - 1]
    if (prev && note.start < prev.start + prev.duration - 1e-12) {
      if (note.start <= prev.start + 1e-12) {
        // Same onset — replace with higher pitch (sorted high-first, so skip)
        continue
      }
      prev.duration = Math.max(1 / 64, note.start - prev.start)
    }

    voices[assigned].push({ ...note })
    busyUntil[assigned] = note.start + note.duration
    lastPitch[assigned] = note.pitch
  }

  return voices.map((v) => prepareMonophonicNotes(v))
}

/** Merge notes from several tracks into one list (for voice split). */
export function mergeTrackNotes(noteLists: MidiNote[][]): MidiNote[] {
  const out: MidiNote[] = []
  for (const list of noteLists) {
    for (const n of list) out.push({ ...n })
  }
  return out
}
