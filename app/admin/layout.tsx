'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { logoutAction } from '@/app/lib/actions'
import { useI18n } from '@/app/components/i18n/I18nProvider'
import LanguageSwitcher from '@/app/components/i18n/LanguageSwitcher'

const SIDEBAR_STORAGE_KEY = 'semg_admin_sidebar_collapsed'

const navItems = [
  {
    href: '/admin',
    labelKey: 'nav.dashboard',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </svg>
    ),
  },
  {
    href: '/admin/gestures',
    labelKey: 'nav.gestures',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2" />
        <path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2" />
        <path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8" />
        <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 13" />
      </svg>
    ),
  },
  {
    href: '/admin/config',
    labelKey: 'nav.config',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    ),
  },
  {
    href: '/admin/sessions',
    labelKey: 'nav.sessions',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 20h9" />
        <path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" />
      </svg>
    ),
  },
  {
    href: '/admin/status',
    labelKey: 'nav.status',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
      </svg>
    ),
  },
  {
    href: '/admin/dataset',
    labelKey: 'nav.dataset',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
        <path d="m3.3 7 8.7 5 8.7-5" />
        <path d="M12 22V12" />
      </svg>
    ),
  },
  {
    href: '/admin/device',
    labelKey: 'nav.device',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4" y="4" width="16" height="16" rx="2" />
        <rect x="9" y="9" width="6" height="6" />
        <path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3" />
      </svg>
    ),
  },
  {
    href: '/admin/docs',
    labelKey: 'nav.docs',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20" />
      </svg>
    ),
  },
]

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const { t } = useI18n()
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    try {
      if (window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1') {
        setCollapsed(true)
      }
    } catch {
      // ignore storage restrictions
    }
  }, [])

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0')
      } catch {
        // ignore
      }
      return next
    })
  }

  return (
    <div className="flex min-h-screen">
      {/* Skip to main content (WCAG 2.4.1) */}
      <a href="#main-content" className="skip-link visually-hidden">
        {t('a11y.skipToContent')}
      </a>

      {/* Retractable Sidebar */}
      <aside
        aria-label={t('a11y.adminSidebar')}
        className={`flex flex-col fixed top-0 left-0 bottom-0 z-30 transition-[width] duration-200 ${
          collapsed ? 'w-20' : 'w-64'
        }`}
        style={{
          background: 'var(--bg-surface)',
          borderRight: '1px solid var(--border-default)',
        }}
      >
        {/* Logo + Retract/Expand button */}
        <div
          className={`flex items-center ${collapsed ? 'justify-center px-2 py-4 flex-col gap-2' : 'justify-between p-4'}`}
          style={{ borderBottom: '1px solid var(--border-default)' }}
        >
          <Link href="/" className="flex items-center gap-3 min-w-0" title="EMG Guide">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{
                background: 'linear-gradient(135deg, var(--color-accent), var(--color-preparation))',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
              </svg>
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <h1 className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                  EMG Guide
                </h1>
                <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                  {t('app.adminPanel')}
                </p>
              </div>
            )}
          </Link>

          <button
            type="button"
            onClick={toggleSidebar}
            className="btn btn-ghost p-2 rounded-lg shrink-0"
            aria-label={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
            aria-expanded={!collapsed}
            title={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        {/* Navigation */}
        <nav aria-label={t('a11y.primaryNav')} className="flex-1 p-2.5 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const isActive = pathname === item.href || (item.href !== '/admin' && pathname.startsWith(item.href))
            const label = t(item.labelKey)
            return (
              <Link
                key={item.href}
                href={item.href}
                title={collapsed ? label : undefined}
                aria-label={collapsed ? label : undefined}
                aria-current={isActive ? 'page' : undefined}
                className={`flex items-center rounded-xl text-sm font-medium transition-all duration-200 ${
                  collapsed ? 'justify-center px-2 py-2.5' : 'gap-3 px-3 py-2.5'
                }`}
                style={{
                  color: isActive ? 'var(--color-accent)' : 'var(--text-secondary)',
                  background: isActive ? 'var(--color-accent-soft)' : 'transparent',
                  borderLeft: !collapsed
                    ? isActive
                      ? '3px solid var(--color-accent)'
                      : '3px solid transparent'
                    : undefined,
                }}
              >
                <span className="shrink-0" aria-hidden="true">{item.icon}</span>
                {!collapsed && <span className="truncate">{label}</span>}
              </Link>
            )
          })}
        </nav>

        {/* Language Selector */}
        {!collapsed && (
          <div className="px-3 pb-2.5">
            <LanguageSwitcher compact className="w-full justify-between" />
          </div>
        )}

        {/* Session Runner Link */}
        <div className="px-2.5 pb-3">
          <Link
            href="/admin/sessions/new"
            className={`btn btn-primary w-full text-sm ${collapsed ? 'px-0' : ''}`}
            title={t('nav.startSession')}
            aria-label={t('nav.startSession')}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="6 3 20 12 6 21 6 3" />
            </svg>
            {!collapsed && <span>{t('nav.startSession')}</span>}
          </Link>
        </div>

        {/* Logout */}
        <div className="p-2.5" style={{ borderTop: '1px solid var(--border-default)' }}>
          <form action={logoutAction}>
            <button
              type="submit"
              className={`btn btn-ghost w-full text-sm ${collapsed ? 'justify-center px-0' : 'justify-start'}`}
              title={t('nav.logout')}
              aria-label={t('nav.logout')}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
              {!collapsed && <span>{t('nav.logout')}</span>}
            </button>
          </form>
        </div>
      </aside>

      {/* Main Content */}
      <main
        id="main-content"
        tabIndex={-1}
        className={`flex-1 min-h-screen transition-[margin-left] duration-200 outline-none ${
          collapsed ? 'ml-20' : 'ml-64'
        }`}
        style={{ background: 'var(--bg-primary)' }}
      >
        <div className="p-6 lg:p-8">{children}</div>
      </main>
    </div>
  )
}
