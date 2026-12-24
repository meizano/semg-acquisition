'use client'

import { createContext, useCallback, useContext, useRef, useState } from 'react'

export type AnnouncePoliteness = 'polite' | 'assertive'

interface SrAnnouncerContextValue {
  announce: (message: string, politeness?: AnnouncePoliteness) => void
}

const SrAnnouncerContext = createContext<SrAnnouncerContextValue>({
  announce: () => {},
})

/**
 * Centralized screen-reader live-region announcer (Modern Web Guidance:
 * one polite region + one assertive region per page to prevent speech collisions).
 */
export function SrAnnouncerProvider({ children }: { children: React.ReactNode }) {
  const [politeMsg, setPoliteMsg] = useState('')
  const [assertiveMsg, setAssertiveMsg] = useState('')
  const politeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const assertiveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const toggleRef = useRef(0)

  const announce = useCallback((message: string, politeness: AnnouncePoliteness = 'polite') => {
    const clean = message.trim()
    if (!clean) return

    // Trailing zero-width space alternation ensures identical consecutive announcements still fire
    toggleRef.current = 1 - toggleRef.current
    const payload = toggleRef.current === 1 ? `${clean}\u200B` : clean

    if (politeness === 'assertive') {
      if (assertiveTimerRef.current) clearTimeout(assertiveTimerRef.current)
      setAssertiveMsg('')
      assertiveTimerRef.current = setTimeout(() => {
        setAssertiveMsg(payload)
      }, 30)
    } else {
      if (politeTimerRef.current) clearTimeout(politeTimerRef.current)
      setPoliteMsg('')
      politeTimerRef.current = setTimeout(() => {
        setPoliteMsg(payload)
      }, 45)
    }
  }, [])

  return (
    <SrAnnouncerContext.Provider value={{ announce }}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        role="status"
        className="visually-hidden"
      >
        {politeMsg}
      </div>
      <div
        aria-live="assertive"
        aria-atomic="true"
        role="alert"
        className="visually-hidden"
      >
        {assertiveMsg}
      </div>
    </SrAnnouncerContext.Provider>
  )
}

export function useAnnouncer() {
  return useContext(SrAnnouncerContext)
}
