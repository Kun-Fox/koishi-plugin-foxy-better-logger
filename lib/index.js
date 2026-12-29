'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')
const { Schema, Logger } = require('koishi')

exports.name = 'foxy-better-logger'
exports.inject = ['console']
exports.Config = Schema.object({
  root: Schema.string().default('data/logs').description('与官方 logger 使用相同的日志目录，相对于实例目录。')
})

const pattern = /^(\d{4}-\d\d-\d\d)-(\d+)\.log$/
const maxFile = 4 * 1024 * 1024
function clean(value) {
  return String(value ?? '').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    .replace(/https?:\/\/[^\s'"<>?]+\?[^\s'"<>]+/gi, url => url.split('?')[0] + '?…')
    .replace(/((?:authorization|cookie|api[_-]?key|access[_-]?token|password|secret|token)['"]?\s*[:=]\s*)[^\n]+/gi, '$1[已隐藏]')
    .replace(/(?:bearer\s+|sk-)[\w.-]{10,}/gi, '[已隐藏]')
}

function reader(root) {
  let deadline = 0, catalog
  async function list() {
    if (Date.now() >= deadline) {
      deadline = Date.now() + 1800
      catalog = fs.readdir(root, { withFileTypes: true }).then(items => items
        .filter(x => x.isFile() && pattern.test(x.name))
        .map(x => x.name)
        .sort((a,b) => b.slice(0,10).localeCompare(a.slice(0,10)) || parseInt(b.slice(11)) - parseInt(a.slice(11))))
    }
    return catalog
  }
  async function read(name) {
    if (typeof name !== 'string' || !pattern.test(name)) throw Error('日志文件无效')
    const file = path.join(root, name)
    const stat = await fs.lstat(file)
    if (!stat.isFile() || stat.size > maxFile) return null
    return (await fs.readFile(file, 'utf8')).split('\n')
  }
  async function detail({ file, line, timestamp }) {
    if (!Number.isSafeInteger(line) || line < 0) throw Error('行号无效')
    const lines = await read(file)
    const record = JSON.parse(lines?.[line] || 'null')
    if (!record || record.timestamp !== timestamp) throw Error('日志已轮换')
    return clean(record.content).slice(0, 131072)
  }
  async function copy(items) {
    if (!Array.isArray(items) || !items.length || items.length > 100) throw Error('请选择 1 到 100 条日志')
    let last, lines, size = 0, files = 0
    const output = []
    for (const {file, line, timestamp} of items) {
      if (!Number.isSafeInteger(line) || line < 0 || typeof file !== 'string') throw Error('无效记录')
      if (last !== file) {
        if (++files > 20) throw Error('分卷过多')
        lines = await read(file)
        last = file
      }
      const row = JSON.parse(lines?.[line] || 'null')
      if (!row || row.timestamp !== timestamp) throw Error('日志已轮换')
      const time = new Date(timestamp).toLocaleString('sv-SE', { hour12:false })
      const text = time + ' [' + String(row.type).toUpperCase() + '] ' + clean(row.name) + ' ' + clean(row.content)
      size += Buffer.byteLength(text) + 1
      if (size > 1048576) throw Error('选择过多')
      output.push(text)
    }
    return output.join('\n')
  }
  async function query(opts = {}) {
    const files = await list()
    const head = files[0] && await fs.lstat(path.join(root, files[0]))
    const stamp = head ? [files[0], head.size, head.mtimeMs].join(':') : 'empty'
    if (opts.stamp === stamp && !opts.cursor) return { unchanged: true }
    const rows = []
    const from = Number(opts.from) || 0, to = Number(opts.to) || Infinity
    const term = String(opts.term || '').trim().toLowerCase().slice(0,120)
    const source = String(opts.source || '').trim().toLowerCase().slice(0,100)
    const cursor = opts.cursor
    let i = cursor ? files.indexOf(cursor.file) : 0
    if (i < 0) throw Error('历史记录已过期，请刷新')
    let hidden = 0, skipped = 0, scanned = 0, bytes = 0
    const page = next => ({ rows, stamp, next, hidden, skipped, scanned })
    for (; i < files.length; i++) {
      const file = files[i]
      const day = Date.parse(file.slice(0, 10))
      if (day > to) continue
      if (day + 86400000 <= from) break
      if (scanned >= 20 || bytes >= 1600000) return page({ file })
      scanned++
      let lines
      try { lines = await read(file) } catch (err) {
        if (err.code !== 'ENOENT') throw err
      }
      if (!lines) { skipped++; continue }
      bytes += lines.reduce((n,x) => n+x.length, 0)
      let j = cursor?.file === file && Number.isSafeInteger(cursor.line) ? Math.min(lines.length-1, cursor.line) : lines.length-1
      for (; j >= 0; j--) {
        if (!lines[j]) continue
        let r
        try { r = JSON.parse(lines[j]) } catch { skipped++; continue }
        if (!r || !Number.isFinite(r.timestamp) || r.timestamp < from || r.timestamp > to) continue
        if (opts.level && r.type !== opts.level) continue
        const depth = r.level ?? ({error:1,success:1,info:2,warn:2,debug:3}[r.type] ?? 3)
        if (depth > (opts.depth ?? 3)) continue
        const name = String(r.name || '').slice(0,120)
        if (!name.toLowerCase().includes(source)) continue
        if (opts.quiet !== false && r.type === 'debug' &&
            (name === 'sqlite' || (name === 'onebot' && /heartbeat/i.test(r.content)))) {
          hidden++
          continue
        }
        const content = clean(r.content)
        if (term && !content.toLowerCase().includes(term) && !name.toLowerCase().includes(term)) continue
        if (rows.length >= 100) return page({ file, line: j })
        rows.push({ file, line: j, timestamp: r.timestamp, name, type: String(r.type).slice(0,12),
          preview: content.slice(0,240), long: content.length > 240, size: content.length })
      }
    }
    return page(null)
  }
  return { query, detail, copy }
}
exports.reader = reader
exports.apply = (ctx, cfg) => {
  const api = reader(path.resolve(ctx.baseDir, cfg.root))
  ctx.console.addEntry({ dev: path.resolve(__dirname, '../dist/index.js'), prod: path.resolve(__dirname, '../dist') })
  const original = Logger.levels.base
  let override
  ctx.console.addListener('foxy-better-logger/level', value => {
    if (value !== undefined) {
      if (![0,1,2,3,'reset'].includes(value)) throw Error('无效日志等级')
      override = value === 'reset' ? undefined : value
      Logger.levels.base = override ?? original
    }
    return Logger.levels.base
  }, { authority: 4 })
  ctx.on('dispose', () => {
    if (override !== undefined && Logger.levels.base === override) Logger.levels.base = original
  })
  for (const method of ['query','detail','copy']) {
    ctx.console.addListener('foxy-better-logger/' + method, data => api[method](data), { authority: 4 })
  }
}
