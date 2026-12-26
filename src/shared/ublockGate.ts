// Shared uBlock Origin readiness gate for external http(s) navigations.
//
// Session setup starts uBlock Origin in the background and arms one promise
// per Space partition. While that promise is pending (or after it resolved
// false / rejected) external page loads must wait or fail closed. Internal
// and local URLs (about:blank, chrome-extension://, devtools://, lenore://,
// the shell's new-tab/app pages) never look at this gate.
//
// Once ready, isOpen() is a single Map lookup and wait() hands back the same
// already-resolved promise: no timers, polling loops or per-navigation work.

/** True for external page URLs that uBlock Origin must be ready to filter. */
export function isExternalHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

export class UblockReadinessGate {
  private pending = new Map<string, Promise<boolean>>()
  private settled = new Map<string, boolean>()

  /** Arms (or re-arms) the gate for a partition. The promise never rejects. */
  arm(partition: string, ready: Promise<boolean>): void {
    const promise = ready.then(
      (ok) => {
        if (this.pending.get(partition) === promise) {
          this.settled.set(partition, ok === true)
        }
        return ok === true
      },
      () => {
        if (this.pending.get(partition) === promise) {
          this.settled.set(partition, false)
        }
        return false
      }
    )
    this.pending.set(partition, promise)
    this.settled.delete(partition)
  }

  /**
   * Fast path: true when an external navigation may load right now.
   * Pending and failed gates return false (fail-closed); a partition that
   * never armed the gate (uBlock Origin disabled) is open.
   */
  isOpen(partition: string): boolean {
    const settled = this.settled.get(partition)
    if (settled !== undefined) return settled
    return !this.pending.has(partition)
  }

  /** Waits for this partition's shared readiness promise (true if open). */
  wait(partition: string): Promise<boolean> {
    const pending = this.pending.get(partition)
    if (pending) return pending
    return this.settled.get(partition) === false
      ? Promise.resolve(false)
      : Promise.resolve(true)
  }

  /** Forgets the gate (uBlock Origin disabled or the partition retired). */
  clear(partition: string): void {
    this.pending.delete(partition)
    this.settled.delete(partition)
  }
}
