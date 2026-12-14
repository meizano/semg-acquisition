'use client'

import { useEffect, useState } from 'react'
import { isImageMediaUrl } from '@/app/lib/media'

// Module-level cache & bounded extraction queue so pages with 12+ gesture cards
// extract middle-frame thumbnails smoothly without overwhelming the browser decoder.
const thumbnailCache = new Map<string, string>()
const inflightRequests = new Map<string, Promise<string | null>>()
const MAX_CONCURRENT_EXTRACTIONS = 3
let activeExtractions = 0
const pendingQueue: Array<() => void> = []

function drainQueue() {
  while (activeExtractions < MAX_CONCURRENT_EXTRACTIONS && pendingQueue.length > 0) {
    const next = pendingQueue.shift()
    if (next) {
      activeExtractions += 1
      next()
    }
  }
}

export function preloadVideoMidThumbnail(videoUrl: string | null | undefined): Promise<string | null> {
  if (!videoUrl || typeof window === 'undefined') return Promise.resolve(null)
  if (isImageMediaUrl(videoUrl)) return Promise.resolve(videoUrl)
  const cached = thumbnailCache.get(videoUrl)
  if (cached) return Promise.resolve(cached)

  const existing = inflightRequests.get(videoUrl)
  if (existing) return existing

  const promise = new Promise<string | null>((resolve) => {
    const run = () => {
      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.preload = 'auto'
      video.crossOrigin = 'anonymous'

      let settled = false
      const finish = (dataUrl: string | null) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutId)
        video.onloadedmetadata = null
        video.onseeked = null
        video.onerror = null
        video.removeAttribute('src')
        video.load()
        inflightRequests.delete(videoUrl)
        if (dataUrl) thumbnailCache.set(videoUrl, dataUrl)
        activeExtractions = Math.max(0, activeExtractions - 1)
        drainQueue()
        resolve(dataUrl)
      }

      const timeoutId = window.setTimeout(() => finish(null), 10000)

      video.onloadedmetadata = () => {
        const duration = video.duration
        const midTime = Number.isFinite(duration) && duration > 0 ? duration / 2 : 0.5
        try {
          video.currentTime = midTime
        } catch {
          finish(null)
        }
      }

      video.onseeked = () => {
        // Wait a paint tick so the decoded video frame is ready for canvas capture
        requestAnimationFrame(() => {
          try {
            const vw = video.videoWidth
            const vh = video.videoHeight
            if (!vw || !vh) {
              finish(null)
              return
            }
            const maxW = 640
            const scale = vw > maxW ? maxW / vw : 1
            const cw = Math.round(vw * scale)
            const ch = Math.round(vh * scale)

            const canvas = document.createElement('canvas')
            canvas.width = cw
            canvas.height = ch
            const ctx = canvas.getContext('2d')
            if (!ctx) {
              finish(null)
              return
            }
            ctx.drawImage(video, 0, 0, cw, ch)
            const dataUrl = canvas.toDataURL('image/jpeg', 0.86)
            finish(dataUrl)
          } catch {
            finish(null)
          }
        })
      }

      video.onerror = () => finish(null)
      // Use a distinct query param for offscreen extraction so Chrome's media
      // cache never locks the live playback <video> element on the same URL.
      const sep = videoUrl.includes('?') ? '&' : '?'
      video.src = videoUrl.startsWith('blob:') || videoUrl.startsWith('data:')
        ? videoUrl
        : `${videoUrl}${sep}thumb=1`
      video.load()
    }

    pendingQueue.push(run)
    drainQueue()
  })

  inflightRequests.set(videoUrl, promise)
  return promise
}

