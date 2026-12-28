import { toLines, type Bit, type Line } from './policyPdf'

/** Reads scans and photos with text recognition that runs in the browser. Nothing is sent to another service. */

type PdfPage = { getViewport(o: { scale: number; rotation?: number }): { width: number; height: number }; rotate: number; render(o: object): { promise: Promise<void> }; cleanup(): unknown }
type PdfDoc = { numPages: number; getPage(n: number): Promise<unknown> }
export type Watch = { onPage?: (page: number, of: number) => void; stopped?: () => boolean }

const SIDE = 2300 // pixels on the longer side: about 200 dpi for A4, enough for small print

async function startWorker(langs: string[]) {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker(langs, 1, { workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr', workerBlobURL: false })
  // Method 2 judges each area by its own brightness, so a shadow across a photo does not hide the text.
  await worker.setParameters({ thresholding_method: '2', preserve_interword_spaces: '1' } as never)
  return worker
}
type OcrWorker = Awaited<ReturnType<typeof startWorker>>

const middle = (n: number[]) => [...n].sort((a, b) => a - b)[Math.floor(n.length / 2)]
/** How the page is looked at: as a layout to work out, as one block of rows, or as loose pieces of text. */
type Look = '3' | '6' | '11'
async function recognise(worker: OcrWorker, canvas: HTMLCanvasElement, look: Look = '3') {
  await worker.setParameters({ tessedit_pageseg_mode: look } as never)
  const { data } = await worker.recognize(canvas, { rotateAuto: true }, { blocks: true, text: true })
  const bits: Bit[] = [], sure: number[] = [], shape: number[] = []
  for (const line of (data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(q => q.lines))) {
    // Table borders come through as stray marks that stretch the line, so place it by its words alone.
    const words = line.words.filter(w => /[\p{L}\p{N}₹]/u.test(w.text))
    if (!words.length) continue
    const h = middle(words.map(w => w.bbox.y1 - w.bbox.y0)), y = -middle(words.map(w => (w.bbox.y0 + w.bbox.y1) / 2))
    for (const w of words) {
      bits.push({ text: w.text.replace(/[|\[\]]/g, ''), x: w.bbox.x0, y, w: w.bbox.x1 - w.bbox.x0, h })
      if (/[\p{L}\p{N}]{3}/u.test(w.text)) { sure.push(w.confidence); shape.push((w.bbox.y1 - w.bbox.y0) / (w.bbox.x1 - w.bbox.x0)) }
    }
  }
  // Words taller than they are wide are lying on their side. They are recognised, but their lines come out jumbled.
  const sideways = shape.length > 4 && middle(shape) > 1.2
  return { lines: toLines(bits), sideways, score: sideways || sure.length < 5 ? 0 : sure.reduce((a, b) => a + b, 0) / sure.length }
}

/** Reads page by page until `enough` is satisfied, so a long deed does not take longer than it needs to. */
export async function scanLines(pdf: PdfDoc, maxPages: number, enough: (lines: Line[], page: number, of: number) => boolean, watch: Watch = {}): Promise<Line[]> {
  const of = Math.min(pdf.numPages, maxPages), all: Line[] = []
  let english: OcrWorker | null = null, indian: OcrWorker | null = null, turn = 0
  try {
    for (let n = 1; n <= of && !watch.stopped?.(); n++) {
      watch.onPage?.(n, of)
      const page = await pdf.getPage(n) as PdfPage
      const draw = async (extra: number) => {
        const rotation = (page.rotate + extra) % 360, one = page.getViewport({ scale: 1, rotation })
        const viewport = page.getViewport({ scale: SIDE / Math.max(one.width, one.height), rotation })
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height)
        await page.render({ canvas, viewport }).promise
        return canvas
      }
      english ??= await startWorker(['eng'])
      let canvas = await draw(turn), best = await recognise(english, canvas), reader = english
      const upright = async (worker: OcrWorker) => {
        const from = turn
        for (const more of [90, 270, 180]) {
          if (watch.stopped?.()) return
          const other = await draw((from + more) % 360), seen = await recognise(worker, other)
          if (seen.score > best.score + 10) { best = seen; canvas = other; reader = worker; turn = (from + more) % 360 }
          if (best.score > 75) return
        }
      }
      if (best.sideways) await upright(english)
      if (best.score < 75) {
        indian ??= await startWorker(['eng', 'mar', 'hin'])
        const again = await recognise(indian, canvas)
        if (again.score > best.score) { best = again; reader = indian }
        if (best.score < 55) await upright(indian) // it may have been photographed upside down
      }
      if (best.score >= 35) all.push(...best.lines)
      // Borders of a table can spoil the words beside them. On a short paper, look again in other ways before giving up.
      for (const look of of <= 3 && best.score >= 35 ? ['6', '11'] as const : []) {
        if (enough(all, n, of) || watch.stopped?.()) break
        all.push(...(await recognise(reader, canvas, look)).lines)
      }
      canvas.width = 0 // frees the memory at once, which matters on phones
      page.cleanup()
      if (enough(all, n, of)) break
    }
    return all
  } finally { void english?.terminate(); void indian?.terminate() }
}

const isPhoto = (f: File) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name)

/** Turns one or more photos into a single PDF, a page each, so that several photos of one deed stay together. */
export async function asPdf(files: File[]): Promise<File> {
  if (files.length === 1 && !isPhoto(files[0])) return files[0]
  if (!files.every(isPhoto)) throw new Error('Choose one PDF, or one or more photos, but not both together.')
  if (files.length > 30) throw new Error('Choose up to 30 photos at a time.')
  const parts: (string | Uint8Array<ArrayBuffer>)[] = [], at: number[] = []
  let size = 0
  const put = (x: string | Uint8Array<ArrayBuffer>) => { parts.push(x); size += x.length }
  const object = (n: number, body: string) => { at[n] = size; put(`${n} 0 obj\n${body}\nendobj\n`) }
  put('%PDF-1.4\n')
  for (const [i, file] of files.entries()) {
    const image = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error(`${file.name} could not be opened as a photo. Save it as JPG and try again.`) })
    const scale = Math.min(1, 2600 / Math.max(image.width, image.height)), w = Math.round(image.width * scale), h = Math.round(image.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = w; canvas.height = h
    const pen = canvas.getContext('2d')!
    pen.fillStyle = '#fff'; pen.fillRect(0, 0, w, h); pen.drawImage(image, 0, 0, w, h); image.close()
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.85))
    if (!blob) throw new Error(`${file.name} could not be prepared.`)
    canvas.width = 0
    const jpeg = new Uint8Array(await blob.arrayBuffer()), id = 3 + i * 3, W = 595, H = Math.round((595 * h) / w), draw = `q ${W} 0 0 ${H} 0 0 cm /P Do Q`
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /P ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`)
    object(id + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`)
    at[id + 2] = size
    put(`${id + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`)
    put(jpeg); put('\nendstream\nendobj\n')
  }
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, `<< /Type /Pages /Count ${files.length} /Kids [${files.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`)
  const start = size, count = 3 + files.length * 3
  put(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, i) => `${String(at[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`)
  const name = files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '') + '.pdf' : `${files.length} photos.pdf`
  return new File(parts, name, { type: 'application/pdf' })
}
