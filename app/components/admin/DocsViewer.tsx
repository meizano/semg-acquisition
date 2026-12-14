'use client'

import { useEffect, useMemo, useState, Fragment } from 'react'
import { BookOpen, FileText, Loader2, Globe, List } from 'lucide-react'
import { useI18n } from '@/app/components/i18n/I18nProvider'

type DocKind = 'manual' | 'software'
type DocLang = 'en' | 'ms' | 'id'

interface TocItem {
  id: string
  text: string
}

function renderInline(text: string): React.ReactNode {
  // Parse inline `code`, **bold**, *italic*, and [label](url)
  const parts: React.ReactNode[] = []
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g
  let last = 0
  let match: RegExpExecArray | null
  let k = 0

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(text.slice(last, match.index))
    }
    const tok = match[0]
    if (tok.startsWith('`')) {
      parts.push(
        <code
          key={k++}
          className="px-1.5 py-0.5 rounded font-mono text-[0.85em]"
          style={{ background: 'var(--bg-primary)', color: 'var(--color-accent)' }}
        >
          {tok.slice(1, -1)}
        </code>,
      )
    } else if (tok.startsWith('**')) {
      parts.push(
        <strong key={k++} style={{ color: 'var(--text-primary)' }}>
          {tok.slice(2, -2)}
        </strong>,
      )
    } else if (tok.startsWith('*')) {
      parts.push(<em key={k++}>{tok.slice(1, -1)}</em>)
    } else if (tok.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok)
      if (m) {
        const href = m[2]
        const isExternal = href.startsWith('http://') || href.startsWith('https://')
        parts.push(
          <a
            key={k++}
            href={href}
            target={isExternal ? '_blank' : undefined}
            rel={isExternal ? 'noopener noreferrer' : undefined}
            className="underline font-semibold"
            style={{ color: 'var(--color-accent)' }}
          >
            {m[1]}
          </a>,
        )
      }
    }
    last = match.index + tok.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

function headingId(headingText: string): string {
  const numMatch = /^(\d+)\.\s+/.exec(headingText.trim())
  if (numMatch) return `sec-${numMatch[1]}`
  return headingText
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

function MarkdownRenderer({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const blocks: React.ReactNode[] = []
  let i = 0
  let key = 0

  while (i < lines.length) {
    const line = lines[i]

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i += 1
      }
      i += 1
      blocks.push(
        <pre
          key={key++}
          className="p-4 rounded-xl overflow-x-auto text-xs font-mono leading-relaxed my-3"
          style={{
            background: 'var(--bg-primary)',
            border: '1px solid var(--border-default)',
            color: 'var(--text-primary)',
          }}
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      )
      continue
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      blocks.push(
        <hr key={key++} className="my-5" style={{ borderColor: 'var(--border-default)' }} />,
      )
      i += 1
      continue
    }

    // Headings
    const hMatch = /^(#{1,3})\s+(.+)$/.exec(line)
    if (hMatch) {
      const level = hMatch[1].length
      const text = hMatch[2].trim()
      const id = headingId(text)
      if (level === 1) {
        blocks.push(
          <h1 key={key++} className="text-2xl font-black mb-3" style={{ color: 'var(--text-primary)' }}>
            {renderInline(text)}
          </h1>,
        )
      } else if (level === 2) {
        blocks.push(
          <h2
            key={key++}
            id={id}
            className="text-lg font-extrabold mt-7 mb-3 pb-2 scroll-mt-6"
            style={{
              color: 'var(--text-primary)',
              borderBottom: '1px solid var(--border-default)',
            }}
          >
            {renderInline(text)}
          </h2>,
        )
      } else {
        blocks.push(
          <h3 key={key++} id={id} className="text-sm font-bold mt-4 mb-2" style={{ color: 'var(--color-accent)' }}>
            {renderInline(text)}
          </h3>,
        )
      }
      i += 1
      continue
    }

    // Table
    if (line.trim().startsWith('|') && i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) {
      const tableLines: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim())
        i += 1
      }
      const parseRow = (row: string) =>
        row
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim())
      const headers = parseRow(tableLines[0])
      const rows = tableLines.slice(2).map(parseRow)
      blocks.push(
        <div key={key++} className="table-container my-3">
          <table>
            <thead>
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx}>{renderInline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr key={rIdx}>
                  {r.map((cell, cIdx) => (
                    <td key={cIdx} className="text-xs">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    // Blockquote
    if (line.trim().startsWith('>')) {
      const qLines: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i += 1
      }
      blocks.push(
        <blockquote
          key={key++}
          className="my-3 pl-4 py-2 rounded-r-xl text-xs"
          style={{
            borderLeft: '3px solid var(--color-accent)',
            background: 'var(--bg-primary)',
            color: 'var(--text-secondary)',
          }}
        >
          {qLines.map((ql, idx) => (
            <p key={idx}>{renderInline(ql)}</p>
          ))}
        </blockquote>,
      )
      continue
    }

    // Unordered or ordered list
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const isOrdered = /^\s*\d+\.\s+/.test(line)
      const items: string[] = []
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ''))
        i += 1
      }
      const ListTag = isOrdered ? 'ol' : 'ul'
      blocks.push(
        <ListTag
          key={key++}
          className={`my-2.5 space-y-1.5 pl-5 text-sm ${isOrdered ? 'list-decimal' : 'list-disc'}`}
          style={{ color: 'var(--text-secondary)' }}
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item)}
            </li>
          ))}
        </ListTag>,
      )
      continue
    }

    // Blank line
    if (!line.trim()) {
      i += 1
      continue
    }

    // Skip relative .md cross-link lines at top (we render native doc/lang switcher pills above)
    if (line.includes('SOFTWARE_DESCRIPTION.md') && line.includes('PENERANGAN_PERISIAN.md')) {
      i += 1
      continue
    }
    if (line.includes('USER_MANUAL.md') && line.includes('MANUAL_PENGGUNA_MS.md')) {
      i += 1
      continue
    }

    // Paragraph
    const pLines: string[] = [line]
    i += 1
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('|') &&
      !lines[i].trim().startsWith('>') &&
      !/^\s*([-*]|\d+\.)\s+/.test(lines[i]) &&
      !/^---+$/.test(lines[i].trim())
    ) {
      pLines.push(lines[i])
      i += 1
    }
    blocks.push(
      <p key={key++} className="text-sm leading-relaxed my-2.5" style={{ color: 'var(--text-secondary)' }}>
        {pLines.map((pl, idx) => (
          <Fragment key={idx}>
            {idx > 0 && ' '}
            {renderInline(pl)}
          </Fragment>
        ))}
      </p>,
    )
  }

  return <div>{blocks}</div>
}

