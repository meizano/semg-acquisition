import type { Metadata } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import './globals.css'
import { getServerI18n, getServerTheme, readAppSettings } from '@/app/lib/i18n-server'
import { colorModeToMetaContent } from '@/app/lib/theme-shared'
import { I18nProvider } from '@/app/components/i18n/I18nProvider'
import { ThemeProvider } from '@/app/components/theme/ThemeProvider'
import { SrAnnouncerProvider } from '@/app/components/a11y/SrAnnouncer'

export const dynamic = 'force-dynamic'

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
})

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
})

export const metadata: Metadata = {
  title: 'EMG Acquisition Guide | Temporal Gesture Data System',
  description:
    'Multilingual guided temporal gesture sEMG acquisition system with hardware-timed 1000 Hz streaming.',
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const [i18n, theme] = await Promise.all([getServerI18n(), getServerTheme()])
  const { xrAccessibleMode } = readAppSettings()
  const metaColorScheme = colorModeToMetaContent(theme.colorMode)
  const initialResolvedMode = theme.colorMode === 'light' ? 'light' : 'dark'

  return (
    <html
      lang={i18n.lang}
      data-theme={theme.theme}
      data-color-mode={theme.colorMode}
      data-resolved-mode={initialResolvedMode}
      data-dark-plots={theme.darkPlots ? 'true' : 'false'}
      data-xr-mode={xrAccessibleMode ? 'true' : 'false'}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <meta name="color-scheme" content={metaColorScheme} />
      </head>
      <body className="min-h-full flex flex-col">
        <ThemeProvider initialTheme={theme} initialXrMode={xrAccessibleMode}>
          <I18nProvider
            initialLang={i18n.lang}
            initialLanguages={i18n.languages}
            initialDictionaries={i18n.dictionaries}
            initialGestureLabels={i18n.gestureLabels}
            fallbackCode={i18n.fallbackCode}
          >
            <SrAnnouncerProvider>{children}</SrAnnouncerProvider>
          </I18nProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
