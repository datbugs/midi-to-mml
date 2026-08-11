import './style.css'
import {
  TRACK_CHAR_LIMIT,
  convertMergeSplit,
  convertPolyphonicTrack,
  convertSong,
  parseMidiFile,
  suggestTrackIds,
  type ConversionResult,
  type ParsedMidiSong,
  type PartRole,
  type TrackAssignment,
} from './mml'

type MonoMode = 'force-high' | 'force-low' | 'split-one' | 'merge-split'

const app = document.querySelector<HTMLDivElement>('#app')!

let song: ParsedMidiSong | null = null
let assignment: TrackAssignment = { melody: null, harmony1: null, harmony2: null }
let result: ConversionResult | null = null
let includeVolume = true
/** Default: keep melody + harmony by splitting into 3 voices */
let monoMode: MonoMode = 'merge-split'
let bpmOverride: number | null = null
/** 0 = keep MIDI pitch; use −12/−24 if notes sound too high on Mabi instruments */
let transpose = 0

const ROLE_LABEL: Record<PartRole, string> = {
  melody: 'Melody',
  harmony1: 'Harmony 1',
  harmony2: 'Harmony 2',
}

function toast(msg: string) {
  let el = document.querySelector<HTMLDivElement>('.toast')
  if (!el) {
    el = document.createElement('div')
    el.className = 'toast'
    document.body.appendChild(el)
  }
  el.textContent = msg
  el.classList.add('show')
  window.setTimeout(() => el?.classList.remove('show'), 1800)
}

function currentAssignmentFromSelects(): TrackAssignment {
  const next: TrackAssignment = { melody: null, harmony1: null, harmony2: null }
  document.querySelectorAll<HTMLSelectElement>('select.role-select').forEach((sel) => {
    const trackId = Number(sel.dataset.trackId)
    const role = sel.value as PartRole | ''
    if (role === 'melody' || role === 'harmony1' || role === 'harmony2') {
      next[role] = trackId
    }
  })
  return next
}

function autoAssign() {
  if (!song) return
  const ids = suggestTrackIds(song.tracks, 3)
  assignment = {
    melody: ids[0] ?? null,
    harmony1: ids[1] ?? null,
    harmony2: ids[2] ?? null,
  }
}

function runConvert(opts: { syncFromSelects?: boolean } = {}) {
  if (!song) return
  // Only read role selects when they already match the current song.
  // After drop/auto-assign the DOM may still be stale — syncing would wipe assignment → empty MML.
  const sync = opts.syncFromSelects ?? true
  if (sync && document.querySelector('select.role-select')) {
    assignment = currentAssignmentFromSelects()
  }
  const bpm = bpmOverride ?? song.bpm

  const pitchOpts = { bpm, includeVolume, transpose }

  if (monoMode === 'merge-split') {
    result = convertMergeSplit(song, assignment, pitchOpts)
  } else if (monoMode === 'split-one') {
    const sourceId = assignment.melody ?? song.tracks[0]?.id
    if (sourceId == null) return
    result = convertPolyphonicTrack(song, sourceId, pitchOpts)
  } else {
    result = convertSong(song, assignment, {
      ...pitchOpts,
      monophonicMode: monoMode,
    })
  }
  render()
}

async function onFile(file: File) {
  if (!file.name.toLowerCase().endsWith('.mid') && !file.name.toLowerCase().endsWith('.midi')) {
    toast('Chọn file .mid / .midi')
    return
  }
  try {
    song = await parseMidiFile(file)
    // Use BPM from MIDI file; keep pitch as-is unless user changes Transpose
    bpmOverride = null
    transpose = 0
    autoAssign()
    runConvert({ syncFromSelects: false })
    toast(`Đã tải: ${song.name} · ${song.bpm} BPM · transpose ${transpose}`)
  } catch (err) {
    console.error(err)
    toast('Không đọc được MIDI')
  }
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast('Đã copy vào clipboard')
  } catch {
    toast('Copy thất bại')
  }
}

function limitHtml(result: ConversionResult): string {
  const cls = result.truncated || result.parts.some((p) => p.charCount >= result.charLimit) ? 'rank warn' : 'rank'
  return `<span class="${cls}">${escapeHtml(result.rankHint)} · giữ ${result.endBeats.toFixed(1)} beats</span>`
}

