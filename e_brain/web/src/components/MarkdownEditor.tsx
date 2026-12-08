import { Markdown } from '@tiptap/markdown'
import { Placeholder } from '@tiptap/extension-placeholder'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import {
  Bold,
  Code,
  Eye,
  FileCode2,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  SquareCode,
  Strikethrough,
  TextQuote,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { extractLinksFromMarkdown, isHttpUrl } from '../lib/linkDetection'

interface MarkdownEditorProps {
  value: string
  onChange: (markdown: string) => void
  onParse: (url: string) => void
  placeholder?: string
  disabled?: boolean
  autoFocus?: boolean
  minHeight?: number
  maxHeight?: number
  ariaLabel?: string
}

type EditorMode = 'visual' | 'markdown'

interface ToolbarState {
  bold: boolean
  italic: boolean
  strike: boolean
  code: boolean
  codeBlock: boolean
  heading1: boolean
  heading2: boolean
  heading3: boolean
  bulletList: boolean
  orderedList: boolean
  blockquote: boolean
  link: boolean
}

const EMPTY_TOOLBAR_STATE: ToolbarState = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
  codeBlock: false,
  heading1: false,
  heading2: false,
  heading3: false,
  bulletList: false,
  orderedList: false,
  blockquote: false,
  link: false,
}

