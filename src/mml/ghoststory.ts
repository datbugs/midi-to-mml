/**
 * Ghost Story Piano convert — ported from ~/Documents/GhostStory-Piano/midi_to_ghoststory.py
 * (MabiIcco / 3MLE-style): TPQN=96 · lưới 1/64 · A=mono cao · B/C=voice hòa âm/bass.
 */

import { formatMabinogiClipboard } from './encoder'
import {
  TRACK_CHAR_LIMIT,
  type ConversionResult,
  type EncodedPart,
  type MidiNote,
  type ParsedMidiSong,
  type PartRole,
  type TrackAssignment,
} from './types'

/** MabiIcco MMLTickTable.TPQN */
export const TPQN = 96
/** 1/64 = TPQN*4/64 = 6 */
export const MIN_TICK = 6
const GRID = MIN_TICK

const NOTE_NAMES = ['c', 'c+', 'd', 'd+', 'e', 'f', 'f+', 'g', 'g+', 'a', 'a+', 'b'] as const

const LEN_PREFER: Array<{ n: number; dotted: boolean }> = [
  { n: 1, dotted: false },
  { n: 2, dotted: true },
  { n: 2, dotted: false },
  { n: 4, dotted: true },
  { n: 4, dotted: false },
  { n: 8, dotted: true },
  { n: 8, dotted: false },
  { n: 16, dotted: true },
  { n: 16, dotted: false },
  { n: 32, dotted: true },
  { n: 32, dotted: false },
  { n: 64, dotted: true },
  { n: 64, dotted: false },
]

export interface GsNote {
  start: number
  dur: number
  end: number
  note: number
  vel: number
}

function lenTicks(n: number, dotted = false): number {
  const t = (TPQN * 4) / n
  return dotted ? t + t / 2 : t
}

function quantize(tick: number, grid = GRID): number {
  return Math.round(tick / grid) * grid
}

/** Beats (quarter notes) → MML ticks (TPQN=96), snap MIN_TICK. */
export function beatsToTicks(beats: number): number {
  const value = Math.floor(beats * TPQN + MIN_TICK / 2)
  return Math.max(0, value - (value % MIN_TICK))
}

export function midiNotesToGs(notes: MidiNote[], transpose = 0): GsNote[] {
  const out: GsNote[] = []
  for (const n of notes) {
    const pitch = n.pitch + transpose
    if (pitch < 24 || pitch > 96) continue
    const start = beatsToTicks(n.start)
    const end = Math.max(start + MIN_TICK, beatsToTicks(n.start + n.duration))
    out.push({
      start,
      dur: end - start,
      end,
      note: pitch,
      vel: Math.max(1, Math.min(15, Math.floor(n.velocity / 8))),
    })
  }
  out.sort((a, b) => a.start - b.start || a.note - b.note)
  return out
}

function overlaps(a: GsNote, b: GsNote): boolean {
  return a.start < b.end && b.start < a.end
}

/**
 * Tách nốt chồng → nhiều voice mono (greedy first-fit — MabiIcco createMMLEventList).
 */
export function splitVoices(notes: GsNote[]): GsNote[][] {
  const voices: GsNote[][] = []
  for (const note of notes) {
    if (note.note < 24 || note.note > 96) continue
    let placed = false
    for (const voice of voices) {
      if (voice.some((existing) => overlaps(note, existing))) continue
      for (const prev of voice) {
        if (prev.start <= note.start && note.start < prev.end) {
          prev.dur = note.start - prev.start
          prev.end = note.start
        }
      }
      const kept = voice.filter((n) => n.dur >= MIN_TICK)
      voice.length = 0
      voice.push(...kept, { ...note })
      voice.sort((a, b) => a.start - b.start)
      placed = true
      break
    }
    if (!placed) voices.push([{ ...note }])
  }
  return voices
}

/** Track A: cùng lúc nhiều nốt → giữ nốt cao nhất (giai điệu). */
export function toMonoMelody(notes: GsNote[]): GsNote[] {
  const byStart = new Map<number, GsNote[]>()
  for (const n of notes) {
    if (n.note < 24 || n.note > 96) continue
    const list = byStart.get(n.start) ?? []
    list.push(n)
    byStart.set(n.start, list)
  }
  const mono: GsNote[] = []
  for (const start of [...byStart.keys()].sort((a, b) => a - b)) {
    const group = byStart.get(start)!
    const best = group.reduce((a, b) => (b.note > a.note || (b.note === a.note && b.vel > a.vel) ? b : a))
    mono.push({ ...best })
  }
  for (let i = 0; i < mono.length - 1; i++) {
    if (mono[i].end > mono[i + 1].start) {
      mono[i].end = mono[i + 1].start
      mono[i].dur = Math.max(MIN_TICK, mono[i].end - mono[i].start)
    }
  }
  return mono.filter((n) => n.dur >= MIN_TICK)
}

