// Animated weather over the map: wind as flowing particle trails, clouds as soft drifting
// shapes whose density follows the forecast cloud cover, and rain as falling streaks where the
// model has rain. Three canvases sit between the basemap and the markers and never take clicks.
//
// Everything is placed in geographic coordinates and projected every frame, so the effects stay
// on the ground as the map pans and zooms. The map is never rotated or tilted (MapView turns
// both off), which lets one unproject per column and per row cover the whole cloud raster.
import type { Map as MLMap } from 'maplibre-gl'
import { GRID, sample, windColor, type GridFrame, type GridSpec } from './weatherGrid'

export interface FxLayers { wind: boolean; clouds: boolean; rain: boolean }

interface Particle { lon: number; lat: number; age: number; life: number }
interface Drop { x: number; y: number; vx: number; vy: number; life: number; len: number }

const NOISE = 128
/** A smooth, tileable value-noise texture: sampled at two scales it makes cloud shapes. */
function makeNoise(seed = 7) {
  let s = seed
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  const base = (cell: number) => {
    const n = NOISE / cell
    const lattice = Float32Array.from({ length: n * n }, rnd)
    const out = new Float32Array(NOISE * NOISE)
    const fade = (t: number) => t * t * (3 - 2 * t)
    for (let y = 0; y < NOISE; y++) for (let x = 0; x < NOISE; x++) {
      const gx = x / cell, gy = y / cell
      const x0 = Math.floor(gx), y0 = Math.floor(gy)
      const fx = fade(gx - x0), fy = fade(gy - y0)
      const at = (i: number, j: number) => lattice[((j % n) + n) % n * n + (((i % n) + n) % n)]
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx
      const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx
      out[y * NOISE + x] = a + (b - a) * fy
    }
    return out
  }
  const octaves: [number, number][] = [[32, 0.5], [16, 0.25], [8, 0.15], [4, 0.1]]
  const sum = new Float32Array(NOISE * NOISE)
  for (const [cell, amp] of octaves) { const o = base(cell); for (let i = 0; i < sum.length; i++) sum[i] += o[i] * amp }
  return sum
}

