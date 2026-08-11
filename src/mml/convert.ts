import { encodeNotesToMml, forceMonophonic, formatMabinogiClipboard } from './encoder'
import { mergeTrackNotes, splitIntoVoices } from './polyphony'
import {
  TRACK_CHAR_LIMIT,
  type ConversionResult,
  type EncodeOptions,
  type EncodedPart,
  type MidiNote,
  type ParsedMidiSong,
  type PartRole,
  type TrackAssignment,
} from './types'

export type MonoMode = 'force-high' | 'force-low' | 'split-one' | 'merge-split'

const ROLES: PartRole[] = ['melody', 'harmony1', 'harmony2']

function notesEndBeat(notes: MidiNote[]): number {
  return notes.reduce((max, n) => Math.max(max, n.start + n.duration), 0)
}

/** Keep notes that start before endBeat; clip durations that overrun. */
export function clipNotesToEnd(notes: MidiNote[], endBeat: number): MidiNote[] {
  if (endBeat <= 0) return []
  return notes
    .filter((n) => n.start < endBeat - 1e-9)
    .map((n) => ({
      ...n,
      duration: Math.min(n.duration, endBeat - n.start),
    }))
    .filter((n) => n.duration > 1e-9)
}

function encodePartMml(notes: MidiNote[], options: EncodeOptions, withTempo: boolean): string {
  // Tempo only on melody — suppress Txx on harmony by encoding as if bpm=120
  const opts = withTempo ? options : { ...options, bpm: 120 }
  return encodeNotesToMml(notes, opts)
}

/** Largest endBeat whose encoded MML length is ≤ limit. */
function maxEndBeatUnderLimit(
  notes: MidiNote[],
  options: EncodeOptions,
  withTempo: boolean,
  limit: number,
): number {
  if (notes.length === 0) return 0
  const fullEnd = notesEndBeat(notes)
  const fullMml = encodePartMml(notes, options, withTempo)
  if (fullMml.length <= limit) return fullEnd

  let lo = 0
  let hi = fullEnd
  let best = 0
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2
    const mml = encodePartMml(clipNotesToEnd(notes, mid), options, withTempo)
    if (mml.length <= limit) {
      best = mid
      lo = mid
    } else {
      hi = mid
    }
  }
  return best
}

function prepareTrackNotes(
  song: ParsedMidiSong,
  trackId: number | null,
  mode: 'force-high' | 'force-low' | 'split',
): { notes: MidiNote[]; trackId: number | null; trackName: string; poly: boolean } {
  if (trackId === null || trackId === undefined) {
    return { notes: [], trackId: null, trackName: '(empty)', poly: false }
  }
  const track = song.tracks.find((t) => t.id === trackId)
  if (!track) {
    return { notes: [], trackId, trackName: '(missing)', poly: false }
  }

  let notes = track.notes
  const poly = track.polyphonic
  if (poly) {
    if (mode === 'force-low') notes = forceMonophonic(notes, 'low')
    else if (mode === 'force-high') notes = forceMonophonic(notes, 'high')
  }
  return { notes, trackId: track.id, trackName: track.name, poly }
}

function allFitAtEnd(
  roleNotes: MidiNote[][],
  options: EncodeOptions,
  endBeat: number,
  limit: number,
): boolean {
  return roleNotes.every((notes, i) => {
    if (notes.length === 0) return true
    const mml = encodePartMml(clipNotesToEnd(notes, endBeat), options, i === 0)
    return mml.length <= limit
  })
}

/**
 * Melody decides the time window (as long as possible under char limit).
 * H1/H2 are clipped to that same end time. If they still overflow the limit,
 * the shared window shrinks so all 3 tracks stay in sync and ≤ limit.
 */
function resolveSharedEndBeat(
  roleNotes: MidiNote[][],
  options: EncodeOptions,
  limit: number,
): number {
  const melodyNotes = roleNotes[0]
  const sourceEnd = Math.max(...roleNotes.map(notesEndBeat), 0)
  if (sourceEnd <= 0) return 0

  // 1) Maximize melody duration under the char cap
  let endBeat = maxEndBeatUnderLimit(melodyNotes, options, true, limit)
  if (melodyNotes.length === 0) {
    // No melody: still try to fit harmonies under the same shared window
    endBeat = sourceEnd
  }

  // 2) If any harmony overflows at that time, shrink shared window so all stay in sync
  if (!allFitAtEnd(roleNotes, options, endBeat, limit)) {
    let lo = 0
    let hi = endBeat
    let best = 0
    for (let i = 0; i < 48; i++) {
      const mid = (lo + hi) / 2
      if (allFitAtEnd(roleNotes, options, mid, limit)) {
        best = mid
        lo = mid
      } else {
        hi = mid
      }
    }
    endBeat = best
  }

  return endBeat
}

function hintLimit(parts: EncodedPart[], truncated: boolean, endBeats: number, limit: number): string {
  const over = parts.some((p) => p.charCount > limit)
  if (over) return `Vượt ${limit}/track`
  if (truncated) return `Cắt theo Melody · ${endBeats.toFixed(1)} beats · ≤${limit}/track`
  return `OK · ≤${limit} ký tự/track`
}

