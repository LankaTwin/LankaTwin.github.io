import { useQuery } from '@tanstack/react-query'
import { fetchWeatherGrid } from '../lib/weatherGrid'

/**
 * Wind, cloud and rain on the map grid. Open-Meteo's current conditions move every 15 minutes,
 * so the grid refreshes on that beat while a weather layer is on, and not at all otherwise.
 */
export function useWeatherGrid(enabled: boolean) {
  return useQuery({
    queryKey: ['weather-grid'],
    queryFn: ({ signal }) => fetchWeatherGrid(signal),
    enabled,
    refetchInterval: 15 * 60_000,
    staleTime: 10 * 60_000,
  })
}
