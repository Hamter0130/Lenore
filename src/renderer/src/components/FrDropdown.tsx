import React, { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import {
  nextDropdownIndex,
  selectedDropdownIndex,
  type DropdownOption
} from '../../../shared/dropdown'

export interface FrDropdownProps {
  value: string
  options: readonly DropdownOption[]
  onChange: (value: string) => void
  disabled?: boolean
  ariaLabel?: string
  id?: string
  /** Adds a data-onboarding-* hook used by the setup flow and tests. */
  onboardingDataAttr?: string
}

/**
 * Custom dark frosted-glass select for the setup wizard. Replaces native
 * OS select popups (which render as light menus with poor contrast).
 * Keyboard: ArrowUp/Down, Home/End, Enter/Space to choose, Escape to close;
 * clicking outside closes without changing the value.
 */
export const FrDropdown: React.FC<FrDropdownProps> = ({
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  id,
  onboardingDataAttr
}) => {
  const generatedId = useId()
  const triggerId = id || `fr-dropdown-${generatedId}`
  const listId = `${triggerId}-listbox`
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const optionRefs = useRef<Array<HTMLLIElement | null>>([])
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(() =>
    selectedDropdownIndex(options, value)
  )
  const selectedIndex = selectedDropdownIndex(options, value)
  const selectedOption = options[selectedIndex]

  useEffect(() => {
    if (disabled && open) setOpen(false)
  }, [disabled, open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const root = rootRef.current
      if (root && event.target instanceof Node && !root.contains(event.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open])

  useEffect(() => {
    if (!open) return
    const node = optionRefs.current[activeIndex]
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' })
    }
  }, [open, activeIndex])

  const openMenu = (initialIndex?: number): void => {
    if (disabled) return
    setActiveIndex(
      typeof initialIndex === 'number' ? initialIndex : selectedDropdownIndex(options, value)
    )
    setOpen(true)
  }

  const closeMenu = (): void => {
    setOpen(false)
  }

  const commit = (index: number): void => {
    const option = options[index]
    closeMenu()
    triggerRef.current?.focus({ preventScroll: true })
    if (option && option.value !== value) onChange(option.value)
  }

  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (disabled) return
    const key = event.key
    if (!open) {
      if (key === 'ArrowDown') {
        event.preventDefault()
        openMenu(selectedDropdownIndex(options, value))
        return
      }
      if (key === 'ArrowUp') {
        event.preventDefault()
        openMenu(options.length > 0 ? options.length - 1 : -1)
        return
      }
      if (key === 'Enter' || key === ' ') {
        event.preventDefault()
        openMenu()
        return
      }
      return
    }
    if (key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
      return
    }
    if (key === 'Tab') {
      closeMenu()
      return
    }
    if (key === 'Enter' || key === ' ') {
      event.preventDefault()
      if (activeIndex >= 0 && activeIndex < options.length) commit(activeIndex)
      return
    }
    const next = nextDropdownIndex(activeIndex, key, options.length)
    if (next !== null) {
      event.preventDefault()
      setActiveIndex(next)
    }
  }

  const dataAttrs: Record<string, string> = onboardingDataAttr
    ? { [onboardingDataAttr]: 'true' }
    : {}

  return (
    <div
      className="fr-dropdown"
      ref={rootRef}
      data-open={open ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
    >
      <button
        ref={triggerRef}
        type="button"
        id={triggerId}
        className="fr-dropdown-trigger"
        value={value}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        aria-activedescendant={
          open && activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined
        }
        onClick={() => {
          if (open) closeMenu()
          else openMenu()
        }}
        onKeyDown={onTriggerKeyDown}
        {...dataAttrs}
      >
        <span className="fr-dropdown-value">{selectedOption?.label ?? value}</span>
        <ChevronDown className="fr-dropdown-chevron" aria-hidden="true" />
      </button>
      {open && (
        <ul
          id={listId}
          className="fr-dropdown-menu"
          role="listbox"
          aria-label={ariaLabel}
        >
          {options.map((option, index) => {
            const selected = option.value === value
            const active = index === activeIndex
            return (
              <li
                key={option.value}
                id={`${listId}-option-${index}`}
                ref={(node) => {
                  optionRefs.current[index] = node
                }}
                role="option"
                aria-selected={selected}
                className="fr-dropdown-option"
                data-active={active ? 'true' : undefined}
                data-selected={selected ? 'true' : undefined}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => commit(index)}
              >
                <span className="fr-dropdown-option-text">
                  <span className="fr-dropdown-option-label">{option.label}</span>
                  {option.hint ? (
                    <span className="fr-dropdown-option-hint">{option.hint}</span>
                  ) : null}
                </span>
                {selected ? (
                  <Check className="fr-dropdown-check" aria-hidden="true" />
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
