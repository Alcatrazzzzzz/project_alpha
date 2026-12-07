import { Link2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { extractLinks } from '../lib/linkDetection'

interface LinkAwareTextareaProps {
  value: string
  onChange: (value: string) => void
  onParse: (url: string) => void
  rows?: number
  placeholder?: string
  disabled?: boolean
  autoFocus?: boolean
}

/** Description textarea that offers to parse http(s) links found in the text. */
export function LinkAwareTextarea({
  value,
  onChange,
  onParse,
  rows = 4,
  placeholder,
  disabled = false,
  autoFocus = false,
}: LinkAwareTextareaProps) {
  const links = useMemo(() => extractLinks(value).slice(0, 3), [value])
  const [dismissed, setDismissed] = useState<string | null>(null)
  const visible = links.filter((link) => link.url !== dismissed)

  return (
    <div className="link-aware">
      {visible.length > 0 && (
        <div className="link-aware__prompt" aria-live="polite">
          <span className="link-aware__hint">Link detected</span>
          <div className="link-aware__links">
            {visible.map((link) => (
              <span className="link-prompt" key={link.url}>
                <Link2 size={12} aria-hidden="true" />
                <span className="link-prompt__url" title={link.url}>
                  {shortLink(link.url)}
                </span>
                <button
                  type="button"
                  className="link-prompt__parse"
                  onClick={() => onParse(link.url)}
                  disabled={disabled}
                >
                  Parse
                </button>
                <button
                  type="button"
                  className="link-prompt__dismiss"
                  onClick={() => setDismissed(link.url)}
                  aria-label={`Dismiss ${link.url}`}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={rows}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
      />
    </div>
  )
}

function shortLink(url: string): string {
  try {
    const parsed = new URL(url)
    const path = parsed.pathname === '/' ? '' : parsed.pathname
    const text = `${parsed.host}${path}`

    return text.length > 48 ? `${text.slice(0, 47)}…` : text
  } catch {
    return url
  }
}
