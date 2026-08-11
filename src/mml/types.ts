export type PartRole = 'melody' | 'harmony1' | 'harmony2'

export interface MidiNote {
  pitch: number // MIDI note number 0-127
  start: number // beats (quarter notes)
  duration: number // beats
  velocity: number // 0-127
}

export interface MidiTrackInfo {
  id: number
  name: string
  channel: number
  instrument: string
  notes: MidiNote[]
  noteCount: number
  /** true if any notes overlap in time */
  polyphonic: boolean
}

export interface ParsedMidiSong {
  name: string
  bpm: number
  durationBeats: number
  tracks: MidiTrackInfo[]
}

export interface TrackAssignment {
  melody: number | null
  harmony1: number | null
  harmony2: number | null
}

export interface EncodeOptions {
  bpm: number
  /** Include volume commands from velocity */
  includeVolume: boolean
  /** Quantize to this MML divisor denominator (default 64) */
  quantize: number
  /** Prefer Nxx pitch notation when shorter */
  allowPitchNotation: boolean
  /**
   * Shift all pitches by this many semitones before encode.
   * MIDI piano often sits high; Mabinogi instruments get harsh above o5–o6
   * (see https://wiki.mabinogiworld.com/view/MML ).
   */
  transpose: number
  /**
   * Fold pitches into a playable window (MIDI), keeping pitch-class.
   * Default 36–84 ≈ o2–o6 in Mabinogi naming (MIDI−12).
   */
  foldMin: number
  foldMax: number
}

export interface EncodedPart {
  role: PartRole
  trackId: number | null
  trackName: string
  mml: string
  charCount: number
  noteCount: number
  hasPolyphony: boolean
}

export interface ConversionResult {
  parts: EncodedPart[]
  clipboard: string
  bpm: number
  /** Ghost Story / Thiện Nữ 2: max chars per track */
  charLimit: number
  /** Beats kept after melody-priority time cut (all parts share this window) */
  endBeats: number
  /** True if source was longer than the kept window or char limit */
  truncated: boolean
  rankHint: string
}

/** Per-track character cap for Ghost Story: Thiện Nữ 2 */
export const TRACK_CHAR_LIMIT = 3000

export const COMPOSE_RANKS: Array<{
  name: string
  melody: number
  harmony1: number
  harmony2: number
}> = [
  { name: '1', melody: 1200, harmony1: 800, harmony2: 500 },
  { name: '2', melody: 1150, harmony1: 700, harmony2: 400 },
  { name: '3', melody: 1100, harmony1: 600, harmony2: 350 },
  { name: '4', melody: 1050, harmony1: 550, harmony2: 300 },
  { name: '5', melody: 1000, harmony1: 500, harmony2: 250 },
  { name: '6', melody: 950, harmony1: 450, harmony2: 200 },
  { name: '7', melody: 900, harmony1: 400, harmony2: 200 },
  { name: '8', melody: 850, harmony1: 400, harmony2: 200 },
  { name: '9', melody: 800, harmony1: 350, harmony2: 200 },
  { name: 'A', melody: 750, harmony1: 300, harmony2: 200 },
  { name: 'B', melody: 700, harmony1: 300, harmony2: 200 },
  { name: 'C', melody: 650, harmony1: 250, harmony2: 200 },
  { name: 'D', melody: 600, harmony1: 250, harmony2: 150 },
  { name: 'E', melody: 500, harmony1: 200, harmony2: 100 },
  { name: 'F', melody: 400, harmony1: 200, harmony2: 100 },
  { name: 'Practice', melody: 200, harmony1: 100, harmony2: 0 },
]
