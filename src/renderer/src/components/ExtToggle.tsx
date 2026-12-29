import React from 'react'
import { Loader2 } from 'lucide-react'

export interface ExtToggleProps {
  checked: boolean
  onChange: () => void
  label: string
  disabled?: boolean
  /** Shows a spinner in the track and blocks clicks while the host updates. */
  loading?: boolean
  /** Inline error shown under the switch (role=alert) when the host call fails. */
  error?: string | null
  size?: 'sm' | 'md'
}

/**
 * Shared on/off switch (role="switch") used by the Extensions settings panel
 * and the Extensions popover rows. Keyboard-operable (Space/Enter via the
 * native button), with a visible focus ring, a loading spinner while the
 * host applies the change, and an inline alert when the change fails.
 */
export const ExtToggle: React.FC<ExtToggleProps> = ({
  checked,
  onChange,
  label,
  disabled,
  loading,
  error,
  size = 'md'
}) => {
  const sm = size === 'sm'
  const track = sm ? 'w-8 h-[18px]' : 'w-9 h-5'
  const knob = sm ? 'w-3 h-3 top-[2px] left-[2px]' : 'w-3.5 h-3.5 top-0.5 left-0.5'
  const knobOn = sm ? 'translate-x-[14px]' : 'translate-x-4'
  return (
    <span className="inline-flex flex-col items-end gap-0.5 shrink-0">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-busy={loading ? true : undefined}
        disabled={disabled || loading}
        onClick={onChange}
        data-ext-toggle={label}
        className={`relative ${track} rounded-full shrink-0 transition-colors duration-150 motion-reduce:transition-none border outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900 disabled:opacity-40 ${
          checked
            ? 'bg-emerald-500/80 border-emerald-300/50'
            : 'bg-black/40 border-white/15 hover:bg-black/55'
        }`}
      >
        {loading ? (
          <span className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="w-3 h-3 animate-spin text-white/90" />
          </span>
        ) : (
          <span
            aria-hidden="true"
            className={`absolute ${knob} rounded-full bg-white shadow transition-transform duration-150 motion-reduce:transition-none ${
              checked ? knobOn : ''
            }`}
          />
        )}
      </button>
      {error && (
        <span
          role="alert"
          data-ext-toggle-error
          title={error}
          className="max-w-[150px] text-[9px] leading-[11px] text-rose-300 break-words text-right"
        >
          {error}
        </span>
      )}
    </span>
  )
}