/** Lấy tối đa 3 voice (ưu tiên nhiều nốt + span dài), sort cao → thấp. */
export function pickThreeVoices(voices: GsNote[][]): GsNote[][] {
  if (voices.length === 0) return []

  const score = (v: GsNote[]): [number, number, number] => {
    if (!v.length) return [0, 0, 0]
    const span = Math.max(...v.map((n) => n.end)) - Math.min(...v.map((n) => n.start))
    const avg = v.reduce((s, n) => s + n.note, 0) / v.length
    return [v.length, span, avg]
  }

  const ranked = [...voices].sort((a, b) => {
    const sa = score(a)
    const sb = score(b)
    return sb[0] - sa[0] || sb[1] - sa[1] || sb[2] - sa[2]
  }).slice(0, 3)

  ranked.sort((a, b) => {
    const avgA = a.reduce((s, n) => s + n.note, 0) / a.length
    const avgB = b.reduce((s, n) => s + n.note, 0) / b.length
    return avgB - avgA
  })
  return ranked
}

function ticksToMmlParts(ticks: number): string[] {
  let rem = ticks
  const parts: string[] = []
  const wholeDot = lenTicks(1, true)
  const whole = lenTicks(1, false)
  while (rem > whole * 2) {
    parts.push('1.')
    rem -= wholeDot
  }
  while (rem > 0) {
    let best: { t: number; tok: string } | null = null
    for (const { n, dotted } of LEN_PREFER) {
      const t = lenTicks(n, dotted)
      if (t <= rem) {
        best = { t, tok: dotted ? `${n}.` : String(n) }
        break
      }
    }
    if (!best) break
    parts.push(best.tok)
    rem -= best.t
  }
  return parts
}

function singleLenToken(ticks: number): string | null {
  for (const { n, dotted } of LEN_PREFER) {
    if (lenTicks(n, dotted) === ticks) return dotted ? `${n}.` : String(n)
  }
  return null
}

function emitLength(
  name: string,
  ticks: number,
  tie: boolean,
  defaultL: string | null,
): string {
  const parts = ticksToMmlParts(ticks)
  if (!parts.length) return ''
  if (tie && parts.length === 1 && defaultL !== null && parts[0] === defaultL && name !== 'r') {
    return name
  }
  if (tie && parts.length > 1) {
    return parts.map((p) => name + p).join('&')
  }
  if (tie) return name + parts[0]
  if (parts.length === 1 && defaultL !== null && parts[0] === defaultL) return name
  return parts.map((p) => name + p).join('')
}

function noteOct(midi: number): { name: string; oct: number } {
  const p = Math.max(24, Math.min(96, midi))
  return { name: NOTE_NAMES[p % 12], oct: Math.floor(p / 12) - 1 }
}

/**
 * Encode 1 voice mono → MML Ghost Story (lưới 1/64 + l mặc định).
 * Format: t{bpm}v{vol}o{oct}… — giống track_*.ghost.txt
 */
export function encodeVoice(
  notes: GsNote[],
  bpm: number,
  vol: number,
  limit: number,
): { mml: string; truncated: boolean; endTick: number } {
  if (!notes.length) return { mml: '', truncated: false, endTick: 0 }

  const qnotes: GsNote[] = []
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    const start = quantize(n.start)
    const end = Math.max(start + GRID, quantize(n.start + n.dur))
    if (qnotes.length && qnotes[qnotes.length - 1].note === n.note && qnotes[qnotes.length - 1].end >= start) {
      qnotes[qnotes.length - 1].end = Math.max(qnotes[qnotes.length - 1].end, end)
      qnotes[qnotes.length - 1].dur = qnotes[qnotes.length - 1].end - qnotes[qnotes.length - 1].start
      continue
    }
    if (qnotes.length && start < qnotes[qnotes.length - 1].end && qnotes[qnotes.length - 1].note !== n.note) {
      qnotes[qnotes.length - 1].end = start
      qnotes[qnotes.length - 1].dur = start - qnotes[qnotes.length - 1].start
      if (qnotes[qnotes.length - 1].dur < GRID) qnotes.pop()
    }
    qnotes.push({ start, end, dur: end - start, note: n.note, vel: n.vel })
  }
  const cleaned = qnotes.filter((n) => n.dur >= GRID)
  if (!cleaned.length) return { mml: '', truncated: false, endTick: 0 }

  const startOct = noteOct(cleaned[0].note).oct
  let out = `t${Math.round(Math.min(255, Math.max(32, bpm)))}v${vol}o${startOct}`
  let curOct = startOct
  let cursor = 0
  let defaultL: string | null = null
  let truncated = false
  let endTick = 0

  const countSameDur = (fromI: number, dur: number): number => {
    let cnt = 0
    let prevEnd = cleaned[fromI].start
    for (let j = fromI; j < cleaned.length; j++) {
      const gap = cleaned[j].start - prevEnd
      if (gap > GRID) break
      if (cleaned[j].dur !== dur) break
      cnt++
      prevEnd = cleaned[j].end
    }
    return cnt
  }

  for (let i = 0; i < cleaned.length; i++) {
    const n = cleaned[i]
    let chunk = ''
    const gap = n.start - cursor
    if (gap >= GRID) chunk += emitLength('r', gap, false, defaultL)

    const { name, oct } = noteOct(n.note)
    while (curOct < oct) {
      chunk += '>'
      curOct++
    }
    while (curOct > oct) {
      chunk += '<'
      curOct--
    }

    const tok = singleLenToken(n.dur)
    if (tok && countSameDur(i, n.dur) >= 3 && defaultL !== tok) {
      chunk += `l${tok}`
      defaultL = tok
      chunk += name
    } else {
      chunk += emitLength(name, n.dur, true, defaultL)
    }

    if (out.length + chunk.length >= limit) {
      truncated = true
      break
    }
    out += chunk
    cursor = Math.max(cursor, n.end)
    endTick = cursor
  }

  return { mml: out, truncated, endTick }
}

