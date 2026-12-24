import Link from 'next/link'
import { TimerReset, BarChart3, Radio } from 'lucide-react'
import { getServerI18n } from '@/app/lib/i18n-server'
import LanguageSwitcher from '@/app/components/i18n/LanguageSwitcher'

export default async function HomePage() {
  const { t } = await getServerI18n()
  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--bg-primary)' }}>
      <a href="#main-content" className="skip-link visually-hidden">
        {t('a11y.skipToContent')}
      </a>
      {/* Background Effects */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
        <div
          className="absolute top-1/4 right-1/4 w-96 h-96 rounded-full opacity-5"
          style={{ background: 'radial-gradient(circle, var(--color-accent), transparent)' }}
        />
        <div
          className="absolute bottom-1/4 left-1/4 w-80 h-80 rounded-full opacity-5"
          style={{ background: 'radial-gradient(circle, var(--color-preparation), transparent)' }}
        />
        <div
          className="absolute top-1/2 left-1/2 w-64 h-64 rounded-full opacity-5"
          style={{ background: 'radial-gradient(circle, var(--color-action), transparent)' }}
        />
      </div>

      {/* Header */}
      <header className="relative z-10 flex items-center justify-between px-8 py-5">
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center"
            style={{
              background: 'linear-gradient(135deg, var(--color-accent), var(--color-preparation))',
              boxShadow: '0 4px 16px rgba(20, 184, 166, 0.3)',
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
            </svg>
          </div>
          <div>
            <h1 className="font-bold text-base" style={{ color: 'var(--text-primary)' }}>{t('app.title')}</h1>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('app.subtitle')}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <LanguageSwitcher />
          <Link href="/login" className="btn btn-secondary text-sm">
            {t('nav.adminLogin')}
          </Link>
        </div>
      </header>

      {/* Hero */}
      <main id="main-content" tabIndex={-1} className="relative z-10 flex-1 flex items-center justify-center px-6 outline-none">
        <div className="text-center max-w-2xl">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full mb-6 text-xs font-medium"
            style={{ background: 'rgba(20, 184, 166, 0.1)', border: '1px solid rgba(20, 184, 166, 0.2)', color: 'var(--color-accent)' }}>
            <span className="w-1.5 h-1.5 rounded-full animate-pulse-glow" style={{ background: 'var(--color-accent)' }} />
            {t('home.badge')}
          </div>

          <h2
            className="text-4xl sm:text-5xl font-bold leading-tight mb-6"
            style={{ color: 'var(--text-primary)' }}
          >
            {t('home.headingPrefix')}{' '}
            <span style={{
              background: 'linear-gradient(135deg, var(--color-accent), var(--color-preparation))',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}>
              {t('home.headingHighlight')}
            </span>
          </h2>

          <p className="text-lg mb-10 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {t('home.description')}
          </p>

          {/* Phase Cycle Visualization */}
          <div className="flex items-center justify-center gap-4 mb-10">
            <div className="glass-card px-5 py-3 text-center">
              <div className="w-3 h-3 rounded-full mx-auto mb-2" style={{ background: 'var(--color-preparation)' }} />
              <p className="text-xs font-semibold" style={{ color: 'var(--color-preparation)' }}>{t('home.phasePrep')}</p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{t('home.phasePrepSub')}</p>
            </div>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2">
              <path d="M5 12h14" /><path d="m12 5 7 7-7 7" />
            </svg>
            <div className="glass-card px-5 py-3 text-center">
              <div className="w-3 h-3 rounded-full mx-auto mb-2" style={{ background: 'var(--color-action)' }} />
              <p className="text-xs font-semibold" style={{ color: 'var(--color-action)' }}>{t('home.phaseAction')}</p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{t('home.phaseActionSub')}</p>
            </div>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2">
              <path d="M5 12h14" /><path d="m12 5 7 7-7 7" />
            </svg>
            <div className="glass-card px-5 py-3 text-center">
              <div className="w-3 h-3 rounded-full mx-auto mb-2" style={{ background: 'var(--color-rest)' }} />
              <p className="text-xs font-semibold" style={{ color: 'var(--color-rest)' }}>{t('home.phaseRest')}</p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{t('home.phaseRestSub')}</p>
            </div>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" className="rotate-180">
              <path d="M3 12a9 9 0 1 0 9-9" /><path d="M3 3v4h4" />
            </svg>
          </div>

          {/* CTAs */}
          <div className="flex items-center justify-center gap-4">
            <Link href="/session" className="btn btn-primary text-base px-8 py-3">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polygon points="6 3 20 12 6 21 6 3" />
              </svg>
              {t('home.ctaStart')}
            </Link>
            <Link href="/admin" className="btn btn-secondary text-base px-8 py-3">
              {t('home.ctaAdmin')}
            </Link>
          </div>
        </div>
      </main>

      {/* Footer Features */}
      <footer className="relative z-10 px-6 pb-8">
        <div className="max-w-4xl mx-auto grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[
            {
              icon: <TimerReset strokeWidth={1.5} className="w-8 h-8 mb-2 mx-auto" style={{ color: 'var(--color-preparation)' }} />,
              title: t('home.feat1Title'),
              desc: t('home.feat1Desc'),
            },
            {
              icon: <BarChart3 strokeWidth={1.5} className="w-8 h-8 mb-2 mx-auto" style={{ color: 'var(--color-action)' }} />,
              title: t('home.feat2Title'),
              desc: t('home.feat2Desc'),
            },
            {
              icon: <Radio strokeWidth={1.5} className="w-8 h-8 mb-2 mx-auto" style={{ color: 'var(--color-accent)' }} />,
              title: t('home.feat3Title'),
              desc: t('home.feat3Desc'),
            },
          ].map((feat) => (
            <div key={feat.title} className="glass-card p-5 text-center">
              <div>{feat.icon}</div>
              <h3 className="text-sm font-semibold mt-2" style={{ color: 'var(--text-primary)' }}>{feat.title}</h3>
              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{feat.desc}</p>
            </div>
          ))}
        </div>
      </footer>
    </div>
  )
}
