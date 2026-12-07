import { Link2 } from 'lucide-react'
import { splitTextByLinks } from '../lib/linkDetection'

interface DescriptionViewProps {
  text: string
  onParse: (url: string) => void
}

/** Renders a saved description with clickable links and a parse pop-up. */
export function DescriptionView({ text, onParse }: DescriptionViewProps) {
  return (
    <p className="details__content details__description">
      {splitTextByLinks(text).map((segment, index) =>
        segment.type === 'text' ? (
          <span key={index}>{segment.value}</span>
        ) : (
          <span className="description-link" key={`${segment.url}-${index}`}>
            <a
              className="description-link__anchor"
              href={segment.url}
              target="_blank"
              rel="noreferrer noopener"
            >
              {segment.value}
            </a>
            <button
              type="button"
              className="description-link__parse"
              aria-label="Parse this page"
              onClick={() => onParse(segment.url)}
            >
              <Link2 size={11} aria-hidden="true" />
            </button>
            <span className="description-link__popover">
              <button
                type="button"
                className="description-link__popover-action"
                onClick={() => onParse(segment.url)}
              >
                Parse this page
              </button>
            </span>
          </span>
        ),
      )}
    </p>
  )
}