export function convertSong(
  song: ParsedMidiSong,
  assignment: TrackAssignment,
  options: Partial<EncodeOptions> & {
    monophonicMode?: 'force-high' | 'force-low' | 'split'
    charLimit?: number
  } = {},
): ConversionResult {
  const encodeOpts: EncodeOptions = {
    bpm: options.bpm ?? song.bpm,
    includeVolume: options.includeVolume ?? true,
    quantize: options.quantize ?? 64,
    allowPitchNotation: options.allowPitchNotation ?? true,
    transpose: options.transpose ?? 0,
    foldMin: options.foldMin ?? 36,
    foldMax: options.foldMax ?? 84,
  }
  const mode = options.monophonicMode ?? 'force-high'
  const charLimit = options.charLimit ?? TRACK_CHAR_LIMIT

  const prepared = ROLES.map((role) => prepareTrackNotes(song, assignment[role], mode))
  const roleNotes = prepared.map((p) => p.notes)
  const sourceEnd = Math.max(...roleNotes.map(notesEndBeat), 0)
  const endBeats = resolveSharedEndBeat(roleNotes, encodeOpts, charLimit)
  const truncated = sourceEnd > endBeats + 1e-6

  const parts: EncodedPart[] = prepared.map((prep, i) => {
    const role = ROLES[i]
    const clipped = clipNotesToEnd(prep.notes, endBeats)
    const mml = encodePartMml(clipped, encodeOpts, i === 0)
    return {
      role,
      trackId: prep.trackId,
      trackName: prep.trackName,
      mml,
      charCount: mml.length,
      noteCount: clipped.length,
      hasPolyphony: prep.poly && mode === 'split',
    }
  })

  // Safety: hard-cap (should already fit)
  for (const part of parts) {
    if (part.mml.length > charLimit) {
      part.mml = part.mml.slice(0, charLimit)
      part.charCount = part.mml.length
    }
  }

  return {
    parts,
    clipboard: formatMabinogiClipboard(parts[0].mml, parts[1].mml, parts[2].mml),
    bpm: encodeOpts.bpm,
    charLimit,
    endBeats,
    truncated,
    rankHint: hintLimit(parts, truncated, endBeats, charLimit),
  }
}

function voicesToResult(
  song: ParsedMidiSong,
  voices: MidiNote[][],
  label: string,
  options: Partial<EncodeOptions> & { charLimit?: number } = {},
): ConversionResult {
  const labels = ['Melody', 'Harmony 1', 'Harmony 2']
  const synthetic: ParsedMidiSong = {
    ...song,
    tracks: voices.map((notes, i) => ({
      id: i,
      name: `${label} · ${labels[i]}`,
      channel: 0,
      instrument: 'split',
      notes,
      noteCount: notes.length,
      polyphonic: false,
    })),
  }

  return convertSong(
    synthetic,
    { melody: 0, harmony1: 1, harmony2: 2 },
    { ...options, monophonicMode: 'force-high' },
  )
}

/**
 * When a single MIDI track is polyphonic, expand into 3 voice tracks
 * and assign them to melody / harmony1 / harmony2 automatically.
 */
export function convertPolyphonicTrack(
  song: ParsedMidiSong,
  trackId: number,
  options: Partial<EncodeOptions> & { charLimit?: number } = {},
): ConversionResult {
  const track = song.tracks.find((t) => t.id === trackId)
  if (!track) {
    return convertSong(song, { melody: null, harmony1: null, harmony2: null }, options)
  }

  return voicesToResult(song, splitIntoVoices(track.notes, 3), track.name, options)
}

/**
 * Merge assigned MIDI tracks (melody + H1 + H2 sources), then split into
 * 3 monophonic voices so both melody line and harmony notes are kept.
 * Falls back to all non-empty tracks if assignment is empty.
 */
export function convertMergeSplit(
  song: ParsedMidiSong,
  assignment: TrackAssignment,
  options: Partial<EncodeOptions> & { charLimit?: number } = {},
): ConversionResult {
  const ids = [assignment.melody, assignment.harmony1, assignment.harmony2].filter(
    (id): id is number => id !== null && id !== undefined,
  )
  const sourceIds = ids.length > 0 ? ids : song.tracks.map((t) => t.id)
  const uniqueIds = [...new Set(sourceIds)]
  const lists = uniqueIds
    .map((id) => song.tracks.find((t) => t.id === id)?.notes ?? [])
    .filter((n) => n.length > 0)

  if (lists.length === 0) {
    return convertSong(song, { melody: null, harmony1: null, harmony2: null }, options)
  }

  // One MIDI track (typical piano roll): split chords → Melody / H1 / H2
  if (uniqueIds.length === 1) {
    return convertPolyphonicTrack(song, uniqueIds[0], options)
  }

  // Separate tracks already monophonic → keep role mapping
  const anyPoly = uniqueIds.some((id) => song.tracks.find((t) => t.id === id)?.polyphonic)
  if (!anyPoly) {
    return convertSong(song, assignment, { ...options, monophonicMode: 'force-high' })
  }

  // Mixed / poly tracks: merge then split so harmony notes are not dropped
  const merged = mergeTrackNotes(lists)
  const names = uniqueIds
    .map((id) => song.tracks.find((t) => t.id === id)?.name)
    .filter(Boolean)
    .join(' + ')
  return voicesToResult(song, splitIntoVoices(merged, 3), names || 'merged', options)
}