/** Bilinear read of the wrapped noise texture. */
function noiseAt(tex: Float32Array, x: number, y: number) {
  x = ((x % NOISE) + NOISE) % NOISE
  y = ((y % NOISE) + NOISE) % NOISE
  const x0 = Math.floor(x), y0 = Math.floor(y)
  const x1 = (x0 + 1) % NOISE, y1 = (y0 + 1) % NOISE
  const fx = x - x0, fy = y - y0
  const a = tex[y0 * NOISE + x0] + (tex[y0 * NOISE + x1] - tex[y0 * NOISE + x0]) * fx
  const b = tex[y1 * NOISE + x0] + (tex[y1 * NOISE + x1] - tex[y1 * NOISE + x0]) * fx
  return a + (b - a) * fy
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

export class WeatherFx {
  private map: MLMap
  private cloudCv: HTMLCanvasElement
  private windCv: HTMLCanvasElement
  private rainCv: HTMLCanvasElement
  private small = document.createElement('canvas')
  private frame: GridFrame | null = null
  private spec: GridSpec = GRID
  private layers: FxLayers = { wind: true, clouds: true, rain: true }
  private dark = false
  private particles: Particle[] = []
  private drops: Drop[] = []
  private raf = 0
  private last = 0
  private lastCloud = 0
  private t0 = performance.now()
  private dpr = Math.min(2, window.devicePixelRatio || 1)
  private noise = makeNoise()
  private reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  /** Mean steering wind (km/h) the cloud field drifts with. */
  private steer: [number, number] = [0, 0]
  private ro: ResizeObserver
  private moving = false

  constructor(map: MLMap) {
    this.map = map
    const make = (cls: string) => {
      const c = document.createElement('canvas')
      c.className = `lt-fx ${cls}`
      c.setAttribute('aria-hidden', 'true')
      return c
    }
    this.cloudCv = make('lt-fx-clouds')
    this.windCv = make('lt-fx-wind')
    this.rainCv = make('lt-fx-rain')
    // Straight after the map canvas: above the basemap and raster overlays, below every marker.
    const mapCanvas = map.getCanvas()
    mapCanvas.after(this.cloudCv, this.rainCv, this.windCv)
    this.resize()
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(map.getContainer())
    map.on('move', this.onMove)
    map.on('movestart', this.onMoveStart)
    map.on('moveend', this.onMoveEnd)
    this.raf = requestAnimationFrame(this.tick)
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    this.map.off('move', this.onMove)
    this.map.off('movestart', this.onMoveStart)
    this.map.off('moveend', this.onMoveEnd)
    this.cloudCv.remove(); this.windCv.remove(); this.rainCv.remove()
  }

  setFrame(frame: GridFrame | null, spec: GridSpec = GRID) {
    this.frame = frame
    this.spec = spec
    // Clouds drift with the average wind over the grid (a stand-in for the steering flow).
    let su = 0, sv = 0, n = 0
    if (frame) for (let i = 0; i < frame.u.length; i++) if (Number.isFinite(frame.u[i]) && Number.isFinite(frame.v[i])) { su += frame.u[i]; sv += frame.v[i]; n++ }
    this.steer = n ? [su / n, sv / n] : [0, 0]
    this.lastCloud = 0
    this.redrawStatic()
  }

  setLayers(l: FxLayers) {
    this.layers = l
    if (!l.wind) this.clear(this.windCv)
    if (!l.rain) { this.clear(this.rainCv); this.drops = [] }
    if (!l.clouds) this.clear(this.cloudCv)
    this.lastCloud = 0
    this.redrawStatic()
  }

  setTheme(dark: boolean) {
    this.dark = dark
    this.lastCloud = 0
    this.redrawStatic()
  }

  // ---------- plumbing ----------

  private resize = () => {
    const box = this.map.getContainer()
    const w = box.clientWidth, h = box.clientHeight
    for (const c of [this.cloudCv, this.windCv, this.rainCv]) {
      c.width = Math.max(1, Math.round(w * this.dpr))
      c.height = Math.max(1, Math.round(h * this.dpr))
      c.style.width = `${w}px`
      c.style.height = `${h}px`
    }
    this.particles = []
    this.lastCloud = 0
    this.redrawStatic()
  }

  private onMoveStart = () => { this.moving = true }
  private onMoveEnd = () => { this.moving = false; this.lastCloud = 0; this.redrawStatic() }
  private onMove = () => {
    // Trails drawn for the old view would smear; start them again.
    this.clear(this.windCv)
    this.clear(this.rainCv)
    this.drops = []
    if (this.reduced) this.redrawStatic()
  }

  private clear(c: HTMLCanvasElement) { c.getContext('2d')?.clearRect(0, 0, c.width, c.height) }

  /** With reduced motion nothing animates: one still picture per change. */
  private redrawStatic() {
    if (!this.reduced) return
    this.drawClouds(0)
    this.drawWindArrows()
    this.clear(this.rainCv)
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick)
    if (this.reduced || !this.frame) return
    const dt = Math.min(64, now - (this.last || now))
    this.last = now
    // Clouds change slowly: 12 frames a second is smooth enough and keeps phones cool.
    if (this.layers.clouds && now - this.lastCloud > (this.moving ? 50 : 83)) {
      this.lastCloud = now
      this.drawClouds((now - this.t0) / 1000)
    }
    if (this.layers.wind) this.stepWind(dt)
    if (this.layers.rain) this.stepRain(dt)
  }

  // ---------- clouds ----------

  private drawClouds(seconds: number) {
    const ctx = this.cloudCv.getContext('2d')
    if (!ctx) return
    const f = this.frame
    if (!f || !this.layers.clouds) { ctx.clearRect(0, 0, this.cloudCv.width, this.cloudCv.height); return }
    const W = this.cloudCv.width / this.dpr, H = this.cloudCv.height / this.dpr
    const scale = 4 // one cloud pixel per 4 screen pixels, smoothed when drawn up
    const w = Math.max(2, Math.ceil(W / scale)), h = Math.max(2, Math.ceil(H / scale))
    if (this.small.width !== w || this.small.height !== h) { this.small.width = w; this.small.height = h }
    const sctx = this.small.getContext('2d')
    if (!sctx) return
    const img = sctx.createImageData(w, h)
    const d = img.data
    const lons = new Float32Array(w), lats = new Float32Array(h)
    for (let x = 0; x < w; x++) lons[x] = this.map.unproject([x * scale, 0]).lng
    for (let y = 0; y < h; y++) lats[y] = this.map.unproject([0, y * scale]).lat
    // The pattern moves with the wind: km/h to degrees per second, sped up so the drift reads
    // as motion (a cloud really takes hours to cross the island).
    const speedUp = 240
    const kmPerDeg = 111
    const ox = (-this.steer[0] / 3600 / kmPerDeg) * seconds * speedUp
    const oy = (-this.steer[1] / 3600 / kmPerDeg) * seconds * speedUp
    // Noise texture units per degree: big shapes ~40 km, detail ~10 km.
    const s1 = 20, s2 = 52
    const dark = this.dark
    const g = this.spec
    const lonMax = g.lon0 + (g.nx - 1) * g.dLon, latMax = g.lat0 + (g.ny - 1) * g.dLat
    for (let y = 0; y < h; y++) {
      const lat = lats[y]
      for (let x = 0; x < w; x++) {
        const lon = lons[x]
        const p = (y * w + x) * 4
        const cover = sample(f, 'cloud', lon, lat, g)
        if (!(cover > 2)) { d[p + 3] = 0; continue }
        // Feather the last 0.6° inside the grid so the data's edge never shows as a straight line.
        const edge = smooth(0, 0.6, Math.min(lon - g.lon0, lonMax - lon, lat - g.lat0, latMax - lat))
        const c = cover / 100
        const n = noiseAt(this.noise, (lon + ox) * s1, (lat + oy) * s1) * 0.7 + noiseAt(this.noise, (lon + ox * 1.6) * s2 + 50, (lat + oy * 1.6) * s2 + 50) * 0.3
        // More cover lowers the threshold the noise must pass, so overcast fills in solid.
        const thr = 0.62 - c * 0.5
        let a = smooth(thr - 0.06, thr + 0.16, n) * (0.35 + 0.55 * c)
        const rain = sample(f, 'rain', lon, lat, g)
        const low = sample(f, 'low', lon, lat, g)
        // Rain clouds and low decks read darker and denser.
        const wet = Number.isFinite(rain) ? Math.min(1, rain / 4) : 0
        const lowness = Number.isFinite(low) ? low / 100 : 0
        a = Math.min(0.88, a * (1 + wet * 0.5))
        if (dark) {
          const v = 235 - wet * 90 - lowness * 25
          d[p] = v; d[p + 1] = v + 4; d[p + 2] = v + 12
        } else {
          const v = 120 - wet * 55 - lowness * 15
          d[p] = v; d[p + 1] = v + 10; d[p + 2] = v + 22
        }
        d[p + 3] = a * edge * (dark ? 210 : 150)
      }
    }
    sctx.putImageData(img, 0, 0)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.cloudCv.width, this.cloudCv.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(this.small, 0, 0, w * scale * this.dpr, h * scale * this.dpr)
  }

  // ---------- wind ----------

  private pxPerDeg() { return (512 * 2 ** this.map.getZoom()) / 360 }

  private spawn(p?: Particle): Particle {
    const b = this.map.getBounds()
    const g = this.spec
    const w = Math.max(b.getWest(), g.lon0), e = Math.min(b.getEast(), g.lon0 + (g.nx - 1) * g.dLon)
    const s = Math.max(b.getSouth(), g.lat0), n = Math.min(b.getNorth(), g.lat0 + (g.ny - 1) * g.dLat)
    const q = p ?? ({} as Particle)
    q.lon = w + Math.random() * Math.max(0, e - w)
    q.lat = s + Math.random() * Math.max(0, n - s)
    q.age = 0
    q.life = 40 + Math.random() * 70
    return q
  }

  private stepWind(dt: number) {
    const ctx = this.windCv.getContext('2d')
    const f = this.frame
    if (!ctx || !f) return
    const W = this.windCv.width, H = this.windCv.height
    const area = (W * H) / (this.dpr * this.dpr)
    const want = Math.round(Math.min(2600, Math.max(500, area / 520)))
    while (this.particles.length < want) { const p = this.spawn(); p.age = Math.random() * p.life; this.particles.push(p) }
    if (this.particles.length > want) this.particles.length = want
    // Fade what is there so each particle leaves a short tail.
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalCompositeOperation = 'destination-out'
    ctx.fillStyle = 'rgba(0,0,0,0.075)'
    ctx.fillRect(0, 0, W, H)
    ctx.globalCompositeOperation = 'source-over'
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.lineWidth = 1.4
    ctx.lineCap = 'round'
    const ppd = this.pxPerDeg()
    // Screen speed is the same at every zoom: 10 km/h moves about 0.9 px per 16 ms frame.
    const k = (0.09 * dt) / 16
    const buckets = new Map<string, number[]>()
    const g = this.spec
    for (const p of this.particles) {
      const u = sample(f, 'u', p.lon, p.lat, g), v = sample(f, 'v', p.lon, p.lat, g)
      p.age++
      if (!Number.isFinite(u) || !Number.isFinite(v) || p.age > p.life) { this.spawn(p); continue }
      const spd = Math.hypot(u, v)
      const a = this.map.project([p.lon, p.lat])
      const dx = u * k, dy = v * k
      const cos = Math.cos((p.lat * Math.PI) / 180)
      p.lon += dx / ppd
      p.lat += dy / ppd * cos
      const b = this.map.project([p.lon, p.lat])
      if (b.x < -10 || b.y < -10 || b.x > W / this.dpr + 10 || b.y > H / this.dpr + 10) { this.spawn(p); continue }
      // Thin the trails out towards the grid's edge, as the clouds fade there.
      const lonMax = g.lon0 + (g.nx - 1) * g.dLon, latMax = g.lat0 + (g.ny - 1) * g.dLat
      const edge = Math.min(p.lon - g.lon0, lonMax - p.lon, p.lat - g.lat0, latMax - p.lat)
      if (edge < 0.6 && Math.random() > edge / 0.6) continue
      const col = windColor(spd)
      let arr = buckets.get(col)
      if (!arr) buckets.set(col, (arr = []))
      arr.push(a.x, a.y, b.x, b.y)
    }
    // One path per colour keeps the canvas calls few.
    for (const [col, xs] of buckets) {
      ctx.strokeStyle = col
      ctx.globalAlpha = this.dark ? 0.95 : 0.85
      ctx.beginPath()
      for (let i = 0; i < xs.length; i += 4) { ctx.moveTo(xs[i], xs[i + 1]); ctx.lineTo(xs[i + 2], xs[i + 3]) }
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  /** Reduced motion: a still field of arrows pointing where the wind is going. */
  private drawWindArrows() {
    const ctx = this.windCv.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.windCv.width, this.windCv.height)
    const f = this.frame
    if (!f || !this.layers.wind) return
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    const W = this.windCv.width / this.dpr, H = this.windCv.height / this.dpr
    const step = 56
    ctx.lineWidth = 2
    for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) {
      const ll = this.map.unproject([x, y])
      const u = sample(f, 'u', ll.lng, ll.lat, this.spec), v = sample(f, 'v', ll.lng, ll.lat, this.spec)
      if (!Number.isFinite(u) || !Number.isFinite(v)) continue
      const spd = Math.hypot(u, v)
      const len = Math.min(22, 8 + spd * 0.4)
      const ang = Math.atan2(-v, u)
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(ang)
      ctx.strokeStyle = ctx.fillStyle = windColor(spd)
      ctx.beginPath(); ctx.moveTo(-len / 2, 0); ctx.lineTo(len / 2, 0); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(len / 2 + 2, 0); ctx.lineTo(len / 2 - 5, -4); ctx.lineTo(len / 2 - 5, 4); ctx.closePath(); ctx.fill()
      ctx.restore()
    }
  }

  // ---------- rain ----------

  private stepRain(dt: number) {
    const ctx = this.rainCv.getContext('2d')
    const f = this.frame
    if (!ctx || !f) return
    const W = this.rainCv.width / this.dpr, H = this.rainCv.height / this.dpr
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.rainCv.width, this.rainCv.height)
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    // Try a handful of random spots each frame; keep those where it is raining, more often
    // where it rains harder.
    const tries = Math.round((W * H) / 9000)
    for (let i = 0; i < tries && this.drops.length < 1400; i++) {
      const x = Math.random() * W, y = Math.random() * H
      const ll = this.map.unproject([x, y])
      const r = sample(f, 'rain', ll.lng, ll.lat, this.spec)
      if (!(r >= 0.1) || Math.random() > Math.min(1, 0.25 + r / 3)) continue
      const u = sample(f, 'u', ll.lng, ll.lat, this.spec)
      this.drops.push({ x, y, vx: (Number.isFinite(u) ? u : 0) * 0.04, vy: 5 + Math.random() * 3 + Math.min(4, r), life: 14 + Math.random() * 14, len: 6 + Math.min(8, r * 2) })
    }
    ctx.strokeStyle = this.dark ? 'rgba(150,200,255,0.75)' : 'rgba(30,90,170,0.6)'
    ctx.lineWidth = 1.1
    ctx.beginPath()
    const k = dt / 16
    let n = 0
    for (const d of this.drops) {
      d.x += d.vx * k; d.y += d.vy * k; d.life -= k
      if (d.life <= 0 || d.y > H) continue
      const m = Math.hypot(d.vx, d.vy) || 1
      ctx.moveTo(d.x, d.y)
      ctx.lineTo(d.x - (d.vx / m) * d.len, d.y - (d.vy / m) * d.len)
      this.drops[n++] = d
    }
    this.drops.length = n
    ctx.stroke()
  }
}
