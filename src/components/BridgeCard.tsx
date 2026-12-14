import { Link } from 'react-router-dom'
import { ArrowDownRight, ArrowRight, ArrowUpRight, Clock, X } from 'lucide-react'
import { useT } from '../i18n/useT'
import { localeOf, type Key } from '../i18n/core'
import { bridgeName, type BridgeStatus } from '../lib/bridges'
import { GAUGE_LEVELS, type GaugeStation } from '../lib/gauges'
import { fmt, inkOn } from '../lib/metrics'
import { readingTime } from '../lib/time'

const H = 3_600_000

/** The last day of a gauge's level, with its alert, minor and major lines. */
export function LevelSparkline({ g, hours = 24, className = '' }: { g: GaugeStation; hours?: number; className?: string }) {
  const { t } = useT()
  const end = g.latest?.time ?? Date.now()
  const pts = g.series.filter((o) => o.level != null && o.time >= end - hours * H)
  if (pts.length < 2) return null
  const lines = (['alert', 'minor', 'major'] as const).map((l) => ({ l, v: g.thresholds[l] })).filter((x): x is { l: 'alert' | 'minor' | 'major'; v: number } => x.v != null)
  const vals = pts.map((o) => o.level!)
  let lo = Math.min(...vals), hi = Math.max(...vals)
  // Show the next line above the water too, so the gap to it is visible.
  const nextUp = lines.find((x) => x.v > hi)
  if (nextUp) hi = nextUp.v
  for (const x of lines) if (x.v >= lo && x.v <= hi) { lo = Math.min(lo, x.v); hi = Math.max(hi, x.v) }
  const pad = (hi - lo) * 0.12 || 0.5
  lo -= pad; hi += pad
  const W = 280, Hh = 64
  const x = (tm: number) => ((tm - (end - hours * H)) / (hours * H)) * W
  const y = (v: number) => Hh - ((v - lo) / (hi - lo)) * Hh
  const d = pts.map((o, i) => `${i ? 'L' : 'M'}${x(o.time).toFixed(1)},${y(o.level!).toFixed(1)}`).join('')
  return (
    <svg viewBox={`0 0 ${W} ${Hh}`} className={`h-16 w-full ${className}`} role="img" aria-label={t('bridge.chart', { h: hours })} preserveAspectRatio="none">
      {lines.filter((l) => l.v > lo && l.v < hi).map((l) => (
        <g key={l.l}>
          <line x1="0" x2={W} y1={y(l.v)} y2={y(l.v)} stroke={GAUGE_LEVELS[l.l].color} strokeWidth="1.2" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        </g>
      ))}
      <path d={`${d}L${x(pts.at(-1)!.time).toFixed(1)},${Hh}L${x(pts[0].time).toFixed(1)},${Hh}Z`} fill="var(--c-lagoon)" opacity=".12" />
      <path d={d} fill="none" stroke="var(--c-lagoon)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  )
}

export default function BridgeCard({ s, onClose, compact }: { s: BridgeStatus; onClose?: () => void; compact?: boolean }) {
  const { t, lang } = useT()
  const { bridge: b, gauge: g, outlook: o } = s
  const color = s.noData ? '#8a9399' : GAUGE_LEVELS[s.level].color
  const v = g?.latest?.level
  // Trend and rate come from the same three hours of readings, so they always agree.
  const r = o?.ratePerHour
  const trend = r != null ? (Math.abs(r) < 0.01 * (g?.unit === 'ft' ? 3.28 : 1) ? 'steady' : r > 0 ? 'up' : 'down') : g?.trend ?? null
  const Trend = !trend ? null : trend === 'up' ? ArrowUpRight : trend === 'down' ? ArrowDownRight : ArrowRight
  return (
    <article id={b.id} className="scroll-mt-20 rounded-xl border border-line bg-surface p-3.5" aria-labelledby={`${b.id}-h`}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 id={`${b.id}-h`} className="text-[15px] font-semibold leading-snug">{bridgeName(b, lang)}</h3>
          <p className="text-xs text-muted">{t('bridge.river', { river: b.river })}</p>
        </div>
        <span className="shrink-0 rounded-md px-2 py-0.5 text-xs font-bold" style={{ background: color, color: inkOn(color) }}>
          {s.noData ? t('gauge.stale') : t(`gaugeLevel.${s.level}` as Key)}
        </span>
        {onClose && <button onClick={onClose} aria-label={t('common.close')} className="-mr-1 rounded p-1 text-muted hover:bg-sunken hover:text-ink"><X className="size-4" /></button>}
      </div>

      {g && !s.noData && v != null ? (
        <>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold tabular-nums">{fmt(v, 2)}</span>
            <span className="text-sm text-muted">{g.unit}</span>
            {Trend && (
              <span className="flex items-center gap-0.5 text-xs font-medium text-muted">
                <Trend className="size-3.5" aria-hidden />
                {t(`gauge.trend.${trend}` as Key)}
                {trend !== 'steady' && o?.ratePerHour != null && <> · {t('bridge.rate', { r: `${o.ratePerHour > 0 ? '+' : ''}${fmt(o.ratePerHour, 2)}`, unit: g.unit })}</>}
              </span>
            )}
          </div>
          {o?.next && o.below != null && (
            <p className="mt-0.5 text-xs">{t('bridge.below', { d: fmt(o.below, 2), unit: g.unit, level: t(`gaugeLevel.${o.next.level}` as Key), at: fmt(o.next.at, 2) })}</p>
          )}
          {!o?.next && s.level === 'major' && <p className="mt-0.5 text-xs font-semibold text-rambutan">{t('bridge.aboveMajor')}</p>}
          {o?.etaHours != null && o.next && (
            <p className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-thambili-soft px-2 py-1.5 text-xs font-medium">
              <Clock className="mt-px size-3.5 shrink-0" aria-hidden />
              {t('bridge.eta', { level: t(`gaugeLevel.${o.next.level}` as Key), h: o.etaHours < 1 ? '<1' : fmt(o.etaHours, 0) })}
            </p>
          )}
          {!compact && <LevelSparkline g={g} className="mt-2" />}
          <p className="mt-1 text-[11px] text-muted">
            {t(b.at === 'site' ? 'bridge.gaugeAt' : 'bridge.gaugeUp', { gauge: g.name, km: fmt(s.distanceKm, 0) })} · {readingTime(g.latest!.time, localeOf(lang))}
          </p>
        </>
      ) : (
        <p className="mt-2 text-xs text-muted">{t('bridge.noData', { gauge: b.gauge })}</p>
      )}
      {g && (
        <Link to={`/gauges/${g.id}`} className="mt-2 inline-block text-xs font-medium text-lagoon hover:underline">{t('bridge.gaugeLink', { gauge: g.name })}</Link>
      )}
    </article>
  )
}
