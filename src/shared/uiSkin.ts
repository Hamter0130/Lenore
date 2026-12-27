/**
 * Purely presentational UI skin selector shared by main (which loads the
 * password-manager auth window and autofill overlay) and their renderers.
 *
 * The default value is the standard dark Lenore chrome; `journal` is the
 * opt-in cozy notebook skin. This never affects security or capture logic.
 */
export type UiSkin = 'default' | 'journal'

export function resolveUiSkin(
  settings?: { experimentalJournalUi?: boolean } | null
): UiSkin {
  return settings?.experimentalJournalUi === true ? 'journal' : 'default'
}
