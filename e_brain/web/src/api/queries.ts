import { useQuery } from '@tanstack/react-query'
import { fetchHealth } from './health'

/** Polls `/health` so the header reflects the service state. */
export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 15_000,
    retry: false,
  })
}
