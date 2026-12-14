import { afterEach, describe, expect, it, vi } from 'vitest'
import { beaufort, buildGrid, conditionsAt, fetchWeatherGrid, fromUV, GRID, gridPoints, islandSummary, sample, toUV, windAt, windColor, type GridSpec } from '../weatherGrid'
import { gaugeOutlook, type GaugeObs, type GaugeStation } from '../gauges'
import { BRIDGES, bridgeStatuses, bridgeSummary, km, sortBridges } from '../bridges'
import { buildAlerts } from '../alerts'

const H = 3_600_000

describe('wind vectors', () => {
  it('turns a direction the wind comes from into where it goes', () => {
    // A westerly (from 270°) blows towards the east.
    const [u, v] = toUV(10, 270)
    expect(u).toBeCloseTo(10)
    expect(v).toBeCloseTo(0)
    // A northerly blows south.
    const [u2, v2] = toUV(20, 0)
    expect(u2).toBeCloseTo(0)
    expect(v2).toBeCloseTo(-20)
  })

  it('round-trips through the vector', () => {
    for (const d of [0, 45, 135, 200, 270, 359]) {
      const [u, v] = toUV(15, d)
      expect(fromUV(u, v)).toBeCloseTo(d === 0 ? 0 : d, 5)
    }
  })

  it('classes wind on the Beaufort scale and colours it', () => {
    expect(beaufort(0)).toBe(0)
    expect(beaufort(5)).toBe(1)
    expect(beaufort(25)).toBe(4)
    expect(beaufort(120)).toBe(12)
    expect(windColor(0)).toBe('#3b78c9')
    expect(windColor(80)).toBe('#9b2f8f')
  })
})

// A tiny 2×2 grid, 1° apart, with every value given per corner.
const spec: GridSpec = { lon0: 80, lat0: 6, dLon: 1, dLat: 1, nx: 2, ny: 2 }
const loc = (speed: number, dir: number, cloud: number, rain = 0) => ({
  current: { time: '2026-12-14T17:15', wind_speed_10m: speed, wind_direction_10m: dir, wind_gusts_10m: speed * 1.5, cloud_cover: cloud, cloud_cover_low: cloud / 2, cloud_cover_mid: 10, cloud_cover_high: 20, precipitation: rain },
  hourly: {
    time: ['2026-12-14T17:00', '2026-12-14T18:00', '2026-12-14T19:00'],
    wind_speed_10m: [1, speed + 10, speed + 20], wind_direction_10m: [dir, dir, dir], wind_gusts_10m: [1, 2, 3],
    cloud_cover: [0, 50, 100], cloud_cover_low: [0, 0, 0], cloud_cover_mid: [0, 0, 0], cloud_cover_high: [0, 0, 0], precipitation: [0, 1, null],
  },
})

describe('weather grid', () => {
  const grid = buildGrid([loc(10, 270, 0), loc(20, 270, 100), loc(10, 270, 0), loc(20, 270, 100, 2)], spec)

  it('lays out 120 points over the island and its seas', () => {
    const pts = gridPoints()
    expect(pts).toHaveLength(GRID.nx * GRID.ny)
    expect(pts[0]).toEqual({ lat: 5, lon: 78.5 })
    expect(pts.at(-1)).toEqual({ lat: 10.5, lon: 83 })
  })

  it('makes "now" plus each later hour, skipping the hour already under way', () => {
    expect(grid.frames.map((f) => f.time)).toEqual(['2026-12-14T17:15', '2026-12-14T18:00', '2026-12-14T19:00'])
    expect(grid.frames[1].speed[0]).toBe(20)
    // Missing values stay missing rather than turning into zero.
    expect(Number.isNaN(grid.frames[2].rain[0])).toBe(true)
  })

  it('refuses an answer for the wrong number of points', () => {
    expect(() => buildGrid([loc(1, 1, 1)], spec)).toThrow(/Expected 4/)
  })

  it('interpolates between points and is empty outside the grid', () => {
    const f = grid.frames[0]
    expect(sample(f, 'cloud', 80.5, 6.5, spec)).toBeCloseTo(50)
    expect(sample(f, 'cloud', 81, 7, spec)).toBeCloseTo(100)
    expect(sample(f, 'cloud', 79, 6, spec)).toBeNaN()
    const w = windAt(f, 80.5, 6.5, spec)!
    expect(w.speed).toBeCloseTo(15)
    expect(w.dir).toBeCloseTo(270)
  })

  it('skips missing corners and re-weights the rest', () => {
    const f = grid.frames[2]
    expect(sample(f, 'rain', 80.5, 6.5, spec)).toBeNaN()
    const c = conditionsAt(grid.frames[0], 81, 7, spec)
    expect(c).toMatchObject({ cloud: 100, low: 50, mid: 10, high: 20, rain: 2 })
  })

  it('summarises the island with a vector-mean wind', () => {
    const pts = gridPoints()
    const many = buildGrid(pts.map((p) => loc(p.lon > 80.5 ? 30 : 10, 225, 60, p.lat < 7 ? 1 : 0)))
    const s = islandSummary(many.frames[0])
    expect(s.dir).toBe(225)
    expect(s.cloud).toBe(60)
    expect(s.maxGust?.kmh).toBe(45)
    expect(s.rainShare).toBeGreaterThan(0)
    expect(s.rainShare).toBeLessThan(100)
  })
})

