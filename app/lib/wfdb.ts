/**
 * PhysioNet / GRABMyo-compatible WFDB Format 16 writer and dataset helpers.
 *
 * Verified against GRABMyo v1.1.0 (https://physionet.org/content/grabmyo/1.1.0/):
 * - Binary .dat: interleaved signed 16-bit little-endian integers [ch0..chN-1] per sample.
 * - Header .hea: standard WFDB ASCII format readable by Python `wfdb.rdrecord()` and C/MATLAB WFDB.
 * - Per-channel checksum: unsigned 16-bit sum mod 65536 (identical to `wfdb-python` `wrsamp`).
 */

export const CHANNEL_NAMES = ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'] as const
export const NUM_CHANNELS = 6

export interface WfdbSampleRow {
  sampleIndex: number
  elapsedMs: number
  phase: 'PREPARATION' | 'ACTION' | 'REST'
  isTransition: boolean
  r1: number
  r2: number
  r3: number
  r4: number
  r5: number
  r6: number
  p1: number
  p2: number
  p3: number
  p4: number
  p5: number
  p6: number
}

export interface WfdbRecordOutput {
  hea: string
  dat: Buffer
  numSamples: number
  clippedSamples: number
}

function clampInt16(v: number): number {
  const n = Math.round(Number.isFinite(v) ? v : 0)
  if (n > 32767) return 32767
  if (n < -32768) return -32768
  return n
}

/**
 * Build a PhysioNet WFDB Format-16 record (.hea + .dat) from 6-channel raw ADC rows.
 */
export function buildWfdbRecord(opts: {
  recordName: string
  fs: number
  rows: WfdbSampleRow[]
  channelNames?: readonly string[]
  units?: string
  adcResolution?: number
  comments?: string[]
}): WfdbRecordOutput {
  const {
    recordName,
    fs,
    rows,
    channelNames = CHANNEL_NAMES,
    units = 'counts',
    adcResolution = 12,
    comments = [],
  } = opts

  const nSig = channelNames.length
  const nSamp = rows.length
  const dat = Buffer.alloc(nSamp * nSig * 2)
  const checksums = new Int32Array(nSig)
  const firstVals = new Int32Array(nSig)
  let clippedSamples = 0

  for (let i = 0; i < nSamp; i++) {
    const r = rows[i]
    const vals = [r.r1, r.r2, r.r3, r.r4, r.r5, r.r6]
    const baseOffset = i * nSig * 2
    for (let c = 0; c < nSig; c++) {
      const iv = clampInt16(vals[c] ?? 0)
      if (iv <= 0 || iv >= 4095) clippedSamples += 1
      if (i === 0) firstVals[c] = iv
      checksums[c] = (checksums[c] + iv) & 0xffff
      dat.writeInt16LE(iv, baseOffset + c * 2)
    }
  }

  const lines: string[] = []
  // Record line: <record_name> <n_sig> <fs> <n_samp>
  lines.push(`${recordName} ${nSig} ${Math.round(fs)} ${nSamp}`)

  // Signal specification lines (WFDB format 16):
  // <file> 16 <gain>(<baseline>)/<units> <adc_res> <adc_zero> <initial_val> <checksum> <block_size> <desc>
  for (let c = 0; c < nSig; c++) {
    const u16 = checksums[c] & 0xffff
    lines.push(
      `${recordName}.dat 16 1(0)/${units} ${adcResolution} 0 ${firstVals[c]} ${u16} 0 ${channelNames[c]}`,
    )
  }

  for (const comment of comments) {
    const clean = comment.replace(/[\r\n]+/g, ' ').trim()
    if (clean) lines.push(`# ${clean}`)
  }

  return {
    hea: lines.join('\n') + '\n',
    dat,
    numSamples: nSamp,
    clippedSamples,
  }
}

export interface TrialSegment {
  phase: 'ACTION' | 'REST'
  rows: WfdbSampleRow[]
  hadGapBefore: boolean
}

/**
 * Split ordered EmgRecord rows into continuous ACTION / REST trials following
 * semg-dataset & GRABMyo rules:
 * - Drops PREPARATION rows
 * - Optionally drops transition guard rows (isTransition = true)
 * - Breaks a trial whenever phase changes OR sampleIndex has a gap (missing sample)
 */