/** Markdown description editor: visual (WYSIWYG) by default, raw source on demand. */
export function MarkdownEditor({
  value,
  onChange,
  onParse,
  placeholder,
  disabled = false,
  autoFocus = false,
  minHeight = 120,
  maxHeight = 320,
  ariaLabel = 'Description',
}: MarkdownEditorProps) {
  const [mode, setMode] = useState<EditorMode>('visual')
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkUrl, setLinkUrl] = useState('')
  const [linkText, setLinkText] = useState('')
  const [linkNeedsText, setLinkNeedsText] = useState(false)
  const [linkError, setLinkError] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const onChangeRef = useRef(onChange)
  const lastEmittedRef = useRef(value)
  const sourceRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    onChangeRef.current = onChange
  })

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        underline: false,
        link: {
          openOnClick: false,
          autolink: true,
          markdownLinks: true,
          isAllowedUri: (url) => isHttpUrl(url),
          HTMLAttributes: { target: '_blank', rel: 'noreferrer noopener' },
        },
      }),
      Markdown.configure({
        indentation: { style: 'space', size: 2 },
        markedOptions: { gfm: true, breaks: true },
      }),
      Placeholder.configure({ placeholder: placeholder ?? 'Add a description…' }),
    ],
    [placeholder],
  )

  const editor = useEditor(
    {
      extensions,
      content: value,
      contentType: 'markdown',
      editable: !disabled,
      autofocus: autoFocus ? 'end' : false,
      editorProps: {
        attributes: {
          class: 'md-editor__prosemirror md-content',
          role: 'textbox',
          'aria-label': ariaLabel,
          'aria-multiline': 'true',
        },
      },
      onUpdate: ({ editor: current }) => {
        const markdown = current.isEmpty ? '' : cleanMarkdown(current.getMarkdown())
        lastEmittedRef.current = markdown
        onChangeRef.current(markdown)
      },
    },
    [extensions],
  )

  useEffect(() => {
    editor?.setEditable(!disabled)
  }, [editor, disabled])

  useEffect(() => {
    if (!editor || mode !== 'visual' || value === lastEmittedRef.current) {
      return
    }
    lastEmittedRef.current = value
    editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false })
  }, [editor, mode, value])

  useEffect(() => {
    if (mode === 'markdown') {
      sourceRef.current?.focus()
    }
  }, [mode])

  const toolbar = useEditorState({
    editor,
    selector: ({ editor: current }) =>
      current
        ? {
            bold: current.isActive('bold'),
            italic: current.isActive('italic'),
            strike: current.isActive('strike'),
            code: current.isActive('code'),
            codeBlock: current.isActive('codeBlock'),
            heading1: current.isActive('heading', { level: 1 }),
            heading2: current.isActive('heading', { level: 2 }),
            heading3: current.isActive('heading', { level: 3 }),
            bulletList: current.isActive('bulletList'),
            orderedList: current.isActive('orderedList'),
            blockquote: current.isActive('blockquote'),
            link: current.isActive('link'),
          }
        : EMPTY_TOOLBAR_STATE,
  }) ?? EMPTY_TOOLBAR_STATE

  const links = useMemo(
    () => extractLinksFromMarkdown(value).slice(0, 3),
    [value],
  )
  const visibleLinks = links.filter((link) => link.url !== dismissed)
  const toolsDisabled = !editor || disabled || mode === 'markdown'

  const runCommand = (command: () => void) => {
    if (!editor) {
      return
    }
    command()
  }

  const switchMode = (next: EditorMode) => {
    setMode(next)
    setLinkOpen(false)
    if (next === 'visual') {
      editor?.commands.focus('end')
    }
  }

  const handleKeyDownCapture = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') {
      return
    }
    if (linkOpen) {
      setLinkOpen(false)
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (mode === 'markdown') {
      setMode('visual')
      event.preventDefault()
      event.stopPropagation()
    }
  }

  const openLink = () => {
    if (!editor) {
      return
    }
    const href = editor.getAttributes('link').href
    setLinkUrl(typeof href === 'string' ? href : '')
    setLinkText('')
    setLinkNeedsText(editor.state.selection.empty)
    setLinkError(null)
    setLinkOpen(true)
  }

  const applyLink = () => {
    if (!editor) {
      return
    }
    const href = normalizeUrl(linkUrl)
    if (!href) {
      setLinkError('Enter an http(s) URL.')
      return
    }

    const chain = editor.chain().focus()
    if (editor.state.selection.empty) {
      const text = linkText.trim() || href
      chain
        .insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] })
        .run()
    } else {
      chain.extendMarkRange('link').setLink({ href }).run()
    }
    setLinkOpen(false)
  }

  const removeLink = () => {
    editor?.chain().focus().extendMarkRange('link').unsetLink().run()
    setLinkOpen(false)
  }

  return (
    <div
      className={`md-editor${disabled ? ' is-disabled' : ''}`}
      onKeyDownCapture={handleKeyDownCapture}
    >
      {visibleLinks.length > 0 && (
        <div className="link-aware__prompt" aria-live="polite">
          <span className="link-aware__hint">Link detected</span>
          <div className="link-aware__links">
            {visibleLinks.map((link) => (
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

      <div className="md-editor__toolbar" role="toolbar" aria-label="Formatting">
        <div className="md-editor__group">
          <ToolButton
            label="Bold"
            pressed={toolbar.bold}
            disabled={toolsDisabled}
            onClick={() => runCommand(() => void editor?.chain().focus().toggleBold().run())}
          >
            <Bold size={16} aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label="Italic"
            pressed={toolbar.italic}
            disabled={toolsDisabled}
            onClick={() => runCommand(() => void editor?.chain().focus().toggleItalic().run())}
          >
            <Italic size={16} aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label="Strikethrough"
            pressed={toolbar.strike}
            disabled={toolsDisabled}
            onClick={() => runCommand(() => void editor?.chain().focus().toggleStrike().run())}
          >
            <Strikethrough size={16} aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label="Inline code"
            pressed={toolbar.code}
            disabled={toolsDisabled}
            onClick={() => runCommand(() => void editor?.chain().focus().toggleCode().run())}
          >
            <Code size={16} aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label="Code block"
            pressed={toolbar.codeBlock}
            disabled={toolsDisabled}
            onClick={() => runCommand(() => void editor?.chain().focus().toggleCodeBlock().run())}
          >
            <SquareCode size={16} aria-hidden="true" />
          </ToolButton>
        </div>

        <div className="md-editor__group">
          <ToolButton
            label="Heading 1"
            pressed={toolbar.heading1}
            disabled={toolsDisabled}
            onClick={() =>
              runCommand(() => void editor?.chain().focus().toggleHeading({ level: 1 }).run())
            }
          >
            <Heading1 size={16} aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label="Heading 2"
            pressed={toolbar.heading2}
            disabled={toolsDisabled}
            onClick={() =>
              runCommand(() => void editor?.chain().focus().toggleHeading({ level: 2 }).run())
            }
          >
            <Heading2 size={16} aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label="Heading 3"
            pressed={toolbar.heading3}
            disabled={toolsDisabled}
            onClick={() =>
              runCommand(() => void editor?.chain().focus().toggleHeading({ level: 3 }).run())
            }
          >
            <Heading3 size={16} aria-hidden="true" />
          </ToolButton>
        </div>

        <div className="md-editor__group">
          <ToolButton
            label="Bullet list"
            pressed={toolbar.bulletList}
            disabled={toolsDisabled}
            onClick={() => runCommand(() => void editor?.chain().focus().toggleBulletList().run())}
          >
            <List size={16} aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label="Numbered list"
            pressed={toolbar.orderedList}
            disabled={toolsDisabled}
            onClick={() => runCommand(() => void editor?.chain().focus().toggleOrderedList().run())}
          >
            <ListOrdered size={16} aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label="Quote"
            pressed={toolbar.blockquote}
            disabled={toolsDisabled}
            onClick={() => runCommand(() => void editor?.chain().focus().toggleBlockquote().run())}
          >
            <TextQuote size={16} aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label="Link"
            pressed={toolbar.link}
            disabled={toolsDisabled}
            expanded={linkOpen}
            onClick={openLink}
          >
            <Link2 size={16} aria-hidden="true" />
          </ToolButton>
        </div>

        <div className="md-editor__spacer" />

        <div className="md-editor__mode" role="group" aria-label="Editor mode">
          <button
            type="button"
            className="md-editor__mode-option"
            aria-pressed={mode === 'visual'}
            onClick={() => switchMode('visual')}
          >
            <Eye size={12} aria-hidden="true" />
            Visual
          </button>
          <button
            type="button"
            className="md-editor__mode-option"
            aria-pressed={mode === 'markdown'}
            onClick={() => switchMode('markdown')}
          >
            <FileCode2 size={12} aria-hidden="true" />
            Markdown
          </button>
        </div>
      </div>

      <div
        className="md-editor__content"
        hidden={mode === 'markdown'}
        style={{ minHeight, maxHeight }}
      >
        <EditorContent editor={editor} />
      </div>

      {mode === 'markdown' && (
        <textarea
          ref={sourceRef}
          className="md-editor__source"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          aria-label={`${ariaLabel} in Markdown`}
          style={{ minHeight, maxHeight }}
        />
      )}

      {linkOpen && (
        <div className="md-editor__link-popover" role="dialog" aria-label="Link">
          <div className="field">
            <span className="field__label">URL</span>
            <input
              value={linkUrl}
              onChange={(event) => {
                setLinkUrl(event.target.value)
                setLinkError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  applyLink()
                }
              }}
              placeholder="https://example.com"
              autoFocus
            />
          </div>
          {linkNeedsText && (
            <div className="field">
              <span className="field__label">Text (optional)</span>
              <input
                value={linkText}
                onChange={(event) => setLinkText(event.target.value)}
                placeholder="Link text"
              />
            </div>
          )}
          {linkError && (
            <p className="md-editor__link-error" role="alert">
              {linkError}
            </p>
          )}
          <div className="md-editor__link-actions">
            <button type="button" className="button button--primary" onClick={applyLink}>
              Apply
            </button>
            <button
              type="button"
              className="button"
              onClick={removeLink}
              disabled={!toolbar.link}
            >
              Remove
            </button>
            <button type="button" className="link-button" onClick={() => setLinkOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

interface ToolButtonProps {
  label: string
  pressed: boolean
  disabled: boolean
  expanded?: boolean
  onClick: () => void
  children: ReactNode
}

function ToolButton({ label, pressed, disabled, expanded, onClick, children }: ToolButtonProps) {
  return (
    <button
      type="button"
      className="md-editor__tool"
      aria-label={label}
      aria-pressed={pressed}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
      title={label}
    >
      {children}
    </button>
  )
}

function normalizeUrl(raw: string): string | null {
  const value = raw.trim()
  if (!value) {
    return null
  }
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`

  return isHttpUrl(candidate) ? candidate : null
}

/** Drops trailing blank paragraphs that TipTap serializes as `&nbsp;`. */
function cleanMarkdown(markdown: string): string {
  const lines = markdown.split('\n')

  while (lines.length > 0 && /^[ \t]*(?:&nbsp;)?[ \t]*$/.test(lines[lines.length - 1] ?? '')) {
    lines.pop()
  }

  return lines.join('\n').trimEnd()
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
