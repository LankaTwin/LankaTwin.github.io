import { Link } from 'react-router-dom'
import { GAUGE_LEVELS } from '../lib/gauges'
import { bridgeName, bridgeSummary, sortBridges, type BridgeStatus } from '../lib/bridges'
import { fmt, inkOn } from '../lib/metrics'
import type { Key } from '../i18n/core'
import { useT } from '../i18n/useT'

/** Bridge watch at a glance: how many crossings are at each level, and the ones to watch. */
export default function BridgeStrip({ bridges, limit = 4 }: { bridges?: BridgeStatus[]; limit?: number }) {
  const { t, lang } = useT()
  if (!bridges?.some((b) => b.gauge)) return null
  const sum = bridgeSummary(bridges)
  const watch = sortBridges(bridges).filter((b) => !b.noData && (b.level !== 'normal' || b.outlook?.etaHours != null)).slice(0, limit)
  return (
    <section className="rounded-xl border border-line bg-surface p-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-semibold">{t('bridges.stripTitle')}</h2>
        <Link to="/bridges" className="inline-block py-1 text-xs font-medium text-lagoon hover:underline">{t('bridges.open')}</Link>
      </div>
      <div className="grid grid-cols-4 gap-1.5 text-center">
        {(['alert', 'minor', 'major'] as const).map((l) => (
          <div key={l} className="rounded-lg px-1 py-1.5" style={{ background: sum[l] ? GAUGE_LEVELS[l].color : undefined, color: sum[l] ? inkOn(GAUGE_LEVELS[l].color) : undefined }}>
            <div className="text-xl font-extrabold leading-none">{sum[l]}</div>
            <div className={`text-[11px] ${sum[l] ? '' : 'text-muted'}`}>{t(`gaugeLevel.${l}` as Key)}</div>
          </div>
        ))}
        <div className={`rounded-lg px-1 py-1.5 ${sum.rising ? 'bg-thambili-soft' : ''}`}>
          <div className="text-xl font-extrabold leading-none">{sum.rising}</div>
          <div className={`text-[11px] ${sum.rising ? '' : 'text-muted'}`}>{t('bridges.risingShort')}</div>
        </div>
      </div>
      {watch.length > 0 ? (
        <ul className="mt-2 space-y-1">
          {watch.map((b) => (
            <li key={b.bridge.id}>
              <Link to={`/bridges#${b.bridge.id}`} className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-sunken">
                <span className="min-w-0 truncate font-medium">{bridgeName(b.bridge, lang)}</span>
                <span className="shrink-0 text-xs font-semibold">
                  {b.level !== 'normal' ? t(`gaugeLevel.${b.level}` as Key) : t('bridges.inHours', { h: b.outlook!.etaHours! < 1 ? '<1' : fmt(b.outlook!.etaHours, 0) })}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-muted">{t('bridges.allClear', { n: sum.reporting })}</p>
      )}
    </section>
  )
}
