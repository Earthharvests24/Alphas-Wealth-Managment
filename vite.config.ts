import { readdirSync, readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** Serves the text recognition engine and its languages from this site, so scans are read without any outside service. */
function ocrFiles(): Plugin {
  const lib = 'node_modules/'
  const files = [
    ['ocr/worker.min.js', lib + 'tesseract.js/dist/worker.min.js'],
    ...['', '-simd', '-relaxedsimd'].map(v => `tesseract-core${v}-lstm.wasm.js`).map(f => ['ocr/' + f, lib + 'tesseract.js-core/' + f]),
    ...['eng', 'hin', 'mar'].map(l => [`ocr/${l}.traineddata.gz`, `${lib}@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`]),
    ...readdirSync(lib + 'pdfjs-dist/wasm').filter(f => /\.(wasm|js)$/.test(f)).map(f => ['ocr/pdf/' + f, lib + 'pdfjs-dist/wasm/' + f]),
  ]
  return { name: 'ocr-files', generateBundle() { for (const [fileName, from] of files) this.emitFile({ type: 'asset', fileName, source: readFileSync(from) }) } }
}

export default defineConfig({
  plugins: [react(), ocrFiles()],
  // NEXT_PUBLIC_SUPABASE_* are the names Supabase's Vercel integration fills in.
  envPrefix: ['VITE_', 'NEXT_PUBLIC_SUPABASE_'],
})