function render() {
  const trackOptions = (selected: PartRole | '', trackId: number) => {
    const used = new Set(
      (['melody', 'harmony1', 'harmony2'] as PartRole[])
        .filter((r) => assignment[r] !== null && assignment[r] !== trackId)
        .map((r) => r),
    )
    const opts = [
      `<option value="">— bỏ qua —</option>`,
      ...(['melody', 'harmony1', 'harmony2'] as PartRole[]).map((role) => {
        const disabled = used.has(role) && selected !== role ? 'disabled' : ''
        const sel = selected === role ? 'selected' : ''
        return `<option value="${role}" ${sel} ${disabled}>${ROLE_LABEL[role]}</option>`
      }),
    ]
    return opts.join('')
  }

  app.innerHTML = `
    <header class="hero">
      <h1 class="brand">MIDI <span>→</span> MML</h1>
      <p class="tagline">
        Convert MIDI → 3 track MML (Melody · Harmony 1 · Harmony 2) cho Ghost Story Thiện Nữ 2.
        Mỗi track ≤ ${TRACK_CHAR_LIMIT} ký tự; H1/H2 cắt theo thời gian Melody.
      </p>
    </header>

    <section class="panel">
      <div class="dropzone" id="dropzone" tabindex="0">
        <strong>Thả file MIDI vào đây</strong>
        <p>hoặc click để chọn · xuất <code>MML@...,...,...;</code></p>
        <input class="hidden-input" id="file" type="file" accept=".mid,.midi,audio/midi" />
      </div>

      ${
        song
          ? `
        <div class="meta">
          <span class="chip">${escapeHtml(song.name)}</span>
          <span class="chip soft">${song.bpm} BPM</span>
          <span class="chip soft">${song.tracks.length} tracks</span>
          <span class="chip soft">${song.durationBeats.toFixed(1)} beats</span>
        </div>

        <div class="layout">
          <div>
            <h2>Gán track → 3 part</h2>
            <div class="track-list">
              ${song.tracks
                .map((t) => {
                  const role =
                    assignment.melody === t.id
                      ? 'melody'
                      : assignment.harmony1 === t.id
                        ? 'harmony1'
                        : assignment.harmony2 === t.id
                          ? 'harmony2'
                          : ''
                  return `
                    <div class="track-row">
                      <div>
                        <div class="name">${escapeHtml(t.name)}</div>
                        <div class="sub">${t.noteCount} notes · ch ${t.channel} · ${escapeHtml(t.instrument)}
                          ${t.polyphonic ? ' · <span class="poly-warn">poly</span>' : ''}
                        </div>
                      </div>
                      <select class="role-select" data-track-id="${t.id}">
                        ${trackOptions(role, t.id)}
                      </select>
                    </div>`
                })
                .join('')}
            </div>
          </div>

          <div class="controls">
            <h2>Tuỳ chọn</h2>
            <div class="control-row">
              <label class="field">BPM
                <input id="bpm" type="number" min="32" max="255" value="${bpmOverride ?? song.bpm}" />
              </label>
              <label class="field">Transpose
                <select id="transpose">
                  <option value="0" ${transpose === 0 ? 'selected' : ''}>0 (giữ nguyên MIDI)</option>
                  <option value="-12" ${transpose === -12 ? 'selected' : ''}>−12 (hạ 1 quãng tám)</option>
                  <option value="-24" ${transpose === -24 ? 'selected' : ''}>−24 (hạ 2 quãng tám)</option>
                  <option value="12" ${transpose === 12 ? 'selected' : ''}>+12 (lên 1 quãng tám)</option>
                </select>
              </label>
            </div>
            <div class="control-row">
              <label class="field">Polyphony
                <select id="mono">
                  <option value="merge-split" ${monoMode === 'merge-split' ? 'selected' : ''}>Giữ Melody + Harmony (tách 3 voice)</option>
                  <option value="split-one" ${monoMode === 'split-one' ? 'selected' : ''}>Tách 1 track → 3 voice</option>
                  <option value="force-high" ${monoMode === 'force-high' ? 'selected' : ''}>Chỉ nốt cao (bỏ harmony)</option>
                  <option value="force-low" ${monoMode === 'force-low' ? 'selected' : ''}>Chỉ nốt thấp (bỏ melody)</option>
                </select>
              </label>
            </div>
            <label class="field" style="grid-template-columns: auto 1fr; align-items: center; display:flex; gap:.5rem;">
              <input id="vol" type="checkbox" ${includeVolume ? 'checked' : ''} />
              Ghi volume (V0–15) từ velocity
            </label>
            <div class="btn-row">
              <button class="primary" id="convert">Convert</button>
              <button class="ghost" id="auto">Auto chọn 3 track</button>
              <button class="gold" id="copy-all" ${result ? '' : 'disabled'}>Copy MML@</button>
            </div>
            <p class="empty-hint">
              Format: <code>MML@melody,harmony1,harmony2;</code><br/>
              BPM lấy từ file MIDI khi thả/upload. Transpose mặc định <strong>0</strong> (giữ nguyên MIDI);
              chọn −12/−24 nếu nốt cao quá (o6–o7) trên nhạc cụ Mabi —
              xem <a href="https://wiki.mabinogiworld.com/view/MML" target="_blank" rel="noreferrer">wiki MML</a>.<br/>
              Giới hạn: <strong>${TRACK_CHAR_LIMIT}</strong> ký tự / track · H1/H2 cắt theo Melody
            </p>
          </div>
        </div>
      `
          : `<p class="empty-hint" style="margin-top:1rem">Chưa có file. Hãy upload một MIDI có tối đa vài track rõ ràng (melody / chord / bass).</p>`
      }
    </section>

    ${
      (() => {
        if (!result) return ''
        const r = result
        return `
      <section class="parts">
        ${r.parts
          .map(
            (p) => `
          <article class="part">
            <header>
              <h3>${ROLE_LABEL[p.role]} · ${escapeHtml(p.trackName)}</h3>
              <div class="stats">${p.charCount}/${r.charLimit} chars · ${p.noteCount} notes
                <button class="ghost" style="margin-left:.5rem;padding:.25rem .5rem;color:#e9f3ee;border-color:rgba(255,255,255,.25)" data-copy-part="${p.role}">Copy</button>
              </div>
            </header>
            <pre>${escapeHtml(p.mml || '(trống)')}</pre>
          </article>`,
          )
          .join('')}
        <div class="clipboard-box">
          <div class="label">
            <span>Clipboard (MML@)</span>
            ${limitHtml(r)}
          </div>
          <pre style="margin:0;font-family:var(--mono);font-size:.78rem;white-space:pre-wrap;word-break:break-all;max-height:120px;overflow:auto;">${escapeHtml(r.clipboard)}</pre>
        </div>
      </section>`
      })()
    }
  `

  bindEvents()
}

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function bindEvents() {
  const dropzone = document.getElementById('dropzone')
  const fileInput = document.getElementById('file') as HTMLInputElement | null

  dropzone?.addEventListener('click', () => fileInput?.click())
  dropzone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') fileInput?.click()
  })
  fileInput?.addEventListener('change', () => {
    const f = fileInput.files?.[0]
    if (f) void onFile(f)
  })

  ;['dragenter', 'dragover'].forEach((ev) => {
    dropzone?.addEventListener(ev, (e) => {
      e.preventDefault()
      dropzone.classList.add('dragover')
    })
  })
  ;['dragleave', 'drop'].forEach((ev) => {
    dropzone?.addEventListener(ev, (e) => {
      e.preventDefault()
      dropzone.classList.remove('dragover')
    })
  })
  dropzone?.addEventListener('drop', (e) => {
    const f = (e as DragEvent).dataTransfer?.files?.[0]
    if (f) void onFile(f)
  })

  document.getElementById('auto')?.addEventListener('click', () => {
    autoAssign()
    runConvert({ syncFromSelects: false })
  })
  document.getElementById('convert')?.addEventListener('click', () => {
    const bpmEl = document.getElementById('bpm') as HTMLInputElement | null
    const monoEl = document.getElementById('mono') as HTMLSelectElement | null
    const volEl = document.getElementById('vol') as HTMLInputElement | null
    const trEl = document.getElementById('transpose') as HTMLSelectElement | null
    if (bpmEl) bpmOverride = Number(bpmEl.value) || null
    if (monoEl) monoMode = monoEl.value as MonoMode
    if (volEl) includeVolume = volEl.checked
    if (trEl) transpose = Number(trEl.value) || 0
    runConvert({ syncFromSelects: true })
  })
  document.getElementById('copy-all')?.addEventListener('click', () => {
    if (result) void copyText(result.clipboard)
  })

  document.querySelectorAll<HTMLButtonElement>('[data-copy-part]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const role = btn.dataset.copyPart as PartRole
      const part = result?.parts.find((p) => p.role === role)
      if (part) void copyText(part.mml)
    })
  })

  document.querySelectorAll<HTMLSelectElement>('select.role-select').forEach((sel) => {
    sel.addEventListener('change', () => {
      assignment = currentAssignmentFromSelects()
    })
  })
}

render()