export function splitIntoTrials(
  rows: WfdbSampleRow[],
  options: {
    includeRest: boolean
    dropTransitions: boolean
    minTrialSamples: number
  },
): {
  trials: TrialSegment[]
  droppedShortTrials: number
  gapSplits: number
} {
  const { includeRest, dropTransitions, minTrialSamples } = options
  const filtered = rows.filter((r) => {
    if (r.phase === 'PREPARATION') return false
    if (r.phase === 'REST' && !includeRest) return false
    if (dropTransitions && r.isTransition) return false
    return true
  })

  const trials: TrialSegment[] = []
  let cur: WfdbSampleRow[] = []
  let curPhase: 'ACTION' | 'REST' | null = null
  let lastIdx: number | null = null
  let hadGapBefore = false
  let droppedShortTrials = 0
  let gapSplits = 0

  const flush = () => {
    if (cur.length === 0 || !curPhase) return
    if (cur.length >= minTrialSamples) {
      trials.push({ phase: curPhase, rows: cur, hadGapBefore })
    } else {
      droppedShortTrials += 1
    }
    cur = []
  }

  for (const r of filtered) {
    const phase = r.phase as 'ACTION' | 'REST'
    const broken = lastIdx !== null && r.sampleIndex !== lastIdx + 1
    if (cur.length > 0 && (phase !== curPhase || broken)) {
      if (broken && phase === curPhase) gapSplits += 1
      flush()
      hadGapBefore = broken
    }
    curPhase = phase
    cur.push(r)
    lastIdx = r.sampleIndex
  }
  flush()

  return { trials, droppedShortTrials, gapSplits }
}

/** Sanitize a string into strictly alphanumeric PhysioNet-safe code (no spaces/symbols). */
export function sanitizePhysioCode(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9]/g, '').slice(0, 20)
  return cleaned || fallback
}

export function normalizeSexCode(gender: string | null | undefined): string {
  const g = (gender || '').trim().toLowerCase()
  if (!g) return ''
  if (g === 'm' || g === 'l' || g.startsWith('male') || g.startsWith('laki') || g.startsWith('pria') || g.startsWith('lelaki')) {
    return 'M'
  }
  if (g === 'f' || g === 'p' || g.startsWith('female') || g.startsWith('perempuan') || g.startsWith('wanita')) {
    return 'F'
  }
  return ''
}

export function normalizeHandCode(hand: string | null | undefined): string {
  const h = (hand || '').trim().toLowerCase()
  if (!h) return ''
  if (h === 'r' || h.startsWith('right') || h.startsWith('kanan')) return 'R'
  if (h === 'l' || h.startsWith('left') || h.startsWith('kiri')) return 'L'
  if (h.startsWith('both') || h.startsWith('ambi') || h.startsWith('kedua')) return 'B'
  return ''
}

export interface SubjectInfoRow {
  sl: number
  code: string
  age: number | null
  sex: string
  dominantHand: string
  condition: string
}

/**
 * Generates GRABMyo-compatible de-identified `subject-info.csv` (no names or dates!),
 * including Average and SD summary rows at the bottom.
 */
export function buildSubjectInfoCsv(subjects: SubjectInfoRow[]): string {
  const header = [
    'Sl',
    'ID',
    'Age',
    'Sex',
    'Dominant Hand',
    'Forearm Length',
    'Upper ring circumference',
    'Wrist circumference',
  ]
  const lines = [header.join(',')]

  const ages: number[] = []
  for (const s of subjects) {
    if (s.age !== null && Number.isFinite(s.age)) ages.push(s.age)
    lines.push(
      [
        String(s.sl),
        s.code,
        s.age !== null ? String(s.age) : '',
        s.sex,
        s.dominantHand,
        '',
        '',
        '',
      ].join(','),
    )
  }

  if (ages.length > 0) {
    const mean = ages.reduce((a, b) => a + b, 0) / ages.length
    const variance =
      ages.length > 1
        ? ages.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (ages.length - 1)
        : 0
    const sd = Math.sqrt(variance)
    lines.push(`Average,,${mean.toFixed(3)},,,,,`)
    lines.push(`SD,,${sd.toFixed(3)},,,,,`)
  }

  return lines.join('\n') + '\n'
}

