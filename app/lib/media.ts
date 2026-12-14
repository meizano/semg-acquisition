export const DEFAULT_REST_MEDIA_URL = '/videos/hand_relax.mp4'

export const ALLOWED_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/webm',
  'video/ogg',
] as const

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
] as const

export const ALLOWED_MEDIA_ACCEPT = [
  ...ALLOWED_VIDEO_MIME_TYPES,
  ...ALLOWED_IMAGE_MIME_TYPES,
].join(',')

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif|svg)(?:[?#].*)?$/i
const VIDEO_EXT_RE = /\.(mp4|webm|ogg|mov)(?:[?#].*)?$/i

export function isImageMediaUrl(url: string | null | undefined, mimeHint?: string | null): boolean {
  if (mimeHint) {
    if (mimeHint.startsWith('image/')) return true
    if (mimeHint.startsWith('video/')) return false
  }
  if (!url) return false
  if (url.startsWith('data:image/')) return true
  if (url.startsWith('data:video/')) return false
  return IMAGE_EXT_RE.test(url)
}

export function isVideoMediaUrl(url: string | null | undefined, mimeHint?: string | null): boolean {
  if (mimeHint) {
    if (mimeHint.startsWith('video/')) return true
    if (mimeHint.startsWith('image/')) return false
  }
  if (!url) return false
  if (url.startsWith('data:video/')) return true
  if (url.startsWith('data:image/')) return false
  return VIDEO_EXT_RE.test(url)
}

export function getMediaType(
  url: string | null | undefined,
  mimeHint?: string | null,
): 'image' | 'video' | null {
  if (!url) return null
  if (isImageMediaUrl(url, mimeHint)) return 'image'
  return 'video'
}
