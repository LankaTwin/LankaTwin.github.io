import { useEffect, useMemo } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Bell, ExternalLink } from 'lucide-react'
import MapView from '../components/MapView'
import GaugeLegend from '../components/GaugeLegend'
import BridgeCard from '../components/BridgeCard'
import EmergencyContacts from '../components/EmergencyContacts'
import { ShareButton } from '../components/Share'
import { Freshness, SourceProblem, Skeleton } from '../components/ui'
import { useTitle } from '../hooks/useApp'
import { useGauges } from '../hooks/useGauges'
import { bridgeStatuses, bridgeSummary, sortBridges } from '../lib/bridges'
import { GAUGE_LEVELS, OFFICIAL_DASHBOARD } from '../lib/gauges'
import { inkOn } from '../lib/metrics'
import type { Key } from '../i18n/core'
import { useT } from '../i18n/useT'

export default function BridgesPage() {
  const { t } = useT()
  useTitle(t('bridges.title'))
  const { gauges, query, updatedAt } = useGauges()
  const loc = useLocation()
  const nav = useNavigate()
  const list = useMemo(() => sortBridges(bridgeStatuses(gauges)), [gauges])
  // The map shows only what the bridges are read from: a gauge at the bridge sits
  // under its bridge marker, so only gauges upstream of a bridge get their own dot.
  const feeding = useMemo(() => {
    const ids = new Set(list.filter((s) => s.gauge && (s.distanceKm ?? 0) >= 1).map((s) => s.gauge!.id))
    return gauges?.filter((g) => ids.has(g.id))
  }, [gauges, list])
  const sum = useMemo(() => bridgeSummary(list), [list])
  const sel = loc.hash.slice(1) || undefined

  // Open on the bridge in the link (/bridges#kalutara) once its card exists.
  useEffect(() => {
    if (!sel || !gauges) return
    document.getElementById(sel)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [sel, gauges])

  const kpi = (label: string, value: number | undefined, color?: string) => (
    <div className="rounded-xl border border-line px-3 py-2.5" style={{ background: value && color ? color : undefined, color: value && color ? inkOn(color) : undefined }}>
      <div className="text-2xl font-extrabold leading-none">{value ?? '—'}</div>
      <div className={`mt-1 text-xs ${value && color ? '' : 'text-muted'}`}>{label}</div>
    </div>
  )

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-3 py-4 sm:px-4 sm:py-6 2xl:max-w-[1720px] 2xl:px-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 max-w-3xl">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{t('bridges.title')}</h1>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-rambutan px-2 py-0.5 text-[11px] font-bold tracking-wide text-white">
              <span className="size-1.5 animate-pulse rounded-full bg-white" aria-hidden /> {t('live.badge')}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted">{t('bridges.intro')}</p>
          <p className="mt-1 text-xs text-muted"><Freshness at={updatedAt} fetching={query.isFetching} /></p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <ShareButton title={t('bridges.title')} path="/bridges" />
          <Link to="/alerts" className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium hover:bg-sunken">
            <Bell className="size-4" aria-hidden /> {t('bridges.notify')}
          </Link>
          <a href={OFFICIAL_DASHBOARD} className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium hover:bg-sunken">
            <ExternalLink className="size-4" aria-hidden /> {t('gauges.official')}
          </a>
        </div>
      </header>

      {query.error && <SourceProblem error={query.error} onRetry={() => query.refetch()} />}

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-3" aria-label={t('bridges.kpis')}>
        {kpi(t('bridges.kpi.reporting', { total: sum.total }), gauges ? sum.reporting : undefined)}
        {(['alert', 'minor', 'major'] as const).map((l) => <div key={l}>{kpi(t(`gaugeLevel.${l}` as Key), gauges ? sum[l] : undefined, GAUGE_LEVELS[l].color)}</div>)}
        <div className="col-span-2 sm:col-span-1">{kpi(t('bridges.kpi.rising'), gauges ? sum.rising : undefined, '#f08a0e')}</div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="relative h-[46vh] min-h-[320px] overflow-hidden rounded-xl border border-line lg:sticky lg:top-4 lg:h-[calc(100vh-10rem)]">
          <MapView gauges={feeding} bridges={list} force={{ gauges: true, bridges: true }} selected={sel}
            onSelect={(id, k) => (k === 'bridge' ? nav(`/bridges#${id}`, { replace: true }) : k === 'gauge' ? nav(`/gauges/${id}`) : undefined)}
            className="absolute inset-0" />
          <GaugeLegend />
        </div>
        <section aria-label={t('bridges.listLabel')}>
          {!gauges ? (
            <div className="grid gap-3 sm:grid-cols-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-48" />)}</div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {list.map((s) => (
                <div key={s.bridge.id} className={sel === s.bridge.id ? 'rounded-xl ring-2 ring-ink' : ''}><BridgeCard s={s} /></div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="space-y-2 rounded-xl border border-line bg-surface p-4 text-sm">
        <h2 className="text-base font-semibold">{t('bridges.howTitle')}</h2>
        <p className="text-muted">{t('bridges.how')}</p>
        <p className="text-muted">{t('bridges.caveat')}</p>
      </section>
      <section>
        <h2 className="mb-2 text-base font-semibold">{t('bridges.emergency')}</h2>
        <EmergencyContacts />
      </section>
    </div>
  )
}
