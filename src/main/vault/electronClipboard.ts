// Electron adapter for the clipboard policy. Windows uses one atomic
// ClipboardItem write with raw osclipboard formats; other platforms write
// text only and therefore report historyExcluded: false (UI warning path).

import { clipboard, ClipboardItem } from 'electron'
import {
  CLIPBOARD_RAW_MIMES,
  CLIPBOARD_TEXT_MIME,
  protectedClipboardWrite,
  type VaultClipboardPort
} from './clipboard.ts'

function asBytes(value: unknown): Uint8Array | null {
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  if (typeof value === 'string') return new TextEncoder().encode(value)
  return null
}

async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer())
}

export function createElectronVaultClipboard(
  targetPlatform: NodeJS.Platform = process.platform
): VaultClipboardPort {
  const useRawFormats = targetPlatform === 'win32'
  return {
    async write(payload) {
      if (!useRawFormats) {
        const textOnly: Record<string, string> = { [CLIPBOARD_TEXT_MIME]: payload.text }
        await clipboard.write([
          new ClipboardItem(textOnly as ConstructorParameters<typeof ClipboardItem>[0])
        ])
        return
      }
      const full = protectedClipboardWrite(payload.text)
      const items: Record<string, string | Blob> = { [CLIPBOARD_TEXT_MIME]: payload.text }
      for (const entry of full.raw) {
        items[entry.mime] = new Blob([new Uint8Array(entry.bytes)])
      }
      await clipboard.write([
        new ClipboardItem(items as ConstructorParameters<typeof ClipboardItem>[0])
      ])
    },
    async readText() {
      return clipboard.readText()
    },
    async readRaw(mime) {
      if (!useRawFormats || !CLIPBOARD_RAW_MIMES.includes(mime)) return null
      const items = await clipboard.read()
      for (const item of items) {
        if (!item.types.includes(mime)) continue
        const value = await (item.getType as (type: string) => Promise<unknown>)(mime)
        const bytes = value instanceof Blob ? await blobToBytes(value) : asBytes(value)
        if (bytes) return bytes
      }
      return null
    },
    async clear() {
      clipboard.clear()
    }
  }
}
