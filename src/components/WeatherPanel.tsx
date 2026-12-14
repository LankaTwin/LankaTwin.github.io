import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, CloudRain, Cloud, Loader2, Pause, Play, Wind } from 'lucide-react'
import { useT } from '../i18n/useT'
import { localeOf } from '../i18n/core'
import { useSettings } from '../stores/settings'
import { beaufort, conditionsAt, islandSummary, windColor, WIND_STEPS, type WeatherGrid } from '../lib/weatherGrid'
import { compass, fmt, inkOn } from '../lib/metrics'
import { dayName, timeAgo } from '../lib/time'

/** A compass rose with an arrow pointing where the wind is going (it blows from `dir`). */
export function WindCompass({ dir, speed, size = 44 }: { dir: number | null; speed?: number | null; size?: number }) {
  const { t } = useT()
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" role="img" aria-label={dir == null ? t('wx.calm') : t('wx.fromDir', { dir: compass(dir), deg: Math.round(dir) })} className="shrink-0">
      <circle cx="22" cy="22" r="20" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="1.5" />
      {['N', 'E', 'S', 'W'].map((d, i) => (
        <text key={d} x={22 + 15.5 * Math.sin((i * Math.PI) / 2)} y={22 - 15.5 * Math.cos((i * Math.PI) / 2) + 2.6} fontSize="7" textAnchor="middle" fill="currentColor" opacity=".55" fontWeight="700">{d}</text>
      ))}
      {dir != null && (
        <g transform={`rotate(${(dir + 180) % 360} 22 22)`}>
          <path d="M22 8 L27 19 L23.2 17.6 L23.2 34 L20.8 34 L20.8 17.6 L17 19 Z" fill={speed != null ? windColor(speed) : 'currentColor'} stroke="var(--c-surface)" strokeWidth=".8" />
        </g>
      )}
    </svg>
  )
}

/** Sri Lanka time, ticking every second. */
export function LiveClock({ className = '' }: { className?: string }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(id) }, [])
  const hm = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Asia/Colombo' })
  return <time dateTime={now.toISOString()} className={`font-mono tabular-nums ${className}`}>{hm}</time>
}

interface Props {
  grid?: WeatherGrid
  loading: boolean
  error: boolean
  updatedAt: number
  index: number
  setIndex: (i: number) => void
  hover: { lat: number; lon: number } | null
}

