import { describe, expect, it } from 'vitest'
import type { LinkCandidate } from '../api/links'
import {
  candidateHost,
  candidateLabel,
  candidatePreviewKind,
} from './linkPreview'

const candidate: LinkCandidate = {
  url: 'https://cdn.example.com/files/report.pdf',
  kind: 'document',
  content_type_guess: 'application/pdf',
  name: 'report.pdf',
  width: null,
  height: null,
}

describe('candidatePreviewKind', () => {
  it('maps images, audio, and PDFs', () => {
    expect(candidatePreviewKind({ ...candidate, kind: 'image' })).toBe('image')
    expect(candidatePreviewKind({ ...candidate, kind: 'audio' })).toBe('audio')
    expect(candidatePreviewKind(candidate)).toBe('pdf')
  })

  it('rejects unknown documents and SVG', () => {
    expect(
      candidatePreviewKind({
        ...candidate,
        content_type_guess:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        name: 'notes.docx',
      }),
    ).toBeNull()
    expect(
      candidatePreviewKind({
        ...candidate,
        kind: 'image',
        content_type_guess: 'image/svg+xml',
        name: 'logo.svg',
      }),
    ).toBeNull()
  })
})

describe('candidate helpers', () => {
  it('falls back to the last URL segment', () => {
    expect(candidateLabel({ ...candidate, name: null })).toBe('report.pdf')
    expect(candidateHost(candidate)).toBe('cdn.example.com')
  })
})
