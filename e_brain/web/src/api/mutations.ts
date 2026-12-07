import { useMutation, useQueryClient } from '@tanstack/react-query'
import { deleteAttachment, uploadAttachment } from './attachments'
import { createEvent, setEventDescription, setEventTag } from './events'
import { importLinkFiles } from './links'
import { createTag } from './tags'

function useInvalidateMemory() {
  const client = useQueryClient()

  return () => {
    void client.invalidateQueries({ queryKey: ['graph'] })
    void client.invalidateQueries({ queryKey: ['tags'] })
  }
}

/** Creates a manual event and refreshes the graph and tag counts. */
export function useCreateEvent() {
  const invalidate = useInvalidateMemory()

  return useMutation({
    mutationFn: createEvent,
    onSuccess: invalidate,
  })
}

/** Creates a custom tag and refreshes the tag vocabulary. */
export function useCreateTag() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: createTag,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['tags'] })
    },
  })
}

/** Changes or clears one event's tag. */
export function useSetEventTag() {
  const client = useQueryClient()
  const invalidate = useInvalidateMemory()

  return useMutation({
    mutationFn: ({ id, tagId }: { id: string; tagId: string | null }) =>
      setEventTag(id, tagId),
    onSuccess: (_result, variables) => {
      invalidate()
      void client.invalidateQueries({ queryKey: ['event', variables.id] })
    },
  })
}

/** Changes or clears one event's description. */
export function useSetEventDescription() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({ id, description }: { id: string; description: string | null }) =>
      setEventDescription(id, description),
    onSuccess: (_result, variables) => {
      void client.invalidateQueries({ queryKey: ['event', variables.id] })
    },
  })
}

/** Uploads one file and refreshes the event card. */
export function useUploadAttachment(eventId: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (file: File) => uploadAttachment(eventId, file),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['event', eventId] })
    },
  })
}

/** Imports files found on a page into the event and refreshes the card. */
export function useImportLinkFiles(eventId: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (urls: string[]) => importLinkFiles(eventId, urls),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['event', eventId] })
    },
  })
}

/** Deletes an e_brain-owned attachment and drops its cached URLs. */
export function useDeleteAttachment(eventId: string) {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (attachmentId: string) => deleteAttachment(eventId, attachmentId),
    onSuccess: async () => {
      // Let the card drop the deleted tile first, then discard its cached URLs.
      await client.invalidateQueries({ queryKey: ['event', eventId] })
      client.removeQueries({ queryKey: ['attachment-url', eventId] })
    },
  })
}