export default function DocsViewer({
  initialDoc = 'manual',
  initialLang,
}: {
  initialDoc?: DocKind
  initialLang?: DocLang
}) {
  const { t, lang: uiLang } = useI18n()
  const resolvedDefaultLang: DocLang =
    initialLang || (uiLang === 'ms' || uiLang === 'id' ? uiLang : 'en')

  const [doc, setDoc] = useState<DocKind>(initialDoc)
  const [docLang, setDocLang] = useState<DocLang>(resolvedDefaultLang)
  const [content, setContent] = useState<string>('')
  const [filename, setFilename] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetch(`/api/docs?doc=${doc}&lang=${docLang}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Failed to load documentation'))))
      .then((data) => {
        if (cancelled) return
        setContent(data.content || '')
        setFilename(data.filename || '')
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Error')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [doc, docLang])

  // Auto-scroll to #sec-N hash after content finishes loading
  useEffect(() => {
    if (loading || !content) return
    const hash = typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : ''
    if (!hash) return
    const timer = setTimeout(() => {
      const target = document.getElementById(hash)
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }, 80)
    return () => clearTimeout(timer)
  }, [loading, content])

  const toc = useMemo<TocItem[]>(() => {
    const out: TocItem[] = []
    for (const line of content.split('\n')) {
      const m = /^##\s+(.+)$/.exec(line.trim())
      if (m) {
        out.push({ id: headingId(m[1]), text: m[1] })
      }
    }
    return out
  }, [content])

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header + Doc / Language Switchers */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black flex items-center gap-2.5" style={{ color: 'var(--text-primary)' }}>
            <BookOpen className="w-7 h-7" style={{ color: 'var(--color-accent)' }} />
            <span>{t('docs.title')}</span>
          </h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            {t('docs.subtitle')} {filename && <span className="font-mono text-xs opacity-75">({filename})</span>}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Document type pills */}
          <div
            className="inline-flex rounded-xl p-1 border"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
          >
            <button
              type="button"
              onClick={() => setDoc('manual')}
              className="px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
              style={{
                background: doc === 'manual' ? 'var(--color-accent)' : 'transparent',
                color: doc === 'manual' ? '#fff' : 'var(--text-secondary)',
              }}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>{t('docs.tabManual')}</span>
            </button>
            <button
              type="button"
              onClick={() => setDoc('software')}
              className="px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
              style={{
                background: doc === 'software' ? 'var(--color-accent)' : 'transparent',
                color: doc === 'software' ? '#fff' : 'var(--text-secondary)',
              }}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{t('docs.tabSoftware')}</span>
            </button>
          </div>

          {/* Language pills */}
          <div
            className="inline-flex items-center rounded-xl p-1 border gap-1"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
          >
            <Globe className="w-3.5 h-3.5 ml-1.5" style={{ color: 'var(--text-muted)' }} />
            {(
              [
                { code: 'en', label: 'EN' },
                { code: 'ms', label: 'MS' },
                { code: 'id', label: 'ID' },
              ] as const
            ).map((item) => (
              <button
                key={item.code}
                type="button"
                onClick={() => setDocLang(item.code)}
                className="px-2.5 py-1 rounded-lg text-xs font-bold transition-colors"
                style={{
                  background: docLang === item.code ? 'var(--color-accent-soft)' : 'transparent',
                  color: docLang === item.code ? 'var(--color-accent)' : 'var(--text-secondary)',
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Content + Sticky Table of Contents */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_240px] gap-6 items-start">
        <div className="glass-card p-6 sm:p-8">
          {loading ? (
            <div className="py-16 text-center">
              <Loader2 className="w-7 h-7 animate-spin mx-auto text-teal-400" />
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs text-rose-300">
              {error}
            </div>
          ) : (
            <MarkdownRenderer content={content} />
          )}
        </div>

        {toc.length > 0 && (
          <aside className="glass-card p-4 xl:sticky xl:top-6 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
              <List className="w-3.5 h-3.5" style={{ color: 'var(--color-accent)' }} />
              <span>{t('docs.tocTitle')}</span>
            </div>
            <nav className="space-y-1">
              {toc.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  className="block text-xs py-1 px-2 rounded-lg hover:bg-white/5 transition-colors truncate"
                  style={{ color: 'var(--text-secondary)' }}
                  title={item.text}
                >
                  {item.text}
                </a>
              ))}
            </nav>
          </aside>
        )}
      </div>
    </div>
  )
}