export function buildMotionSequenceTxt(
  gestures: Array<{ gestureNumber: number; name: string; label: string }>,
  restNumber: number,
): string {
  const sorted = [...gestures].sort((a, b) => a.gestureNumber - b.gestureNumber)
  const names = [...sorted.map((g) => g.name), 'Rest']
  const matlabCells = names.map((n) => `{'${n.replace(/'/g, "''")}'}`).join(', ')

  const lines: string[] = [
    'Gesture order (gesture number -> canonical name). Numbers are used in WFDB file names.',
    '',
    ...sorted.map((g) => `${g.gestureNumber} = ${g.name} (${g.label})`),
    `${restNumber} = Rest`,
    '',
    'MATLAB / Octave cell array (GRABMyo-compatible):',
    `MotionName = [${matlabCells}];`,
    '',
    `The gestures are ordered in this sequence from 1 to ${restNumber} (Rest = ${restNumber}).`,
  ]
  return lines.join('\n') + '\n'
}

export function buildGesturesCsv(
  gestures: Array<{ gestureNumber: number; name: string; label: string }>,
  restNumber: number,
): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const sorted = [...gestures].sort((a, b) => a.gestureNumber - b.gestureNumber)
  const lines = ['gesture_number,class_code,gesture_name,display_label']
  for (const g of sorted) {
    lines.push(`${g.gestureNumber},P${g.gestureNumber},${esc(g.name)},${esc(g.label)}`)
  }
  lines.push(`${restNumber},REST,Rest,Rest`)
  return lines.join('\n') + '\n'
}

export type PhysioNetLicenseId = 'CC-BY-4.0' | 'ODC-BY-1.0' | 'PLACEHOLDER'

export function buildLicenseTxt(license: PhysioNetLicenseId): { label: string; text: string } {
  if (license === 'CC-BY-4.0') {
    return {
      label: 'Creative Commons Attribution 4.0 International (CC BY 4.0)',
      text:
        'Creative Commons Attribution 4.0 International Public License (CC BY 4.0)\n\n' +
        'Full license text: https://creativecommons.org/licenses/by/4.0/legalcode\n\n' +
        'You are free to:\n' +
        '  - Share: copy and redistribute the material in any medium or format.\n' +
        '  - Adapt: remix, transform, and build upon the material for any purpose, even commercially.\n\n' +
        'Under the following terms:\n' +
        '  - Attribution: You must give appropriate credit, provide a link to the license,\n' +
        '    and indicate if changes were made.\n',
    }
  }
  if (license === 'ODC-BY-1.0') {
    return {
      label: 'Open Data Commons Attribution License v1.0 (ODC-By 1.0)',
      text:
        'Open Data Commons Attribution License (ODC-By) v1.0\n\n' +
        'Full license text: https://opendatacommons.org/licenses/by/1-0/\n\n' +
        'You are free to Share, Create, and Adapt this database as long as you attribute\n' +
        'any public use of the database or works produced from the database.\n',
    }
  }
  return {
    label: 'NO LICENSE SELECTED YET (Complete before PhysioNet submission)',
    text:
      'NO LICENSE SELECTED YET.\n' +
      'Choose a PhysioNet-approved license (e.g. CC BY 4.0 or ODC-By 1.0) and ensure\n' +
      'LICENSE.txt and readme.txt agree before public submission to PhysioNet.\n',
  }
}

