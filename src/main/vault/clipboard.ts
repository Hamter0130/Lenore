// Clipboard protection policy (pure, no Electron). The Electron port writes
// text/plain plus the Windows clipboard-history/cloud exclusion formats in one
// atomic clipboard write; this module builds those static formats, verifies
// them after writing, and reports whether exclusion could be confirmed.

export const CLIPBOARD_TEXT_MIME = 'text/plain'

export const CLIPBOARD_RAW_FORMAT_NAMES = [
  'ExcludeClipboardContentFromMonitorProcessing',
  'CanIncludeClipboardHistory',
  'CanUploadToCloudClipboard'
] as const

/** Static MIME keys for Electron's raw osclipboard format support. */
export const CLIPBOARD_RAW_MIMES = CLIPBOARD_RAW_FORMAT_NAMES.map(
  (name) => `electron application/osclipboard;format="${name}"`
) as readonly string[]

/** DWORD 0 (little-endian) = do not include in history / cloud clipboard. */
export const CLIPBOARD_DWORD_ZERO: Uint8Array = Uint8Array.from([0, 0, 0, 0])

export interface VaultClipboardRawEntry {
  mime: string
  bytes: Uint8Array
}

export interface VaultClipboardWrite {
  text: string
  raw: readonly VaultClipboardRawEntry[]
}

/**
 * Low-level clipboard port. Electron implements this with ClipboardItem raw
 * formats on Windows; tests use an in-memory fake.
 */
export interface VaultClipboardPort {
  write(payload: VaultClipboardWrite): Promise<void>
  readText(): Promise<string>
  /** Raw bytes for a static MIME key, or null when absent/unsupported. */
  readRaw(mime: string): Promise<Uint8Array | null>
  clear(): Promise<void>
}

export function protectedClipboardWrite(text: string): VaultClipboardWrite {
  return {
    text,
    raw: CLIPBOARD_RAW_MIMES.map((mime) => ({
      mime,
      bytes: Uint8Array.from(CLIPBOARD_DWORD_ZERO)
    }))
  }
}

export function isZeroDword(bytes: Uint8Array | null | undefined): boolean {
  if (!bytes || bytes.byteLength < 4) return false
  return bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 0
}

/**
 * Write the secret with the exclusion markers and verify the result:
 *  - `textMatches`: read-back text is exactly what we wrote;
 *  - `historyExcluded`: text matched AND every exclusion format is present
 *    as DWORD 0. Anything else (including a non-Windows port) is false so the
 *    caller surfaces the explicit clipboard warning.
 */
export async function writeProtectedClipboard(
  port: VaultClipboardPort,
  text: string
): Promise<{ historyExcluded: boolean; textMatches: boolean }> {
  await port.write(protectedClipboardWrite(text))

  let textMatches = false
  try {
    textMatches = (await port.readText()) === text
  } catch {
    textMatches = false
  }

  let historyExcluded = textMatches
  for (const mime of CLIPBOARD_RAW_MIMES) {
    let value: Uint8Array | null = null
    try {
      value = await port.readRaw(mime)
    } catch {
      value = null
    }
    if (!isZeroDword(value)) historyExcluded = false
  }
  return { historyExcluded, textMatches }
}
