import { Pause, Play, Volume2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { formatDuration } from '../lib/format'

interface AudioPlayerProps {
  url: string | null
  fileName: string
  variant?: 'compact' | 'full'
  /** Pauses playback when the file opens in the preview dialog. */
  paused?: boolean
  /** Playback position carried from the compact player into the dialog. */
  initialTime?: number
  downloadUrl?: string | null
  onTimeChange?: (seconds: number) => void
}

/** Custom audio player with a compact tile variant and a full dialog variant. */
export function AudioPlayer({
  url,
  fileName,
  variant = 'compact',
  paused = false,
  initialTime = 0,
  downloadUrl = null,
  onTimeChange,
}: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [current, setCurrent] = useState(initialTime)
  const [volume, setVolume] = useState(1)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (paused) {
      audioRef.current?.pause()
    }
  }, [paused])

  const toggle = () => {
    const audio = audioRef.current
    if (!audio) {
      return
    }
    if (audio.paused) {
      void audio.play().catch(() => setFailed(true))
    } else {
      audio.pause()
    }
  }

  const seek = (seconds: number) => {
    const audio = audioRef.current
    if (!audio) {
      return
    }
    audio.currentTime = seconds
    setCurrent(seconds)
    onTimeChange?.(seconds)
  }

  const changeVolume = (value: number) => {
    setVolume(value)
    if (audioRef.current) {
      audioRef.current.volume = value
    }
  }

  const progress = duration > 0 ? Math.min(current / duration, 1) : 0

  return (
    <div className={`audio-player audio-player--${variant}`}>
      <audio
        ref={audioRef}
        src={url ?? undefined}
        preload="metadata"
        onLoadedMetadata={(event) => {
          const audio = event.currentTarget
          setDuration(Number.isFinite(audio.duration) ? audio.duration : 0)
          if (initialTime > 0) {
            audio.currentTime = Math.min(initialTime, audio.duration || initialTime)
          }
        }}
        onTimeUpdate={(event) => {
          setCurrent(event.currentTarget.currentTime)
          onTimeChange?.(event.currentTarget.currentTime)
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setCurrent(0)
        }}
        onError={() => setFailed(true)}
      />

      {variant === 'compact' ? (
        <div className="audio-player__compact">
          <button
            type="button"
            className="audio-player__toggle"
            onClick={toggle}
            disabled={!url}
            aria-label={playing ? `Pause ${fileName}` : `Play ${fileName}`}
          >
            {playing ? <Pause size={12} /> : <Play size={12} />}
          </button>
          <div className="audio-player__bar" aria-hidden="true">
            <div className="audio-player__fill" style={{ transform: `scaleX(${progress})` }} />
          </div>
          <span className="audio-player__clock">{formatDuration(current)}</span>
        </div>
      ) : (
        <>
          <p className="audio-player__name">{fileName}</p>

          <div className="audio-player__row">
            <button
              type="button"
              className="audio-player__toggle audio-player__toggle--large"
              onClick={toggle}
              disabled={!url}
              aria-label={playing ? 'Pause' : 'Play'}
            >
              {playing ? <Pause size={18} /> : <Play size={18} />}
            </button>
            <input
              className="audio-player__range"
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={Math.min(current, duration || current)}
              onChange={(event) => seek(Number(event.target.value))}
              aria-label="Playback position"
            />
          </div>

          <div className="audio-player__times">
            <span>{formatDuration(current)}</span>
            <span>{formatDuration(duration)}</span>
          </div>

          <div className="audio-player__footer">
            <span className="audio-player__volume">
              <Volume2 size={16} aria-hidden="true" />
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(event) => changeVolume(Number(event.target.value))}
                aria-label="Volume"
              />
            </span>
            {downloadUrl && (
              <a className="link-button" href={downloadUrl} download={fileName}>
                Download
              </a>
            )}
          </div>
        </>
      )}

      {failed && (
        <p className="audio-player__error" role="alert">
          Playback failed. Try downloading the file.
        </p>
      )}
    </div>
  )
}
