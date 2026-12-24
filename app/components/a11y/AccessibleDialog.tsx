'use client'

import { useEffect, useRef } from 'react'

interface AccessibleDialogProps {
  open: boolean
  onClose: () => void
  labelledBy?: string
  ariaLabel?: string
  maxWidthClass?: string
  children: React.ReactNode
}

/**
 * Native HTML5 <dialog> modal wrapper following Modern Web Guidance & WCAG 2.2 AA:
 *  - Uses `showModal()` for native top-layer presentation, inert background, and Esc handling
 *  - Restores keyboard focus cleanly to the opener on close
 *  - Supports light-dismiss via `closedby="any"` with pointer fallback for older browsers
 */
export default function AccessibleDialog({
  open,
  onClose,
  labelledBy,
  ariaLabel,
  maxWidthClass = 'max-w-lg',
  children,
}: AccessibleDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const openerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return

    if (open) {
      if (!dlg.open) {
        openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        dlg.showModal()
      }
    } else if (dlg.open) {
      dlg.close()
    }
  }, [open])

  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return

    const handleClose = () => {
      onClose()
      const prev = openerRef.current
      openerRef.current = null
      if (prev && document.contains(prev)) {
        requestAnimationFrame(() => prev.focus())
      }
    }

    dlg.addEventListener('close', handleClose)

    // Light-dismiss fallback for browsers without native `closedby="any"`
    let cleanupFallback = () => {}
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent) => {
        const r = dlg.getBoundingClientRect()
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
      }
      let pressedOutside = false
      const onDown = (e: PointerEvent) => {
        pressedOutside = outside(e)
      }
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e)) dlg.close()
      }
      dlg.addEventListener('pointerdown', onDown)
      dlg.addEventListener('pointerup', onUp)
      cleanupFallback = () => {
        dlg.removeEventListener('pointerdown', onDown)
        dlg.removeEventListener('pointerup', onUp)
      }
    }

    return () => {
      dlg.removeEventListener('close', handleClose)
      cleanupFallback()
    }
  }, [onClose])

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelledBy}
      aria-label={!labelledBy ? ariaLabel : undefined}
      {...({ closedby: 'any' } as Record<string, string>)}
      className={`m-auto w-[calc(100vw-2rem)] ${maxWidthClass} max-h-[90vh] overflow-y-auto rounded-2xl p-0 bg-transparent border-0 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-xs`}
    >
      {open ? children : null}
    </dialog>
  )
}
