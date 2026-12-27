const { app, clipboard } = require('electron')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs')

const userData = path.join(os.tmpdir(), 'lenore-e2e-cliptool')
try { fs.mkdirSync(userData, { recursive: true }) } catch {}
app.setPath('userData', userData)

const cmd = process.env.LENORE_CLIP_CMD || 'read'
const text = process.env.LENORE_CLIP_TEXT || ''
const RAW_NAMES = ['ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeClipboardHistory', 'CanUploadToCloudClipboard']

async function blobHex(value) {
  if (value instanceof Blob) {
    const buf = Buffer.from(await value.arrayBuffer())
    return buf.toString('hex')
  }
  if (value instanceof ArrayBuffer) return Buffer.from(value).toString('hex')
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('hex')
  if (typeof value === 'string') return Buffer.from(value, 'utf8').toString('hex')
  return null
}

app.whenReady().then(async () => {
  let out
  try {
    if (cmd === 'write') {
      await clipboard.writeText(text)
      out = { ok: true, text: await clipboard.readText() }
    } else if (cmd === 'clear') {
      await clipboard.clear()
      out = { ok: true, text: await clipboard.readText() }
    } else {
      const items = await clipboard.read()
      const formatNames = []
      const formats = {}
      const raw = {}
      for (const name of RAW_NAMES) raw[name] = null
      for (const item of items) {
        const types = Array.isArray(item.types) ? item.types : []
        for (const type of types) {
          if (!formatNames.includes(type)) formatNames.push(type)
          let hex = null
          try {
            hex = await blobHex(await item.getType(type))
          } catch {}
          if (hex !== null) formats[type] = hex
          for (const name of RAW_NAMES) {
            if (type.includes('format="' + name + '"') || type === name) {
              if (hex !== null) raw[name] = hex
            }
          }
        }
      }
      out = { ok: true, text: await clipboard.readText(), formatNames, formats, raw }
    }
  } catch (error) {
    out = { ok: false, error: String(error) }
  }
  if (process.env.LENORE_CLIP_OUT) {
    try { fs.writeFileSync(process.env.LENORE_CLIP_OUT, JSON.stringify(out)) } catch {}
  }
  process.stdout.write('\n@@CLIP@@' + JSON.stringify(out) + '@@END@@\n')
  setTimeout(() => app.exit(0), 30)
})
