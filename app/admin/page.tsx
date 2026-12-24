import type { Metadata } from 'next'
import { prisma } from '@/app/lib/prisma'

export const metadata: Metadata = {
  title: 'Admin Dashboard | EMG Acquisition Guide',
}
import { ensureAdmin } from '@/app/lib/auth'
import Link from 'next/link'
import { Hand, BarChart3, CheckCircle2, RotateCw, Layers, Activity } from 'lucide-react'
import HardwareStatusCard from '@/app/components/admin/HardwareStatusCard'
import { getServerI18n } from '@/app/lib/i18n-server'

export default async function AdminDashboard() {
  await ensureAdmin()
  const { t, locale, getGestureLabel } = await getServerI18n()

  let [gestureCount, sessionCount, completedCount, activeConfig, recentSessions] = await Promise.all([
    prisma.gesture.count(),
    prisma.session.count(),
    prisma.session.count({ where: { status: 'completed' } }),
    prisma.sessionConfig.findFirst({ where: { isActive: true } }),
    prisma.session.findMany({
      take: 5,
      orderBy: { createdAt: 'desc' },
      include: { gesture: true, _count: { select: { events: true } } },
    }),
  ])

  // Ensure default config exists only if none is active
  if (!activeConfig && (await prisma.sessionConfig.count()) === 0) {
    activeConfig = await prisma.sessionConfig.create({
      data: {
        name: 'Default',
        preparationDuration: 3,
        actionDuration: 5,
        restDuration: 3,
        repetitionCount: 10,
        isActive: true,
      },
    })
  }

  const stats = [
    {
      label: t('dashboard.totalGestures'),
      value: gestureCount,
      icon: <Hand strokeWidth={1.5} className="w-8 h-8 opacity-90" />,
      color: 'var(--color-preparation)',
      href: '/admin/gestures',
    },
    {
      label: t('dashboard.totalSessions'),
      value: sessionCount,
      icon: <BarChart3 strokeWidth={1.5} className="w-8 h-8 opacity-90" />,
      color: 'var(--color-accent)',
      href: '/admin/sessions',
    },
    {
      label: t('dashboard.completedSessions'),
      value: completedCount,
      icon: <CheckCircle2 strokeWidth={1.5} className="w-8 h-8 opacity-90" />,
      color: 'var(--color-action)',
      href: '/admin/sessions',
    },
    {
      label: t('dashboard.repsPerGesture'),
      value: activeConfig?.repetitionCount ?? 10,
      icon: <RotateCw strokeWidth={1.5} className="w-8 h-8 opacity-90" />,
      color: 'var(--color-rest)',
      href: '/admin/config',
    },
  ]

  return (
    <div className="space-y-8 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>{t('dashboard.title')}</h1>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('dashboard.subtitle')}
        </p>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((stat) => (
          <Link key={stat.label} href={stat.href} className="glass-card p-5 block">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                  {stat.label}
                </p>
                <p className="mt-2 text-3xl font-bold" style={{ color: stat.color }}>
                  {stat.value}
                </p>
              </div>
              <div>{stat.icon}</div>
            </div>
          </Link>
        ))}
      </div>

      {/* Live Hardware & Bridge Status Monitor */}
      <HardwareStatusCard />

      {/* Quick Access Protocols: Rekap 24 Gesture & Audit */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Link
          href="/admin/participants"
          className="glass-card p-5 border-l-4 border-amber-400 flex items-center justify-between hover:scale-[1.01] transition-all"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center text-amber-300">
              <Layers size={22} />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white">{t('dashboard.portalTitle')}</h3>
              <p className="text-xs text-white/60">{t('dashboard.portalDesc')}</p>
            </div>
          </div>
          <span className="text-xs font-bold text-amber-300">{t('dashboard.portalCta')}</span>
        </Link>

        <Link
          href="/admin/status"
          className="glass-card p-5 border-l-4 border-teal-400 flex items-center justify-between hover:scale-[1.01] transition-all"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-teal-500/20 border border-teal-400/30 flex items-center justify-center text-teal-300">
              <Activity size={22} />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white">{t('dashboard.auditTitle')}</h3>
              <p className="text-xs text-white/60">{t('dashboard.auditDesc')}</p>
            </div>
          </div>
          <span className="text-xs font-bold text-teal-300">{t('dashboard.auditCta')}</span>
        </Link>
      </div>

      {/* Active Config */}
      {activeConfig && (
        <div className="glass-card p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
              {t('dashboard.activeConfig')}
            </h2>
            <Link href="/admin/config" className="text-sm" style={{ color: 'var(--color-accent)' }}>
              {t('dashboard.change')}
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: t('phase.preparation'), value: `${activeConfig.preparationDuration}s`, color: 'var(--color-preparation)' },
              { label: t('phase.action'), value: `${activeConfig.actionDuration}s`, color: 'var(--color-action)' },
              { label: t('phase.rest'), value: `${activeConfig.restDuration}s`, color: 'var(--color-rest)' },
              { label: t('phase.repetitions'), value: activeConfig.repetitionCount, color: 'var(--color-accent)' },
            ].map((item) => (
              <div key={item.label} className="text-center p-3 rounded-xl" style={{ background: 'var(--bg-primary)' }}>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{item.label}</p>
                <p className="text-xl font-bold mt-1" style={{ color: item.color }}>{item.value}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Sessions */}
      <div className="glass-card p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
            {t('dashboard.recentSessions')}
          </h2>
          <Link href="/admin/sessions" className="text-sm" style={{ color: 'var(--color-accent)' }}>
            {t('dashboard.viewAll')}
          </Link>
        </div>

        {recentSessions.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{t('dashboard.noSessions')}</p>
            <Link href="/admin/sessions/new" className="btn btn-primary mt-4 inline-flex">
              {t('dashboard.createSession')}
            </Link>
          </div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>{t('dashboard.colGesture')}</th>
                  <th>{t('dashboard.colParticipant')}</th>
                  <th>{t('dashboard.colStatus')}</th>
                  <th>{t('dashboard.colEvents')}</th>
                  <th>{t('dashboard.colTime')}</th>
                </tr>
              </thead>
              <tbody>
                {recentSessions.map((s) => (
                  <tr key={s.id}>
                    <td style={{ color: 'var(--text-primary)' }}>{getGestureLabel(s.gesture.name, s.gesture.label)}</td>
                    <td style={{ color: 'var(--text-secondary)' }}>{s.participantName || '-'}</td>
                    <td>
                      <span className={`badge ${
                        s.status === 'completed' ? 'badge-success' :
                        s.status === 'running' ? 'badge-info' :
                        s.status === 'aborted' ? 'badge-danger' : 'badge-neutral'
                      }`}>
                        {t(`status.${s.status}`)}
                      </span>
                    </td>
                    <td style={{ color: 'var(--text-secondary)' }}>{s._count.events}</td>
                    <td style={{ color: 'var(--text-muted)', fontSize: '13px' }}>
                      {new Date(s.createdAt).toLocaleDateString(locale, {
                        day: 'numeric', month: 'short', year: 'numeric',
                        hour: '2-digit', minute: '2-digit',
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
