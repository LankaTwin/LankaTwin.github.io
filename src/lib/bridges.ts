// Bridge watch: major river crossings tied to the Irrigation Department gauge that measures the
// river at, or nearest upstream of, each bridge. A bridge's status is its gauge's status: the
// gauge is the measurement, the bridge is the place people know. Nothing here measures the
// clearance under a bridge deck; follow police and RDA closures for whether a road is open.
import { gaugeOutlook, GAUGE_LEVEL_ORDER, type GaugeLevel, type GaugeOutlook, type GaugeStation } from './gauges'

export interface Bridge {
  id: string
  name: string
  /** Sinhala and Tamil names. */
  si: string
  ta: string
  river: string
  /** Approximate position of the crossing. */
  lat: number
  lon: number
  /** Gauge name exactly as the department lists it. */
  gauge: string
  /** Where the gauge is, relative to the bridge. */
  at: 'site' | 'upstream'
}

export const BRIDGES: Bridge[] = [
  { id: 'kelani-colombo', name: 'Kelani bridges, Colombo', si: 'කැලණි පාලම්, කොළඹ', ta: 'களனி பாலங்கள், கொழும்பு', river: 'Kelani Ganga', lat: 6.9566, lon: 79.8795, gauge: 'Nagalagam Street', at: 'site' },
  { id: 'kaduwela', name: 'Kaduwela bridge', si: 'කඩුවෙල පාලම', ta: 'கடுவெல பாலம்', river: 'Kelani Ganga', lat: 6.9356, lon: 79.9849, gauge: 'Hanwella', at: 'upstream' },
  { id: 'peradeniya', name: 'Peradeniya bridge', si: 'පේරාදෙණිය පාලම', ta: 'பேராதனை பாலம்', river: 'Mahaweli Ganga', lat: 7.2691, lon: 80.593, gauge: 'Peradeniya', at: 'site' },
  { id: 'weragantota', name: 'Weragantota bridge, Mahiyangana', si: 'වේරගන්තොට පාලම, මහියංගනය', ta: 'வேரகந்தொட பாலம், மஹியங்கனை', river: 'Mahaweli Ganga', lat: 7.3165, lon: 80.9891, gauge: 'Weraganthota', at: 'site' },
  { id: 'manampitiya', name: 'Manampitiya bridge', si: 'මනම්පිටිය පාලම', ta: 'மனம்பிட்டிய பாலம்', river: 'Mahaweli Ganga', lat: 7.913, lon: 81.0906, gauge: 'Manampitiya', at: 'site' },
  { id: 'ratnapura', name: 'Kalu Ganga bridge, Ratnapura', si: 'කළු ගඟ පාලම, රත්නපුර', ta: 'களு கங்கை பாலம், இரத்தினபுரி', river: 'Kalu Ganga', lat: 6.679, lon: 80.3972, gauge: 'Rathnapura', at: 'site' },
  { id: 'kalutara', name: 'Kalutara bridge', si: 'කළුතර පාලම', ta: 'களுத்துறை பாலம்', river: 'Kalu Ganga', lat: 6.585, lon: 79.9625, gauge: 'Putupaula', at: 'upstream' },
  { id: 'baddegama', name: 'Baddegama bridge', si: 'බද්දේගම පාලම', ta: 'பத்தேகம பாலம்', river: 'Gin Ganga', lat: 6.1738, lon: 80.1754, gauge: 'Baddegama', at: 'site' },
  { id: 'gintota', name: 'Gintota bridge', si: 'ගින්තොට පාලම', ta: 'கிந்தொட்ட பாலம்', river: 'Gin Ganga', lat: 6.058, lon: 80.181, gauge: 'Baddegama', at: 'upstream' },
  { id: 'matara', name: 'Nilwala bridge, Matara', si: 'නිල්වලා පාලම, මාතර', ta: 'நில்வலா பாலம், மாத்தறை', river: 'Nilwala Ganga', lat: 5.9475, lon: 80.544, gauge: 'Thalgahagoda', at: 'upstream' },
  { id: 'kataragama', name: 'Menik Ganga bridge, Kataragama', si: 'මැණික් ගඟ පාලම, කතරගම', ta: 'மாணிக்க கங்கை பாலம், கதிர்காமம்', river: 'Menik Ganga', lat: 6.4177, lon: 81.3322, gauge: 'Katharagama', at: 'site' },
]

export const bridgeName = (b: Bridge, lang: string) => (lang === 'si' ? b.si : lang === 'ta' ? b.ta : b.name)

/** Great-circle distance, km. */
export function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = Math.PI / 180
  const dLat = (b.lat - a.lat) * r
  const dLon = (b.lon - a.lon) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(h))
}

export interface BridgeStatus {
  bridge: Bridge
  gauge?: GaugeStation
  /** Straight-line distance from bridge to gauge, km. */
  distanceKm: number | null
  level: GaugeLevel
  /** No gauge, or no reading in the last few hours. */
  noData: boolean
  outlook: GaugeOutlook | null
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export function bridgeStatuses(gauges: GaugeStation[] | undefined, bridges = BRIDGES): BridgeStatus[] {
  return bridges.map((bridge) => {
    const gauge = gauges?.find((g) => sameName(g.name, bridge.gauge))
    const noData = !gauge || gauge.stale || gauge.latest?.level == null
    const distanceKm = gauge?.lat != null && gauge.lon != null ? Math.round(km(bridge, { lat: gauge.lat, lon: gauge.lon }) * 10) / 10 : null
    return {
      bridge, gauge, distanceKm, noData,
      level: noData ? 'normal' : gauge!.level,
      outlook: gauge && !noData ? gaugeOutlook(gauge) : null,
    }
  })
}

/** Worst first, then soonest to reach the next level, then by name. */
export function sortBridges(xs: BridgeStatus[]) {
  const rank = (s: BridgeStatus) => (s.noData ? -1 : GAUGE_LEVEL_ORDER.indexOf(s.level))
  return [...xs].sort((a, b) =>
    rank(b) - rank(a)
    || (a.outlook?.etaHours ?? Infinity) - (b.outlook?.etaHours ?? Infinity)
    || a.bridge.name.localeCompare(b.bridge.name))
}

export function bridgeSummary(xs: BridgeStatus[]) {
  const at = (l: GaugeLevel) => xs.filter((s) => !s.noData && s.level === l).length
  return {
    total: xs.length,
    reporting: xs.filter((s) => !s.noData).length,
    alert: at('alert'), minor: at('minor'), major: at('major'),
    rising: xs.filter((s) => s.outlook?.etaHours != null).length,
  }
}