/** Convert Ghost Story lowercase `t` header → `T` for MML@ clipboard. */
export function ghostToClipboardPart(code: string): string {
  if (!code) return ''
  return code.startsWith('t') ? `T${code.slice(1)}` : code
}

function collectSourceNotes(
  song: ParsedMidiSong,
  assignment: TrackAssignment,
): { notes: MidiNote[]; label: string } {
  const ids = [assignment.melody, assignment.harmony1, assignment.harmony2].filter(
    (id): id is number => id !== null && id !== undefined,
  )
  const sourceIds = ids.length > 0 ? ids : song.tracks.map((t) => t.id)
  const uniqueIds = [...new Set(sourceIds)]
  const notes: MidiNote[] = []
  const names: string[] = []
  for (const id of uniqueIds) {
    const track = song.tracks.find((t) => t.id === id)
    if (!track?.notes.length) continue
    names.push(track.name)
    for (const n of track.notes) notes.push({ ...n })
  }
  return { notes, label: names.join(' + ') || song.name }
}

export interface GhostConvertOptions {
  bpm?: number
  vol?: number
  charLimit?: number
  transpose?: number
  /** If true, put tempo on each part (Ghost Story gop_ABC style). Default true. */
  tempoPerPart?: boolean
}

/**
 * Default Ghost Story pipeline (ổn định như GhostStory-Piano):
 *   A = mono melody (nốt cao mỗi onset)
 *   B / C = voice 2 / 3 từ first-fit split
 *   Encode lưới 1/64 · v cố định · octave = MIDI//12−1 · ≤3000 ký tự/track
 */
export function convertGhostStory(
  song: ParsedMidiSong,
  assignment: TrackAssignment = { melody: null, harmony1: null, harmony2: null },
  options: GhostConvertOptions = {},
): ConversionResult {
  const bpm = options.bpm ?? song.bpm
  const vol = options.vol ?? 15
  const charLimit = options.charLimit ?? TRACK_CHAR_LIMIT
  const transpose = options.transpose ?? 0

  const { notes: raw, label } = collectSourceNotes(song, assignment)
  const gsNotes = midiNotesToGs(raw, transpose)
  const voices = gsNotes.length ? splitVoices(gsNotes) : []
  const ranked = pickThreeVoices(voices)
  const monoNotes = toMonoMelody(gsNotes)

  const trackNotes: GsNote[][] = [
    monoNotes,
    ranked[1] ?? [],
    ranked[2] ?? [],
  ]

  const roles: PartRole[] = ['melody', 'harmony1', 'harmony2']
  const labels = [
    `${label} · A giai điệu`,
    `${label} · B hòa âm`,
    `${label} · C bass`,
  ]

  const parts: EncodedPart[] = []
  const codes: string[] = []
  let anyTruncated = false
  let maxEndTick = 0

  for (let i = 0; i < 3; i++) {
    const ns = trackNotes[i]
    const { mml, truncated, endTick } = encodeVoice(ns, bpm, vol, charLimit)
    if (truncated) anyTruncated = true
    maxEndTick = Math.max(maxEndTick, endTick)
    codes.push(mml)
    parts.push({
      role: roles[i],
      trackId: i,
      trackName: labels[i],
      mml,
      charCount: mml.length,
      noteCount: ns.length,
      hasPolyphony: voices.length > 1,
    })
  }

  const clipboardParts = codes.map(ghostToClipboardPart)
  // Keep empty slots so MML@ always has 3 commas sections
  while (clipboardParts.length < 3) clipboardParts.push('')

  const endBeats = maxEndTick / TPQN
  const sourceEnd = gsNotes.length
    ? Math.max(...gsNotes.map((n) => n.end)) / TPQN
    : 0
  const truncated = anyTruncated || sourceEnd > endBeats + 1e-6

  const over = parts.some((p) => p.charCount >= charLimit)
  const rankHint = over
    ? `Cắt ${charLimit}/track (GhostStory-Piano)`
    : truncated
      ? `Cắt theo giới hạn · ${endBeats.toFixed(1)} beats · ≤${charLimit}/track`
      : `OK · GhostStory-Piano · ≤${charLimit}/track`

  return {
    parts,
    clipboard: formatMabinogiClipboard(clipboardParts[0], clipboardParts[1], clipboardParts[2]),
    bpm,
    charLimit,
    endBeats,
    truncated,
    rankHint,
  }
}
