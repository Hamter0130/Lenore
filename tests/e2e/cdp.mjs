import { writeFileSync } from 'node:fs'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function listTargets(port) {
  const res = await fetch('http://127.0.0.1:' + port + '/json/list')
  return res.json()
}

export async function waitFor(fn, { timeout = 15000, interval = 100, label = 'condition' } = {}) {
  const t0 = Date.now()
  let last
  while (Date.now() - t0 < timeout) {
    try {
      const v = await fn()
      if (v) return v
      last = v
    } catch (e) {
      last = String(e)
    }
    await sleep(interval)
  }
  throw new Error('timeout waiting for ' + label + ' (last=' + JSON.stringify(last) + ')')
}

export class Cdp {
  static async connect(wsUrl) {
    const c = new Cdp()
    c.ws = new WebSocket(wsUrl)
    c.nextId = 1
    c.pending = new Map()
    c.handlers = new Map()
    c.consoleLines = []
    c.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && c.pending.has(msg.id)) {
        const { resolve, reject } = c.pending.get(msg.id)
        c.pending.delete(msg.id)
        if (msg.error) reject(new Error(JSON.stringify(msg.error)))
        else resolve(msg.result)
      } else if (msg.method && c.handlers.has(msg.method)) {
        for (const h of c.handlers.get(msg.method)) h(msg.params)
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        try {
          const text = (msg.params.args || []).map((a) => a.value !== undefined ? String(a.value) : (a.description || '')).join(' ')
          c.consoleLines.push(text)
        } catch {}
      }
    })
    c.ws.addEventListener('close', () => {
      for (const { reject } of c.pending.values()) reject(new Error('ws closed'))
      c.pending.clear()
    })
    await new Promise((resolve, reject) => {
      c.ws.addEventListener('open', resolve, { once: true })
      c.ws.addEventListener('error', () => reject(new Error('ws error')), { once: true })
    })
    // Capture renderer console output for secret-leak scans (best effort).
    c.send('Runtime.enable').catch(() => {})
    return c
  }
  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, [])
    this.handlers.get(method).push(handler)
  }
  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async eval(expression, { awaitPromise = true, returnByValue = true, userGesture = true } = {}) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise, returnByValue, userGesture })
    if (r.exceptionDetails) {
      throw new Error('eval exception: ' + (r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails)))
    }
    return r.result?.value
  }
  async screenshot(filePath, { clip, omitBackground = false, captureBeyondViewport = false } = {}) {
    const params = { format: 'png', omitBackground, captureBeyondViewport }
    if (clip) params.clip = { ...clip, scale: clip.scale || 1 }
    const r = await this.send('Page.captureScreenshot', params)
    const buf = Buffer.from(r.data, 'base64')
    if (filePath) writeFileSync(filePath, buf)
    return buf
  }
  async click(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  async type(text) {
    await this.send('Input.insertText', { text })
  }
  async key(key, code, keyCode, text) {
    if (text) {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, text })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode })
    } else {
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode })
    }
  }
  close() {
    try { this.ws.close() } catch {}
  }
}
