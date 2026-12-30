import { useState } from 'react'
import { sqlEditor } from './data'

/** Steps for adding a new table to the owner's database, with the text to paste. */
export function SetupCard({ text, why, title = 'One quick setup, then this page is ready' }: { text: string; why: string; title?: string }) {
  const [copied, setCopied] = useState('')
  return <section className="card"><h2>{title}</h2><p className="sub">{why}</p>
    <ol style={{ fontSize: 14 }}><li style={{ marginBottom: 12 }}><button className="btn primary" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied('Copied.'), () => setCopied('Copying was blocked. Open "See the setup text" below and copy it by hand.'))}>Copy the setup text</button> <span role="status" className="small">{copied}</span></li>
      <li style={{ marginBottom: 12 }}><a className="btn" href={sqlEditor} target="_blank" rel="noreferrer">Open Supabase</a> <span className="small">Opens an empty box in your Alphas project.</span></li><li>Click in the box, paste, click once on an empty part so nothing is highlighted, and press Run. If it asks you to confirm, choose Run again. It should say "Success".</li><li>Come back here and <button className="textlink more" onClick={() => location.reload()}>refresh the page</button>.</li></ol>
    <details className="assume"><summary>See the setup text</summary><pre className="setup" tabIndex={0}>{text}</pre></details></section>
}
