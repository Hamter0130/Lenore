import React, { useCallback, useEffect } from 'react'
import { Minimize2 } from 'lucide-react'
import { EXIT_FULLSCREEN_ACTION } from '../../../shared/fullscreenExitOverlay'
import { useJournalSkinSync } from '../uiSkin'

/**
 * Chrome-style "Exit full screen" affordance. Main paints this renderer in a
 * small transparent WebContentsView pinned to the top-centre of the window
 * while an HTML-fullscreen page (HTML5 video, YouTube, ...) is active and only
 * makes the view visible while the pointer is in the top hover band (see
 * syncFullscreenExitOverlay / pollFullscreenExitOverlay in browserEngine.ts).
 *
 * The click / keyboard exit travels through the existing overlay-to-main relay
 * (`lenore:floating-sidebar-action` with EXIT_FULLSCREEN_ACTION), so no new
 * IPC channel or preload method is required.
 */
export const FullscreenExitView: React.FC = () => {
  // Notebook / Field Journal UI (experimental): this view holds no snapshot
  // of its own, so follow the shared snapshot stream for the visual skin flag.
  useJournalSkinSync()

  const exitFullscreen = useCallback(() => {
    window.lenore.floatingSidebarAction(EXIT_FULLSCREEN_ACTION)
  }, [])

  useEffect(() => {
    // Keyboard fallback for when the overlay itself holds focus. Esc is also
    // handled by main's before-input-event for this view and by handleEscape.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        exitFullscreen()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [exitFullscreen])

  return (
    <div className="lnr-fs-exit" data-fullscreen-exit>
      <button
        type="button"
        className="lnr-fs-exit__btn"
        data-fullscreen-exit-button
        title="Exit full screen (Esc)"
        aria-label="Exit full screen"
        onClick={exitFullscreen}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            exitFullscreen()
          }
        }}
      >
        <Minimize2 className="lnr-fs-exit__icon" aria-hidden="true" strokeWidth={2.4} />
        <span className="lnr-fs-exit__label">Exit full screen</span>
      </button>
    </div>
  )
}

export default FullscreenExitView