/** React hook returning a cached middle-frame JPEG data URL for any video URL (or the image URL directly). */
export function useVideoMidThumbnail(videoUrl: string | null | undefined): string | null {
  const [thumbSrc, setThumbSrc] = useState<string | null>(() => {
    if (!videoUrl) return null
    if (isImageMediaUrl(videoUrl)) return videoUrl
    return thumbnailCache.get(videoUrl) ?? null
  })

  useEffect(() => {
    if (!videoUrl) {
      setThumbSrc(null)
      return
    }
    if (isImageMediaUrl(videoUrl)) {
      setThumbSrc(videoUrl)
      return
    }
    const cached = thumbnailCache.get(videoUrl)
    if (cached) {
      setThumbSrc(cached)
      return
    }
    let cancelled = false
    preloadVideoMidThumbnail(videoUrl).then((url) => {
      if (!cancelled) setThumbSrc(url)
    })
    return () => {
      cancelled = true
    }
  }, [videoUrl])

  return thumbSrc
}

interface VideoMidThumbnailProps {
  videoUrl: string | null | undefined
  alt: string
  badgeText?: string
  accentBorder?: string
  objectFit?: 'contain' | 'cover'
  aspectRatio?: string
  /** When true, omits outer border/rounded/shadow so it fills a parent wrapper cleanly. */
  bare?: boolean
  className?: string
}

export default function VideoMidThumbnail({
  videoUrl,
  alt,
  badgeText,
  accentBorder = 'rgba(20, 184, 166, 0.5)',
  objectFit = 'contain',
  aspectRatio = '16 / 9',
  bare = false,
  className = '',
}: VideoMidThumbnailProps) {
  const [thumbSrc, setThumbSrc] = useState<string | null>(() => {
    if (!videoUrl) return null
    if (isImageMediaUrl(videoUrl)) return videoUrl
    return thumbnailCache.get(videoUrl) ?? null
  })
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!videoUrl) {
      setThumbSrc(null)
      setFailed(false)
      return
    }

    if (isImageMediaUrl(videoUrl)) {
      setThumbSrc(videoUrl)
      setFailed(false)
      return
    }

    const cached = thumbnailCache.get(videoUrl)
    if (cached) {
      setThumbSrc(cached)
      setFailed(false)
      return
    }

    let cancelled = false
    setFailed(false)
    preloadVideoMidThumbnail(videoUrl).then((url) => {
      if (cancelled) return
      if (url) {
        setThumbSrc(url)
      } else {
        setFailed(true)
      }
    })

    return () => {
      cancelled = true
    }
  }, [videoUrl])

  const fitClass = objectFit === 'cover' ? 'object-cover' : 'object-contain'

  return (
    <div
      className={`relative overflow-hidden ${bare ? 'w-full h-full' : 'rounded-2xl mx-auto shadow-2xl w-full'} ${className}`}
      style={
        bare
          ? { background: '#090d14' }
          : {
              height: 'clamp(190px, 28vh, 260px)',
              minHeight: 'clamp(190px, 28vh, 260px)',
              maxHeight: 'clamp(190px, 28vh, 260px)',
              background: '#090d14',
              border: `2px solid ${accentBorder}`,
            }
      }
    >
      {thumbSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={thumbSrc}
          alt={alt}
          className={`w-full h-full ${fitClass} bg-black`}
        />
      ) : videoUrl && !failed ? (
        <video
          src={
            videoUrl.startsWith('blob:') || videoUrl.startsWith('data:')
              ? videoUrl
              : `${videoUrl}${videoUrl.includes('?') ? '&' : '?'}thumb=1`
          }
          muted
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => {
            const v = e.currentTarget
            if (Number.isFinite(v.duration) && v.duration > 0) {
              v.currentTime = v.duration / 2
            }
          }}
          className={`w-full h-full ${fitClass} bg-black`}
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center p-4">
          <span className="text-4xl mb-1.5">🤚</span>
          <span className="text-xs font-bold text-white/90 text-center line-clamp-2">{alt}</span>
        </div>
      )}

      {badgeText && (
        <div
          className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wider backdrop-blur-md"
          style={{
            background: 'rgba(0, 0, 0, 0.72)',
            color: '#f8fafc',
            border: '1px solid rgba(255, 255, 255, 0.18)',
          }}
        >
          {badgeText}
        </div>
      )}
    </div>
  )
}
