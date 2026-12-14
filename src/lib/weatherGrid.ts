// Wind, cloud and rain on a regular grid over Sri Lanka and its seas, for the animated map
// layers. One Open-Meteo call asks for every grid point at once (current conditions plus the
// next 48 hours); the map interpolates between points, so a coarse grid draws a smooth field.
import { fetchJson } from './api'

export const GRID = { lon0: 78.5, lat0: 5.0, dLon: 0.5, dLat: 0.5, nx: 10, ny: 12 } as const
export const GRID_VARS = [
  'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m',
  'cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high', 'precipitation',
] as const
export const GRID_HOURS = 48

export interface GridSpec { lon0: number; lat0: number; dLon: number; dLat: number; nx: number; ny: number }

/** One moment on the grid. Arrays run west to east, then south to north (index = j * nx + i). */
export interface GridFrame {
  /** Local Sri Lanka time, ISO without zone (as Open-Meteo returns it). */
  time: string
  /** Wind towards the east and the north, km/h. */
  u: Float32Array
  v: Float32Array
  speed: Float32Array
  /** Direction the wind blows from, degrees. */
  dir: Float32Array
  gust: Float32Array
  /** Cloud cover, 0–100 %: total, low, middle and high. */
  cloud: Float32Array
  low: Float32Array
  mid: Float32Array
  high: Float32Array
  /** Precipitation in the hour, mm. */
  rain: Float32Array
}

export interface WeatherGrid { spec: GridSpec; frames: GridFrame[] }

export const gridPoints = (g: GridSpec = GRID) => {
  const out: { lat: number; lon: number }[] = []
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) out.push({ lat: +(g.lat0 + j * g.dLat).toFixed(3), lon: +(g.lon0 + i * g.dLon).toFixed(3) })
  return out
}

/** Wind vector (towards east, towards north) from a meteorological speed and direction. */
export function toUV(speed: number, fromDeg: number): [number, number] {
  const r = (fromDeg * Math.PI) / 180
  return [-speed * Math.sin(r), -speed * Math.cos(r)]
}

/** Direction the wind blows from, degrees 0–360, from its vector. */
export function fromUV(u: number, v: number) {
  const d = (Math.atan2(-u, -v) * 180) / Math.PI
  return (d + 360) % 360
}

type Block = Record<string, (number | null)[] | string[] | undefined> & { time?: string[] }
interface Loc { current?: Record<string, number | string | null>; hourly?: Block }

const val = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : NaN)

/**
 * Shapes Open-Meteo's per-location answers into frames: frame 0 is "now" (the current block),
 * then each hour after it. Missing values become NaN and are skipped when sampling.
 */
export function buildGrid(locs: Loc[], spec: GridSpec = GRID, hours = GRID_HOURS): WeatherGrid {
  const n = spec.nx * spec.ny
  if (locs.length !== n) throw new Error(`Expected ${n} grid points, got ${locs.length}`)
  const nowTime = String(locs[0]?.current?.time ?? '')
  const ht = (locs[0]?.hourly?.time ?? []) as string[]
  // Hourly steps strictly after the current time.
  const steps: number[] = []
  for (let k = 0; k < ht.length && steps.length < hours; k++) if (!nowTime || ht[k] > nowTime) steps.push(k)
  const frame = (time: string, get: (loc: Loc, v: string) => number): GridFrame => {
    const f: GridFrame = {
      time, u: new Float32Array(n), v: new Float32Array(n), speed: new Float32Array(n), dir: new Float32Array(n), gust: new Float32Array(n),
      cloud: new Float32Array(n), low: new Float32Array(n), mid: new Float32Array(n), high: new Float32Array(n), rain: new Float32Array(n),
    }
    for (let i = 0; i < n; i++) {
      const L = locs[i]
      const s = get(L, 'wind_speed_10m'), d = get(L, 'wind_direction_10m')
      const [u, v] = Number.isFinite(s) && Number.isFinite(d) ? toUV(s, d) : [NaN, NaN]
      f.u[i] = u; f.v[i] = v; f.speed[i] = s; f.dir[i] = d
      f.gust[i] = get(L, 'wind_gusts_10m')
      f.cloud[i] = get(L, 'cloud_cover'); f.low[i] = get(L, 'cloud_cover_low'); f.mid[i] = get(L, 'cloud_cover_mid'); f.high[i] = get(L, 'cloud_cover_high')
      f.rain[i] = get(L, 'precipitation')
    }
    return f
  }
  const frames: GridFrame[] = []
  if (locs[0]?.current) frames.push(frame(nowTime, (L, v) => val(L.current?.[v])))
  for (const k of steps) frames.push(frame(ht[k], (L, v) => val((L.hourly?.[v] as (number | null)[] | undefined)?.[k])))
  return { spec, frames }
}

export async function fetchWeatherGrid(signal?: AbortSignal): Promise<WeatherGrid> {
  const pts = gridPoints()
  const p: Record<string, string | number> = {
    latitude: pts.map((x) => x.lat).join(','),
    longitude: pts.map((x) => x.lon).join(','),
    current: GRID_VARS.join(','),
    hourly: GRID_VARS.join(','),
    forecast_hours: GRID_HOURS + 1,
    timezone: 'Asia/Colombo',
    wind_speed_unit: 'kmh',
    cell_selection: 'nearest',
  }
  const url = `https://api.open-meteo.com/v1/forecast?${Object.entries(p).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}`
  const res = await fetchJson<Loc | Loc[]>('Open-Meteo Forecast', url, signal, 25000)
  return buildGrid(Array.isArray(res) ? res : [res])
}

