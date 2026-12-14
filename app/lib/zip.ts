import crypto from 'crypto'
import zlib from 'zlib'

// Standard IEEE 802.3 CRC-32 table
const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC_TABLE[i] = c >>> 0
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear())
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f)
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f)
  return { dosTime, dosDate }
}

interface ZipCentralEntry {
  nameBuf: Buffer
  method: number
  crc: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
  dosTime: number
  dosDate: number
}

/**
 * Lightweight, zero-dependency PKZIP builder with SHA-256 tracking per file
 * (ideal for PhysioNet dataset archives with SHA256SUMS.txt).
 */
export class ZipArchiveBuilder {
  private chunks: Buffer[] = []
  private centralDir: ZipCentralEntry[] = []
  private offset = 0
  private sha256Map = new Map<string, string>()
  private readonly now = new Date()

  /**
   * Add a file to the archive. Returns its SHA-256 hex digest.
   * Paths should use forward slashes (e.g. "Session1/session1_participantP01/...").
   */
  addFile(relativePath: string, data: Buffer | string, compress = true): string {
    const cleanPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '')
    const raw = typeof data === 'string' ? Buffer.from(data, 'utf-8') : data
    const sha = crypto.createHash('sha256').update(raw).digest('hex')
    this.sha256Map.set(cleanPath, sha)

    const crc = crc32(raw)
    let payload = raw
    let method = 0 // 0 = STORE

    if (compress && raw.length > 64) {
      const deflated = zlib.deflateRawSync(raw, { level: 6 })
      if (deflated.length < raw.length) {
        payload = deflated
        method = 8 // 8 = DEFLATE
      }
    }

    const nameBuf = Buffer.from(cleanPath, 'utf-8')
    const { dosTime, dosDate } = dosDateTime(this.now)
    const localHeaderOffset = this.offset

    // Local file header (30 bytes + filename)
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0) // Local file header signature
    lh.writeUInt16LE(20, 4) // Version needed to extract (2.0)
    lh.writeUInt16LE(0x0800, 6) // General purpose bit flag: UTF-8 filename
    lh.writeUInt16LE(method, 8)
    lh.writeUInt16LE(dosTime, 10)
    lh.writeUInt16LE(dosDate, 12)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(payload.length, 18)
    lh.writeUInt32LE(raw.length, 22)
    lh.writeUInt16LE(nameBuf.length, 26)
    lh.writeUInt16LE(0, 28) // Extra field length

    this.chunks.push(lh, nameBuf, payload)
    this.offset += lh.length + nameBuf.length + payload.length

    this.centralDir.push({
      nameBuf,
      method,
      crc,
      compressedSize: payload.length,
      uncompressedSize: raw.length,
      localHeaderOffset,
      dosTime,
      dosDate,
    })

    return sha
  }

  /**
   * Generates standard PhysioNet SHA256SUMS.txt covering all files added so far,
   * then adds SHA256SUMS.txt itself into the archive.
   */
  addSha256Sums(filename = 'SHA256SUMS.txt'): string {
    const lines = Array.from(this.sha256Map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([p, h]) => `${h}  ${p}`)
    const content = lines.join('\n') + '\n'
    this.addFile(filename, content, true)
    return content
  }

  /** Finalize and return the complete ZIP archive as a Buffer. */
  finalize(): Buffer {
    const centralStart = this.offset
    const cdChunks: Buffer[] = []

    for (const entry of this.centralDir) {
      const cd = Buffer.alloc(46)
      cd.writeUInt32LE(0x02014b50, 0) // Central directory header signature
      cd.writeUInt16LE(20, 4) // Version made by
      cd.writeUInt16LE(20, 6) // Version needed
      cd.writeUInt16LE(0x0800, 8) // UTF-8 flag
      cd.writeUInt16LE(entry.method, 10)
      cd.writeUInt16LE(entry.dosTime, 12)
      cd.writeUInt16LE(entry.dosDate, 14)
      cd.writeUInt32LE(entry.crc, 16)
      cd.writeUInt32LE(entry.compressedSize, 20)
      cd.writeUInt32LE(entry.uncompressedSize, 24)
      cd.writeUInt16LE(entry.nameBuf.length, 28)
      cd.writeUInt16LE(0, 30) // Extra length
      cd.writeUInt16LE(0, 32) // File comment length
      cd.writeUInt16LE(0, 34) // Disk number start
      cd.writeUInt16LE(0, 36) // Internal file attributes
      cd.writeUInt32LE(0, 38) // External file attributes
      cd.writeUInt32LE(entry.localHeaderOffset, 42)
      cdChunks.push(cd, entry.nameBuf)
      this.offset += cd.length + entry.nameBuf.length
    }

    const centralSize = this.offset - centralStart
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054b50, 0) // End of central directory signature
    eocd.writeUInt16LE(0, 4) // Number of this disk
    eocd.writeUInt16LE(0, 6) // Disk where central directory starts
    eocd.writeUInt16LE(this.centralDir.length, 8)
    eocd.writeUInt16LE(this.centralDir.length, 10)
    eocd.writeUInt32LE(centralSize, 12)
    eocd.writeUInt32LE(centralStart, 16)
    eocd.writeUInt16LE(0, 20) // Comment length

    return Buffer.concat([...this.chunks, ...cdChunks, eocd])
  }
}