export function buildReadmeTxt(opts: {
  title: string
  version: string
  licenseLabel: string
  author: string
  institution: string
  contactEmail: string
  ethicsApproval: string
  participantCount: number
  sessionCount: number
  trialCount: number
  sampleCount: number
  samplingRatesHz: number[]
  restNumber: number
  includeRest: boolean
  deidentified: boolean
}): string {
  const fsText =
    opts.samplingRatesHz.length === 1
      ? `${opts.samplingRatesHz[0]} Hz`
      : `${opts.samplingRatesHz.join(' / ')} Hz (see per-record .hea header)`

  return [
    `# ${opts.title}`,
    `Version: ${opts.version}`,
    '',
    '## Overview',
    `This dataset contains surface electromyography (sEMG) recordings from ${opts.participantCount} de-identified`,
    `participant(s) across ${opts.sessionCount} recording session group(s) (${opts.trialCount} trials, ${opts.sampleCount.toLocaleString('en-US')} samples).`,
    'The file layout and WFDB format follow the GRABMyo convention (PhysioNet, grabmyo/1.1.0).',
    '',
    '## Acquisition Hardware & Signal Specifications',
    '- Microcontroller / ADC: Seeed XIAO nRF52840 (12-bit SAADC, 0..4095 counts)',
    '- Channels: 6 forearm surface EMG channels (A0, A1, A2, A3, A4, A5)',
    `- Sampling Rate: ${fsText}`,
    '- Format: Standard PhysioNet WFDB Format 16 (.hea header + 16-bit little-endian .dat binary)',
    '- Signal Units: Raw 12-bit ADC counts (`counts`). Apply your own bandpass/notch filtering; convert to volts once amplifier gain is calibrated.',
    '',
    '## Directory & File Structure',
    '- `RECORDS`: Master index of all WFDB record paths (without extensions)',
    '- `Session<S>/session<S>_participant<P>/session<S>_participant<P>_gesture<G>_trial<T>.hea|.dat`: Individual trial recordings',
    `- \`MotionSequence.txt\` & \`gestures.csv\`: Gesture number mapping (1..${opts.restNumber - 1} gestures${opts.includeRest ? `, ${opts.restNumber} = Rest` : ''})`,
    '- `subject-info.csv`: De-identified participant table (age, sex, dominant hand, anthropometric fields)',
    '- `CONVERSION.json`: Machine-readable export provenance & parameters',
    '- `QUALITY_REPORT.json`: Per-participant and per-trial data quality audit (rate, gaps, clipping)',
    '- `SHA256SUMS.txt`: SHA-256 integrity checksums for every file in the archive',
    '- `physionet_load_example.py`: Python example using the official `wfdb` package',
    '',
    '## De-identification & Privacy',
    opts.deidentified
      ? '- All participant names, raw timestamps, and direct identifiers have been stripped. Participants are coded strictly as P01, P02, ...'
      : '- Exported with sanitized participant IDs (names and raw timestamps stripped). Verify codes contain no personally identifiable information before publication.',
    '',
    '## Ethics & Consent',
    `- Ethics Approval: ${opts.ethicsApproval || '[REQUIRED FOR PHYSIONET: insert ethics committee approval number and date]'}`,
    '- Consent: [REQUIRED FOR PHYSIONET: confirm written informed consent covers public release of de-identified sEMG and demographic data]',
    '',
    '## License',
    opts.licenseLabel,
    '',
    '## Contact & Citation',
    `- Author: ${opts.author || '[Corresponding author name]'}`,
    `- Institution: ${opts.institution || '[Institution / Lab]'}`,
    `- Email: ${opts.contactEmail || '[Contact email]'}`,
    '- Citation: [Add PhysioNet DOI upon publication]',
    '',
  ].join('\n')
}

export function buildPythonLoaderExample(): string {
  return `#!/usr/bin/env python3
"""Example script to load and inspect trials from this PhysioNet WFDB sEMG dataset.

Requirements:
    pip install wfdb numpy matplotlib

Usage:
    python physionet_load_example.py
"""
from pathlib import Path
import wfdb


def main():
    root = Path(__file__).resolve().parent
    records_file = root / "RECORDS"
    records = [line.strip() for line in records_file.read_text(encoding="utf-8").splitlines() if line.strip()]
    print(f"Found {len(records)} WFDB trial records in {root}")
    if not records:
        return

    first_rec = root / records[0]
    rec = wfdb.rdrecord(str(first_rec))
    print(f"Loaded: {records[0]}")
    print(f"  Sampling rate : {rec.fs} Hz")
    print(f"  Shape         : {rec.p_signal.shape} (samples x channels)")
    print(f"  Channels      : {rec.sig_name}")
    print(f"  Units         : {rec.units}")
    print(f"  Comments      : {rec.comments}")


if __name__ == "__main__":
    main()
`
}