// ---------- Sampling ----------

export type Field = 'u' | 'v' | 'speed' | 'gust' | 'cloud' | 'low' | 'mid' | 'high' | 'rain'

/**
 * Bilinear value at a point; NaN outside the grid or where every neighbour is missing.
 * Missing neighbours are left out and the rest re-weighted.
 */
export function sample(f: GridFrame, field: Field, lon: number, lat: number, g: GridSpec = GRID) {
  const x = (lon - g.lon0) / g.dLon
  const y = (lat - g.lat0) / g.dLat
  if (x < 0 || y < 0 || x > g.nx - 1 || y > g.ny - 1) return NaN
  const i = Math.min(Math.floor(x), g.nx - 2), j = Math.min(Math.floor(y), g.ny - 2)
  const fx = x - i, fy = y - j
  const a = f[field]
  const w = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy]
  const k = [j * g.nx + i, j * g.nx + i + 1, (j + 1) * g.nx + i, (j + 1) * g.nx + i + 1]
  let s = 0, ws = 0
  for (let q = 0; q < 4; q++) {
    const val = a[k[q]]
    if (Number.isFinite(val) && w[q] > 0) { s += val * w[q]; ws += w[q] }
  }
  return ws > 0 ? s / ws : NaN
}

/** Wind at a point: speed and the direction it blows from, from the interpolated vector. */
export function windAt(f: GridFrame, lon: number, lat: number, g: GridSpec = GRID) {
  const u = sample(f, 'u', lon, lat, g), v = sample(f, 'v', lon, lat, g)
  if (!Number.isFinite(u) || !Number.isFinite(v)) return null
  return { speed: Math.hypot(u, v), dir: fromUV(u, v), gust: sample(f, 'gust', lon, lat, g) }
}

/** Everything the map readout shows for one point. */
export function conditionsAt(f: GridFrame, lon: number, lat: number, g: GridSpec = GRID) {
  const wind = windAt(f, lon, lat, g)
  const cl = (x: number) => (Number.isFinite(x) ? Math.round(Math.min(100, Math.max(0, x))) : null)
  const rain = sample(f, 'rain', lon, lat, g)
  return {
    wind,
    cloud: cl(sample(f, 'cloud', lon, lat, g)),
    low: cl(sample(f, 'low', lon, lat, g)),
    mid: cl(sample(f, 'mid', lon, lat, g)),
    high: cl(sample(f, 'high', lon, lat, g)),
    rain: Number.isFinite(rain) ? Math.max(0, Math.round(rain * 10) / 10) : null,
  }
}

/** The island at a glance: mean wind (as a vector), strongest gust, mean cloud and rain area. */
export function islandSummary(f: GridFrame, g: GridSpec = GRID) {
  // Grid points over or right beside the island.
  const box = { w: 79.6, e: 81.95, s: 5.9, n: 9.85 }
  let su = 0, sv = 0, ss = 0, nw = 0, cloud = 0, nc = 0, wet = 0, nr = 0
  let gust = { v: -Infinity, lat: 0, lon: 0 }
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
    const lon = g.lon0 + i * g.dLon, lat = g.lat0 + j * g.dLat
    if (lon < box.w || lon > box.e || lat < box.s || lat > box.n) continue
    const k = j * g.nx + i
    if (Number.isFinite(f.u[k]) && Number.isFinite(f.v[k])) { su += f.u[k]; sv += f.v[k]; ss += f.speed[k]; nw++ }
    if (Number.isFinite(f.gust[k]) && f.gust[k] > gust.v) gust = { v: f.gust[k], lat, lon }
    if (Number.isFinite(f.cloud[k])) { cloud += f.cloud[k]; nc++ }
    if (Number.isFinite(f.rain[k])) { nr++; if (f.rain[k] >= 0.1) wet++ }
  }
  return {
    meanSpeed: nw ? Math.round(ss / nw) : null,
    dir: nw && Math.hypot(su, sv) > 0.5 ? Math.round(fromUV(su / nw, sv / nw)) : null,
    maxGust: Number.isFinite(gust.v) ? { kmh: Math.round(gust.v), lat: gust.lat, lon: gust.lon } : null,
    cloud: nc ? Math.round(cloud / nc) : null,
    rainShare: nr ? Math.round((wet / nr) * 100) : null,
  }
}

/** Beaufort force from km/h. */
export function beaufort(kmh: number) {
  const limits = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118]
  let b = 0
  while (b < limits.length && kmh >= limits[b]) b++
  return b
}

/** Colours for wind speed (km/h): calm blue, through green and yellow, to storm magenta. */
export const WIND_STEPS: [number, string][] = [
  [0, '#3b78c9'], [10, '#3fa3ad'], [20, '#5f9e4a'], [30, '#c99a1c'], [40, '#d9692a'], [55, '#c23a2e'], [75, '#9b2f8f'],
]

export function windColor(kmh: number) {
  let c = WIND_STEPS[0][1]
  for (const [at, col] of WIND_STEPS) if (kmh >= at) c = col
  return c
}
