'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { HelpCircle, BookOpen, ExternalLink } from 'lucide-react'
import { useI18n } from '@/app/components/i18n/I18nProvider'

export interface HelpTooltipProps {
  text: string
  title?: string
  doc?: 'manual' | 'software'
  section?: number
  docLabel?: string
  size?: number
  className?: string
}

/**
 * Theme-aware, accessible contextual tooltip with optional direct link to the
 * built-in trilingual Documentation Viewer (/admin/docs?doc=...#sec-N).
 * Uses viewport-clamped fixed positioning so it never clips inside overflow-hidden cards.
 */
export default function HelpTooltip({
  text,
  title,
  doc,
  section,
  docLabel,
  size = 14,
  className = '',
}: HelpTooltipProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number; placement: 'top' | 'bottom' }>({
    top: 0,
    left: 0,
    placement: 'top',
  })

  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tooltipId = useId()

  const docHref = doc
    ? `/admin/docs?doc=${doc}${section ? `#sec-${section}` : ''}`
    : null

  const updatePosition = () => {
    const btn = triggerRef.current
    if (!btn || typeof window === 'undefined') return
    const rect = btn.getBoundingClientRect()
    const popWidth = 288
    const estHeight = docHref ? 150 : 115
    const margin = 10

    const placeBottom = rect.top < estHeight + 24
    const top = placeBottom ? rect.bottom + 8 : rect.top - 8
    let left = rect.left + rect.width / 2 - popWidth / 2
    left = Math.max(margin, Math.min(window.innerWidth - popWidth - margin, left))

    setPos({ top, left, placement: placeBottom ? 'bottom' : 'top' })
  }

  const cancelCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const scheduleClose = () => {
    if (pinned) return
    cancelCloseTimer()
    closeTimerRef.current = setTimeout(() => {
      setOpen(false)
    }, 180)
  }

  useEffect(() => {
    if (!open) return
    updatePosition()

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false)
        setOpen(false)
      }
    }
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        popoverRef.current &&
        !popoverRef.current.contains(target)
      ) {
        setPinned(false)
        setOpen(false)
      }
    }
    const onScrollOrResize = () => updatePosition()

    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('scroll', onScrollOrResize, true)
    window.addEventListener('resize', onScrollOrResize)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('scroll', onScrollOrResize, true)
      window.removeEventListener('resize', onScrollOrResize)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => () => cancelCloseTimer(), [])

  return (
    <span className={`inline-flex items-center align-middle ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={title || t('tooltip.helpLabel')}
        aria-describedby={open ? tooltipId : undefined}
        aria-expanded={open}
        onMouseEnter={() => {
          cancelCloseTimer()
          updatePosition()
          setOpen(true)
        }}
        onMouseLeave={scheduleClose}
        onFocus={() => {
          cancelCloseTimer()
          updatePosition()
          setOpen(true)
        }}
        onBlur={scheduleClose}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          cancelCloseTimer()
          updatePosition()
          setPinned((prev) => {
            const next = !prev
            setOpen(next)
            return next
          })
        }}
        className="inline-flex items-center justify-center rounded-full p-0.5 transition-colors hover:opacity-100 opacity-65 focus:opacity-100 focus:outline-none focus:ring-2 focus:ring-teal-400/60 cursor-pointer"
        style={{ color: 'var(--color-accent)' }}
      >
        <HelpCircle size={size} />
      </button>

      {open && (
        <div
          ref={popoverRef}
          id={tooltipId}
          role="tooltip"
          onMouseEnter={cancelCloseTimer}
          onMouseLeave={scheduleClose}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-[120] w-72 rounded-xl p-3 text-left shadow-2xl animate-fade-in"
          style={{
            top: pos.top,
            left: pos.left,
            transform: pos.placement === 'top' ? 'translateY(-100%)' : 'none',
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-strong, var(--border-default))',
            color: 'var(--text-primary)',
          }}
        >
          {title && (
            <div className="text-xs font-extrabold mb-1" style={{ color: 'var(--text-primary)' }}>
              {title}
            </div>
          )}
          <p className="text-[11px] leading-relaxed font-normal normal-case tracking-normal" style={{ color: 'var(--text-secondary)' }}>
            {text}
          </p>
          {docHref && (
            <div
              className="mt-2 pt-2 flex items-center justify-end"
              style={{ borderTop: '1px solid var(--border-default)' }}
            >
              <a
                href={docHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-bold hover:underline normal-case tracking-normal"
                style={{ color: 'var(--color-accent)' }}
              >
                <BookOpen className="w-3 h-3" />
                <span>{docLabel || t('tooltip.readManual')}</span>
                <ExternalLink className="w-2.5 h-2.5 opacity-80" />
              </a>
            </div>
          )}
        </div>
      )}
    </span>
  )
}
