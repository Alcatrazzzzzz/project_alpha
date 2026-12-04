import { describe, expect, it } from 'vitest'
import { previewKind } from './attachmentPreview'

function attachment(fileName: string, contentType: string) {
  return { file_name: fileName, content_type: contentType }
}

describe('previewKind', () => {
  it('detects browser-native images', () => {
    expect(previewKind(attachment('photo.jpg', 'image/jpeg'))).toBe('image')
    expect(previewKind(attachment('drawing.svg', 'image/svg+xml'))).toBe('image')
    expect(previewKind(attachment('photo.heic', 'image/heic'))).toBe('download')
    expect(previewKind(attachment('scan.tiff', 'image/tiff'))).toBe('download')
    expect(previewKind(attachment('oldschool.bmp', 'image/bmp'))).toBe('download')
  })

  it('detects pdf and docx', () => {
    expect(previewKind(attachment('report.pdf', 'application/pdf'))).toBe('pdf')
    expect(
      previewKind(
        attachment(
          'letter.docx',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ),
      ),
    ).toBe('docx')
    expect(previewKind(attachment('letter.doc', 'application/msword'))).toBe('download')
  })

  it('detects audio by mime and extension', () => {
    expect(previewKind(attachment('track.mp3', 'audio/mpeg'))).toBe('audio')
    expect(previewKind(attachment('voice.m4a', 'application/octet-stream'))).toBe('audio')
    expect(previewKind(attachment('mix', 'audio/ogg'))).toBe('audio')
  })

  it('falls back to download for unknown types', () => {
    expect(previewKind(attachment('archive.zip', 'application/zip'))).toBe('download')
    expect(
      previewKind(attachment('no-extension', 'application/octet-stream')),
    ).toBe('download')
  })
})
