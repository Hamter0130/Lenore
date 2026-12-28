import { parseStrictCaseCardClipboard } from '../shared/caseFiles.ts'

/**
 * Main-process in-memory buffer for Case Files cross-window card copy/paste.
 *
 * Copy writes only a strictly validated card payload (canonical JSON); rejected
 * writes leave the buffer unchanged. Paste reads only from this buffer, so no
 * renderer window — privileged or not — ever receives system clipboard text.
 * The buffer is process memory only: it is empty at app start and never
 * touches the OS clipboard.
 */
export interface CaseCardBuffer {
  write(raw: unknown): boolean
  read(): string | null
  clear(): void
}

export function createCaseCardBuffer(): CaseCardBuffer {
  let current: string | null = null
  return {
    write(raw: unknown): boolean {
      const canonical = parseStrictCaseCardClipboard(raw)
      if (canonical === null) return false
      current = canonical
      return true
    },
    read(): string | null {
      return current
    },
    clear(): void {
      current = null
    }
  }
}