describe('fetchWeatherGrid', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('asks Open-Meteo for every point at once, sea cells included', async () => {
    const pts = gridPoints()
    const fetch = vi.fn(async () => new Response(JSON.stringify(pts.map(() => loc(5, 90, 10))), { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    const g = await fetchWeatherGrid()
    expect(g.frames.length).toBe(3)
    const url = new URL((fetch.mock.calls[0] as unknown as [string])[0])
    expect(url.host).toBe('api.open-meteo.com')
    expect(url.searchParams.get('latitude')!.split(',')).toHaveLength(120)
    expect(url.searchParams.get('cell_selection')).toBe('nearest')
    expect(url.searchParams.get('current')).toContain('cloud_cover_low')
  })
})

// ---------- Gauge outlook and bridges ----------

const NOW = Date.UTC(2026, 11, 14, 10, 0)
const obs = (hoursAgo: number, level: number | null): GaugeObs => ({ time: NOW - hoursAgo * H, level, rain: 0 })
const gauge = (name: string, series: GaugeObs[], over: Partial<GaugeStation> = {}): GaugeStation => {
  const last = series.at(-1)!
  return {
    id: name.toLowerCase().replace(/\s+/g, '-'), name, basin: 'Kelani Ganga', lat: 6.9097, lon: 80.083126, unit: 'm', rainOnly: false,
    thresholds: { alert: 7, minor: 8, major: 10 }, series, latest: last, level: 'normal', change: null, trend: 'up',
    rain1h: null, rain24h: null, stale: false, ...over,
  }
}

describe('gauge outlook', () => {
  it('projects the time to the next level from the last three hours', () => {
    const g = gauge('Hanwella', [obs(4, 5), obs(3, 5.4), obs(2, 5.7), obs(1, 6.0), obs(0, 6.3)])
    const o = gaugeOutlook(g)
    expect(o.ratePerHour).toBeCloseTo(0.3)
    expect(o.next).toEqual({ level: 'alert', at: 7 })
    expect(o.below).toBeCloseTo(0.7)
    expect(o.etaHours).toBeCloseTo(2.3, 1)
    expect(o.risingFast).toBe(true)
  })

  it('projects nothing for a steady or falling river', () => {
    expect(gaugeOutlook(gauge('A', [obs(3, 6), obs(0, 6.01)])).etaHours).toBeNull()
    expect(gaugeOutlook(gauge('A', [obs(3, 6.5), obs(0, 6)])).etaHours).toBeNull()
  })

  it('ignores readings too old to say how fast it is rising', () => {
    expect(gaugeOutlook(gauge('A', [obs(9, 1), obs(0, 6.9)])).ratePerHour).toBeNull()
  })

  it('has nothing further above major flood level, and nothing for rain-only or stale gauges', () => {
    expect(gaugeOutlook(gauge('A', [obs(3, 9), obs(0, 11)])).next).toBeNull()
    expect(gaugeOutlook(gauge('A', [obs(1, 6), obs(0, 6.5)], { rainOnly: true })).ratePerHour).toBeNull()
    expect(gaugeOutlook(gauge('A', [obs(3, 5), obs(0, 6.5)], { stale: true })).etaHours).toBeNull()
  })

  it('scales the fast-rise rule for gauges read in feet', () => {
    const ft = gauge('Nagalagam Street', [obs(3, 2), obs(0, 2.9)], { unit: 'ft', thresholds: { alert: 4, minor: 5, major: 7 } })
    expect(gaugeOutlook(ft).risingFast).toBe(false)
    expect(gaugeOutlook(ft).etaHours).toBeCloseTo(3.7, 1)
  })
})

describe('bridges', () => {
  it('every bridge names a real department gauge and sits in Sri Lanka', () => {
    const known = ['Nagalagam Street', 'Hanwella', 'Peradeniya', 'Weraganthota', 'Manampitiya', 'Rathnapura', 'Putupaula', 'Baddegama', 'Thalgahagoda', 'Katharagama']
    for (const b of BRIDGES) {
      expect(known).toContain(b.gauge)
      expect(b.lat).toBeGreaterThan(5.9); expect(b.lat).toBeLessThan(9.9)
      expect(b.lon).toBeGreaterThan(79.6); expect(b.lon).toBeLessThan(81.95)
      expect(b.si).toMatch(/[඀-෿]/)
      expect(b.ta).toMatch(/[஀-௿]/)
    }
    expect(new Set(BRIDGES.map((b) => b.id)).size).toBe(BRIDGES.length)
  })

  it('measures distances on the globe', () => {
    expect(km({ lat: 6.9271, lon: 79.8612 }, { lat: 7.2906, lon: 80.6337 })).toBeCloseTo(94, 0)
  })

  it('takes its status from the gauge, and none from a stale or missing one', () => {
    const hanwella = gauge('Hanwella', [obs(1, 7.8), obs(0, 8.2)], { level: 'minor' })
    const peradeniya = gauge('Peradeniya', [obs(1, 4), obs(0, 9.5)], { level: 'major', stale: true })
    const xs = bridgeStatuses([hanwella, peradeniya])
    const kad = xs.find((s) => s.bridge.id === 'kaduwela')!
    expect(kad).toMatchObject({ level: 'minor', noData: false })
    expect(kad.distanceKm).toBeGreaterThan(5)
    expect(xs.find((s) => s.bridge.id === 'peradeniya')).toMatchObject({ level: 'normal', noData: true })
    expect(xs.find((s) => s.bridge.id === 'kalutara')).toMatchObject({ noData: true, gauge: undefined })
    expect(sortBridges(xs)[0].bridge.id).toBe('kaduwela')
    expect(bridgeSummary(xs)).toMatchObject({ total: BRIDGES.length, reporting: 1, minor: 1 })
  })

  it('warns early when a river is projected to reach a level at a bridge', () => {
    const g = gauge('Baddegama', [obs(3, 2.0), obs(2, 2.3), obs(1, 2.6), obs(0, 2.9)], { thresholds: { alert: 3.5, minor: 4, major: 5 }, basin: 'Gin Ganga' })
    const alerts = buildAlerts([], [], 'en', [g])
    const ids = alerts.map((a) => a.id).sort()
    expect(ids).toEqual(['bridge-rise-baddegama', 'bridge-rise-gintota', 'gauge-rise-baddegama'])
    const b = alerts.find((a) => a.id === 'bridge-rise-gintota')!
    expect(b).toMatchObject({ kind: 'bridge', level: 'watch', place: 'Gintota bridge' })
    expect(b.detail).toBe('Could reach Alert level in about 2 h · Baddegama gauge reads 2.90 m')
    expect(buildAlerts([], [], 'ta', [g]).find((a) => a.id === 'bridge-rise-gintota')!.place).toBe('கிந்தொட்ட பாலம்')
  })

  it('stays quiet for slow rises that will not reach a level within the outlook window', () => {
    const g = gauge('Baddegama', [obs(3, 1.0), obs(0, 1.2)], { thresholds: { alert: 3.5, minor: 4, major: 5 } })
    expect(buildAlerts([], [], 'en', [g])).toEqual([])
  })
})
