import { NextResponse } from 'next/server'
import { getSession } from '@/app/lib/auth'
import { writeFile, mkdir } from 'fs/promises'
import path from 'path'
import { ALLOWED_IMAGE_MIME_TYPES, ALLOWED_VIDEO_MIME_TYPES } from '@/app/lib/media'

const EXT_BY_MIME: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/ogg': '.ogg',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
}

export async function POST(request: Request) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const formData = await request.formData()
  const file = (formData.get('file') || formData.get('video')) as File | null
  const kindRaw = String(formData.get('kind') || 'gesture').toLowerCase()
  const prefix = kindRaw === 'rest' ? 'rest' : 'gesture'

  if (!file) {
    return NextResponse.json({ error: 'No file uploaded' }, { status: 400 })
  }

  const allowedVideos = ALLOWED_VIDEO_MIME_TYPES as readonly string[]
  const allowedImages = ALLOWED_IMAGE_MIME_TYPES as readonly string[]
  const isVideo = allowedVideos.includes(file.type)
  const isImage = allowedImages.includes(file.type)

  if (!isVideo && !isImage) {
    return NextResponse.json(
      { error: 'Invalid file type. Allowed videos: MP4, WebM, OGG. Allowed images: PNG, JPG, WebP, GIF, AVIF.' },
      { status: 400 },
    )
  }

  // Max 100MB for video, 25MB for image
  const maxSize = isVideo ? 100 * 1024 * 1024 : 25 * 1024 * 1024
  if (file.size > maxSize) {
    return NextResponse.json(
      { error: isVideo ? 'File too large. Maximum 100MB' : 'Image too large. Maximum 25MB' },
      { status: 400 },
    )
  }

  const bytes = await file.arrayBuffer()
  const buffer = Buffer.from(bytes)

  const rawExt = path.extname(file.name).toLowerCase()
  const safeExt = /^\.[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : EXT_BY_MIME[file.type] || (isImage ? '.png' : '.mp4')
  const filename = `${prefix}_${Date.now()}${safeExt}`

  const videosDir = path.join(process.cwd(), 'public', 'videos')
  await mkdir(videosDir, { recursive: true })

  const filepath = path.join(videosDir, filename)
  await writeFile(filepath, buffer)

  // Serve via /api/media/<filename> so dynamically uploaded media works immediately
  // even in Next.js production mode without requiring a rebuild/restart.
  const mediaUrl = `/api/media/${filename}`

  return NextResponse.json(
    {
      url: mediaUrl,
      mediaType: isImage ? 'image' : 'video',
      filename,
    },
    { status: 201 },
  )
}
