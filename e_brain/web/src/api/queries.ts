import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useDebouncedValue } from '../lib/useDebouncedValue'
import { fetchAttachmentUrl, type AttachmentDisposition } from './attachments'
import { fetchEventDetail } from './events'
import { fetchHealth } from './health'
import { fetchGraph } from './graph'
import { fetchSearch, SEARCH_LIMIT } from './search'
import { fetchTags } from './tags'

/** Polls `/health` so the header reflects the service state. */
export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 15_000,
    retry: false,
  })
}

/** Loads the whole memory graph for the timeline view. */
export function useGraph() {
  return useQuery({
    queryKey: ['graph'],
    queryFn: ({ signal }) => fetchGraph(signal),
    staleTime: 30_000,
  })
}

/** Loads the tag vocabulary and per-tag event counts. */
export function useTags() {
  return useQuery({
    queryKey: ['tags'],
    queryFn: ({ signal }) => fetchTags(signal),
    staleTime: 30_000,
  })
}

/** Live hybrid search over memory events, debounced while the user types. */
export function useSearch(rawQuery: string) {
  const query = useDebouncedValue(rawQuery.trim(), 400)

  return useQuery({
    queryKey: ['search', query],
    queryFn: ({ signal }) => fetchSearch(query, SEARCH_LIMIT, signal),
    enabled: query.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    retry: false,
  })
}

/** Loads the full card of the selected event. */
export function useEventDetail(id: string | null) {
  return useQuery({
    queryKey: ['event', id],
    queryFn: ({ signal }) => {
      if (id === null) {
        throw new Error('event id is required')
      }

      return fetchEventDetail(id, signal)
    },
    enabled: id !== null,
    retry: false,
  })
}

/** Loads a presigned URL for preview, playback, or download. */
export function useAttachmentUrl(
  eventId: string,
  attachmentId: string,
  disposition: AttachmentDisposition,
  enabled = true,
) {
  return useQuery({
    queryKey: ['attachment-url', eventId, attachmentId, disposition],
    queryFn: ({ signal }) =>
      fetchAttachmentUrl(eventId, attachmentId, disposition, signal),
    enabled,
    // URLs live for an hour; refresh well before they expire.
    staleTime: 50 * 60_000,
    gcTime: 60 * 60_000,
    retry: false,
  })
}
