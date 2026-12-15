import { GAUGE_LEVELS, type GaugeLevel } from '../lib/gauges'
import { inkOn } from '../lib/metrics'
import type { Key } from '../i18n/core'
import { useT } from '../i18n/useT'

/** The department's status colours, at the top of a map so the credits line never covers it. */
export default function GaugeLegend({ className = '' }: { className?: string }) {
  const { t } = useT()
  return (
    <div className={`pointer-events-none absolute top-2 left-2 z-[2] flex max-w-[calc(100%-3.5rem)] flex-wrap gap-1 rounded-lg bg-surface/95 p-1.5 shadow-md backdrop-blur ${className}`} aria-hidden>
      {(Object.keys(GAUGE_LEVELS) as GaugeLevel[]).map((k) => (
        <span key={k} className="rounded-[3px] px-1.5 py-0.5 text-[11px] font-semibold" style={{ background: GAUGE_LEVELS[k].color, color: inkOn(GAUGE_LEVELS[k].color) }}>{t(`gaugeLevel.${k}` as Key)}</span>
      ))}
      <span className="rounded-[3px] bg-[#8a9399] px-1.5 py-0.5 text-[11px] font-semibold text-white">{t('gauge.stale')}</span>
    </div>
  )
}
