/** Reads the older .xls format, which Indian banks still use for statements. Values only: no styles, charts or macros. */

type Cell = string | number | boolean | Date | null
const END = 0xFFFFFFFA

/** An .xls file is a small file system. This finds the workbook inside it. */
function workbook(buf: ArrayBuffer): Uint8Array {
  const v = new DataView(buf), all = new Uint8Array(buf), size = 1 << v.getUint16(30, true), mini = 1 << v.getUint16(32, true)
  const at = (s: number) => (s + 1) * size
  const fat: number[] = [], list: number[] = []
  for (let i = 0; i < 109; i++) list.push(v.getUint32(76 + i * 4, true))
  for (let s = v.getUint32(68, true), n = 0; s < END && n < 1000; n++) {
    for (let i = 0; i < size / 4 - 1; i++) list.push(v.getUint32(at(s) + i * 4, true))
    s = v.getUint32(at(s) + size - 4, true)
  }
  for (const s of list) if (s < END) for (let i = 0; i < size / 4; i++) fat.push(v.getUint32(at(s) + i * 4, true))
  const chain = (start: number, table: number[]) => { const out: number[] = []; for (let s = start; s < END && out.length <= table.length; s = table[s]) out.push(s); return out }
  const join = (parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length } return out }
  const read = (start: number) => join(chain(start, fat).map(s => all.subarray(at(s), at(s) + size)))
  const dir = read(v.getUint32(48, true)), d = new DataView(dir.buffer)
  const entries = Array.from({ length: Math.floor(dir.length / 128) }, (_, i) => {
    const o = i * 128, len = Math.max(0, d.getUint16(o + 64, true) - 2)
    return { name: new TextDecoder('utf-16le').decode(dir.subarray(o, o + Math.min(len, 62))), start: d.getUint32(o + 116, true), size: d.getUint32(o + 120, true) }
  })
  const book = entries.find(e => /^(workbook|book)$/i.test(e.name))
  if (!book) throw new Error('no workbook')
  if (book.size >= v.getUint32(56, true)) return read(book.start).subarray(0, book.size)
  const small = read(entries[0].start), t = read(v.getUint32(60, true)), tv = new DataView(t.buffer)
  const table = Array.from({ length: t.length / 4 }, (_, i) => tv.getUint32(i * 4, true))
  return join(chain(book.start, table).map(s => small.subarray(s * mini, (s + 1) * mini))).subarray(0, book.size)
}

/** The shared text table can run over several records, and each new record restates how its letters are stored. */
function sharedText(parts: Uint8Array[]): string[] {
  let k = 0, o = 8
  const u8 = () => { while (o >= parts[k].length) { k++; o = 0 } return parts[k][o++] }
  const u16 = () => u8() | (u8() << 8)
  const count = new DataView(parts[0].buffer, parts[0].byteOffset).getUint32(4, true), out: string[] = []
  for (let i = 0; i < count && (k < parts.length - 1 || o < parts[k].length); i++) {
    const n = u16()
    let flags = u8(), s = ''
    const runs = flags & 8 ? u16() : 0, extra = flags & 4 ? u16() + u16() * 65536 : 0
    for (let c = 0; c < n; c++) {
      if (o >= parts[k].length) { k++; o = 0; flags = u8() }
      s += String.fromCharCode(flags & 1 ? u16() : u8())
    }
    for (let skip = runs * 4 + extra; skip > 0; skip--) u8()
    out.push(s)
  }
  return out
}

export function readOldExcel(buf: ArrayBuffer): Cell[][][] {
  const b = workbook(buf), v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const sheets: Cell[][][] = [], formats: number[] = [], dates = new Set<number>()
  let text: string[] = [], sheet: Cell[][] | null = null, wide = true, waiting: [number, number] | null = null, base1904 = false
  const put = (r: number, c: number, value: Cell) => { if (sheet) (sheet[r] ??= [])[c] = value }
  const number = (r: number, c: number, xf: number, n: number) => {
    const f = formats[xf]
    put(r, c, n > 0 && ((f >= 14 && f <= 22) || dates.has(f)) ? new Date(Math.round((n + (base1904 ? 1462 : 0) - 25569) * 864e5)) : n)
  }
  const packed = (o: number) => { const raw = v.getInt32(o, true); let n: number; if (raw & 2) n = raw >> 2; else { const t = new DataView(new ArrayBuffer(8)); t.setInt32(4, raw & ~3, true); n = t.getFloat64(0, true) } return raw & 1 ? n / 100 : n }
  const string = (o: number) => {
    const n = v.getUint16(o, true)
    if (!wide) return new TextDecoder('windows-1252').decode(b.subarray(o + 2, o + 2 + n))
    const flags = b[o + 2]
    return new TextDecoder(flags & 1 ? 'utf-16le' : 'windows-1252').decode(b.subarray(o + 3, o + 3 + n * (flags & 1 ? 2 : 1)))
  }
  for (let o = 0; o + 4 <= b.length;) {
    const id = v.getUint16(o, true), len = v.getUint16(o + 2, true), p = o + 4
    o = p + len
    if (id === 0x809) { wide = v.getUint16(p, true) >= 0x600; const type = v.getUint16(p + 2, true); if (type === 0x10) sheets.push(sheet = []); else sheet = null }
    else if (id === 0x2F) throw new Error('password')
    else if (id === 0x22) base1904 = v.getUint16(p, true) === 1
    else if (id === 0xE0) formats.push(v.getUint16(p + 2, true))
    else if (id === 0x41E && wide) { if (/[dy]/i.test(string(p + 2).replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''))) dates.add(v.getUint16(p, true)) }
    else if (id === 0xFC) {
      const parts = [b.subarray(p, p + len)]
      while (o + 4 <= b.length && v.getUint16(o, true) === 0x3C) { const n = v.getUint16(o + 2, true); parts.push(b.subarray(o + 4, o + 4 + n)); o += 4 + n }
      text = sharedText(parts)
    } else if ([0xFD, 0x204, 0xD6, 0x203, 0x27E, 0xBD, 0x06].includes(id)) {
      const r = v.getUint16(p, true), c = v.getUint16(p + 2, true), xf = v.getUint16(p + 4, true)
      if (id === 0xFD) put(r, c, text[v.getUint32(p + 6, true)] ?? '')
      else if (id === 0x204 || id === 0xD6) put(r, c, string(p + 6))
      else if (id === 0x203) number(r, c, xf, v.getFloat64(p + 6, true))
      else if (id === 0x27E) number(r, c, xf, packed(p + 6))
      else if (id === 0xBD) for (let i = 0; i < (len - 6) / 6; i++) number(r, c + i, v.getUint16(p + 4 + i * 6, true), packed(p + 6 + i * 6))
      else if (v.getUint16(p + 12, true) !== 0xFFFF) number(r, c, xf, v.getFloat64(p + 6, true))
      else if (b[p + 6] === 0) waiting = [r, c]
    } else if (id === 0x207 && waiting) { put(...waiting, string(p)); waiting = null }
  }
  return sheets.map(s => Array.from(s, r => Array.from(r ?? [], c => c ?? null)))
}
