import { Link2 } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import { isHttpUrl } from '../lib/linkDetection'

interface MarkdownViewProps {
  markdown: string
  onParse: (url: string) => void
}

/** Renders a saved Markdown description with clickable links and parse pop-ups. */
export function MarkdownView({ markdown, onParse }: MarkdownViewProps) {
  return (
    <div className="details__content details__description markdown-view md-content">
      <Markdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        skipHtml
        components={{
          a({ href, children }) {
            if (!href) {
              return <>{children}</>
            }
            if (!isHttpUrl(href)) {
              return (
                <a
                  className="description-link__anchor"
                  href={href}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {children}
                </a>
              )
            }

            return (
              <span className="description-link">
                <a
                  className="description-link__anchor"
                  href={href}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {children}
                </a>
                <button
                  type="button"
                  className="description-link__parse"
                  aria-label="Parse this page"
                  onClick={() => onParse(href)}
                >
                  <Link2 size={11} aria-hidden="true" />
                </button>
                <span className="description-link__popover">
                  <button
                    type="button"
                    className="description-link__popover-action"
                    onClick={() => onParse(href)}
                  >
                    Parse this page
                  </button>
                </span>
              </span>
            )
          },
          img({ alt }) {
            return alt ? <span className="markdown-view__image-alt">{alt}</span> : null
          },
        }}
      >
        {markdown}
      </Markdown>
    </div>
  )
}
