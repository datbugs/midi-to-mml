import { Midi } from '@tonejs/midi'
import { hasOverlappingNotes } from './encoder'
import type { MidiNote, MidiTrackInfo, ParsedMidiSong } from './types'

export async function parseMidiFile(file: File | ArrayBuffer, nameHint = 'song'): Promise<ParsedMidiSong> {
  const buffer = file instanceof File ? await file.arrayBuffer() : file
  const midi = new Midi(buffer)
  const ppq = midi.header.ppq || 480

  const tracks: MidiTrackInfo[] = []
  let id = 0

  for (const track of midi.tracks) {
    if (!track.notes.length) continue

    const notes: MidiNote[] = track.notes.map((n) => ({
      pitch: n.midi,
      start: n.ticks / ppq,
      duration: Math.max(n.durationTicks / ppq, 1 / 64),
      velocity: Math.round(n.velocity * 127),
    }))

    tracks.push({
      id: id++,
      name: track.name || `Track ${id}`,
      channel: track.channel,
      instrument: track.instrument?.name || 'Unknown',
      notes,
      noteCount: notes.length,
      polyphonic: hasOverlappingNotes(notes),
    })
  }

  const bpm = Math.round(midi.header.tempos[0]?.bpm || 120)
  const durationBeats = midi.durationTicks / ppq

  return {
    name: midi.name || (file instanceof File ? file.name.replace(/\.mid$/i, '') : nameHint),
    bpm,
    durationBeats,
    tracks,
  }
}

/** Auto-pick up to 3 tracks: most notes first. */
export function suggestTrackIds(tracks: MidiTrackInfo[], count = 3): number[] {
  return [...tracks]
    .sort((a, b) => b.noteCount - a.noteCount)
    .slice(0, count)
    .map((t) => t.id)
}