export default function WeatherPanel({ grid, loading, error, updatedAt, index, setIndex, hover }: Props) {
  const { t, lang } = useT()
  const s = useSettings()
  const [open, setOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 640)
  const [playing, setPlaying] = useState(false)
  const frames = grid?.frames ?? []
  const n = frames.length
  const f = frames[Math.min(index, n - 1)]

  // Play steps an hour every 0.9 s and loops back to now.
  useEffect(() => {
    if (!playing || n < 2) return
    const id = setInterval(() => setIndex((index + 1) % n), 900)
    return () => clearInterval(id)
  }, [playing, index, n, setIndex])

  const label = (i: number) => {
    const fr = frames[i]
    if (!fr) return ''
    const day = fr.time.slice(0, 10)
    return `${i === 0 ? `${t('common.now')} · ` : `${dayName(day, localeOf(lang))} `}${fr.time.slice(11, 16)}`
  }

  const here = f && hover ? conditionsAt(f, hover.lon, hover.lat, grid!.spec) : null
  const island = f ? islandSummary(f, grid!.spec) : null
  const any = s.showWind || s.showClouds || s.showRain

  const Toggle = ({ on, set, icon: Icon, text }: { on: boolean; set: (v: boolean) => void; icon: typeof Wind; text: string }) => (
    <button type="button" aria-pressed={on} onClick={() => set(!on)}
      className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${on ? 'bg-lagoon text-white' : 'bg-sunken text-muted hover:text-ink'}`}>
      <Icon className="size-3.5" aria-hidden /> {text}
    </button>
  )

  return (
    <section aria-label={t('wx.title')} className="pointer-events-auto w-[min(300px,calc(100vw-1rem))] rounded-xl bg-surface/95 text-ink shadow-md backdrop-blur">
      <header className="flex items-center gap-2 px-3 pt-2 pb-1">
        <span className="relative flex size-2" aria-hidden>
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-paddy opacity-60 motion-reduce:animate-none" />
          <span className="relative inline-flex size-2 rounded-full bg-paddy" />
        </span>
        <h2 className="flex-1 text-sm font-semibold">{t('wx.title')}</h2>
        <LiveClock className="text-xs text-muted" />
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={t(open ? 'wx.collapse' : 'wx.expand')} className="rounded p-0.5 text-muted hover:text-ink">
          {open ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
        </button>
      </header>
      <div className="flex flex-wrap gap-1 px-3 pb-2">
        <Toggle on={s.showWind} set={s.setShowWind} icon={Wind} text={t('wx.wind')} />
        <Toggle on={s.showClouds} set={s.setShowClouds} icon={Cloud} text={t('wx.clouds')} />
        <Toggle on={s.showRain} set={s.setShowRain} icon={CloudRain} text={t('wx.rain')} />
      </div>
      {open && any && (
        <div className="space-y-2 border-t border-line px-3 py-2">
          {error && !grid && <p className="text-xs text-rambutan">{t('wx.error')}</p>}
          {loading && !grid && <p className="flex items-center gap-1.5 text-xs text-muted"><Loader2 className="size-3.5 animate-spin" aria-hidden /> {t('common.loading')}</p>}
          {f && (
            <>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setPlaying((p) => !p)} aria-label={t(playing ? 'wx.pause' : 'wx.play')} className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-canvas hover:opacity-90">
                  {playing ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
                </button>
                <input type="range" min={0} max={Math.max(0, n - 1)} value={Math.min(index, n - 1)} onChange={(e) => { setPlaying(false); setIndex(+e.target.value) }}
                  aria-label={t('wx.timeline')} aria-valuetext={label(index)} className="min-w-0 flex-1 accent-[var(--c-lagoon)]" />
                <button type="button" onClick={() => { setPlaying(false); setIndex(0) }} disabled={index === 0} className="rounded px-1.5 py-0.5 text-xs font-medium text-lagoon disabled:text-muted">{t('common.now')}</button>
              </div>
              <p className="flex items-baseline justify-between text-xs">
                <b className="font-semibold" aria-live="polite">{label(index)}</b>
                <span className="text-muted">{index === 0 ? t('common.updated', { ago: timeAgo(updatedAt, localeOf(lang)) }) : t('wx.forecast')}</span>
              </p>

              {here ? (
                <Readout title={t('wx.atPointer')} wind={here.wind} cloud={here.cloud} rain={here.rain} layers={{ low: here.low, mid: here.mid, high: here.high }} />
              ) : island ? (
                <Readout title={t('wx.island')} wind={island.meanSpeed != null ? { speed: island.meanSpeed, dir: island.dir, gust: island.maxGust?.kmh ?? NaN } : null} cloud={island.cloud} rain={null} rainShare={island.rainShare} />
              ) : null}

              {s.showWind && (
                <div>
                  <div className="flex overflow-hidden rounded" aria-hidden>
                    {WIND_STEPS.map(([at, c]) => <span key={at} className="flex-1 py-0.5 text-center text-[10px] font-semibold" style={{ background: c, color: inkOn(c) }}>{at}</span>)}
                  </div>
                  <p className="mt-0.5 text-[10px] text-muted">{t('wx.legend')}</p>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}

function Readout({ title, wind, cloud, rain, rainShare, layers }: {
  title: string
  wind: { speed: number; dir: number | null; gust: number } | null
  cloud: number | null
  rain: number | null
  rainShare?: number | null
  layers?: { low: number | null; mid: number | null; high: number | null }
}) {
  const { t } = useT()
  return (
    <div className="flex items-center gap-2.5 rounded-lg bg-sunken px-2 py-1.5">
      <WindCompass dir={wind?.dir ?? null} speed={wind?.speed} />
      <div className="min-w-0 flex-1 text-xs leading-snug">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">{title}</p>
        {wind ? (
          <p>
            <b className="text-sm font-bold">{fmt(wind.speed)}</b> km/h {wind.dir != null && <>{t('wx.from', { dir: compass(wind.dir) })} </>}
            <span className="text-muted">· {t('wx.beaufort', { n: beaufort(wind.speed) })}</span>
            {Number.isFinite(wind.gust) && <span className="block text-muted">{t('wx.gusts', { g: fmt(wind.gust) })}</span>}
          </p>
        ) : <p className="text-muted">—</p>}
        <p className="text-muted">
          {cloud != null && <>{t('wx.cloudCover', { n: cloud })}</>}
          {layers && layers.low != null && <> ({t('wx.layers', { low: layers.low, mid: layers.mid ?? 0, high: layers.high ?? 0 })})</>}
          {rain != null && <> · {t('wx.rainRate', { mm: fmt(rain, 1) })}</>}
          {rainShare != null && <> · {t('wx.rainShare', { n: rainShare })}</>}
        </p>
      </div>
    </div>
  )
}
