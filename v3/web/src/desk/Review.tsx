import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type CellData, type Decision, type Doc } from './api'
import { cellTitle, describe } from './describe'
import { Edit } from './Edit'

export const DONE = new Set(['confirmed', 'edited', 'needs_inquiry'])
const STATUS: Record<string, string> = {
  draft: '待审', confirmed: '已确认', edited: '改过并确认', needs_inquiry: '要问大学', missing: '原文没有',
}
type Mode = 'look' | 'edit' | 'ask' | 'list'

export function Review({ doc, onCell }: { doc: Doc; onCell: (before: CellData, after: CellData) => void }) {
  const { cells } = doc
  const [index, setIndex] = useState(() => Math.max(0, cells.findIndex((c) => c.status === 'draft')))
  const [mode, setMode] = useState<Mode>('look')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
  const history = useRef<number[]>([])
  const cell = cells[index]
  const left = cells.filter((c) => c.status === 'draft').length

  const go = useCallback((i: number) => {
    setIndex(i)
    setMode('look')
    setError('')
    setReason('')
  }, [])
  const nextDraft = useCallback((from: number) => {
    const n = cells.length
    for (let step = 1; step < n; step++) if (cells[(from + step) % n].status === 'draft') return (from + step) % n
    return from
  }, [cells])

  const decide = useCallback(async (at: number, d: Decision) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      onCell(cells[at], await api.decide(doc, cells[at], d))
      if (d.status === 'undo') go(at)
      else {
        history.current.push(at)
        go(nextDraft(at))
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }, [busy, cells, doc, go, nextDraft, onCell])
  const undo = useCallback(() => {
    const at = history.current.pop()
    if (at !== undefined) void decide(at, { status: 'undo' })
  }, [decide])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (mode !== 'look' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      if (e.target instanceof Element && e.target.closest('button, a, input, textarea, summary') && e.key === 'Enter') return
      if (e.key === 'Enter' && cell.status === 'draft') void decide(index, { status: 'confirmed' })
      else if (e.key === 'e') setMode('edit')
      else if (e.key === 'i') setMode('ask')
      else if (e.key === 's' || e.key === 'ArrowRight') go(nextDraft(index))
      else if (e.key === 'ArrowLeft') go(Math.max(0, index - 1))
      else if (e.key === 'u') undo()
      else return
      e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [mode, cell, index, decide, undo, go, nextDraft])

  if (mode === 'list') {
    return (
      <div className="page">
        <button type="button" className="plain" onClick={() => setMode('look')}>回到第 {index + 1} 格</button>
        <ol className="cell-list card">
          {cells.map((c, i) => (
            <li key={c.key}>
              <button type="button" onClick={() => go(i)}>
                <span>{cellTitle(c)}<small>{scopeText(doc, c)}</small></span>
                <span className={`status ${c.status}`}>{STATUS[c.status]}<small>{c.page ? `第 ${c.page} 页` : ''}</small></span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    )
  }

  const samePage = cells.filter((c) => c.page === cell.page && c.status === 'draft').length
  return (
    <div className="review">
      <Original doc={doc} page={cell.page} />
      <section className="cell">
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={cells.length} aria-valuenow={cells.length - left}
          aria-label="复审进度"><i style={{ width: `${100 * (1 - left / cells.length)}%` }} /></div>
        <p className="where">
          <button type="button" className="plain" onClick={() => setMode('list')}>第 {index + 1} / {cells.length} 格</button>
          <span>{left ? `还剩 ${left} 格${samePage ? `，这一页 ${samePage} 格` : ''}` : '全部审完了'}</span>
        </p>
        <h1>{cellTitle(cell)} <span className={`status ${cell.status}`}>{STATUS[cell.status]}</span></h1>
        <p className="scope" lang="ja">{scopeText(doc, cell)}</p>

        {cell.quote && <blockquote lang="ja">{cell.quote}</blockquote>}
        {mode === 'edit' ? <Edit key={cell.key} cell={cell} onSave={(d) => void decide(index, d)} onCancel={() => setMode('look')} /> : (
          <dl className="value">
            {describe(cell).map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}
            {cell.value == null && <div><dt>内容</dt><dd>AI 没有在要项里找到。如果你在原文里看到了，点「修改」补上。</dd></div>}
          </dl>
        )}
        {cell.note && <p className="hint">备注：{cell.note}</p>}
        {mode === 'ask' && (
          <form className="edit" onSubmit={(e) => { e.preventDefault(); void decide(index, { status: 'needs_inquiry', note: reason }) }}>
            <label>哪里要问大学<textarea rows={3} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <div className="row-actions">
              <button className="primary" disabled={!reason.trim()}>标为要问大学</button>
              <button type="button" className="plain" onClick={() => setMode('look')}>取消</button>
            </div>
          </form>
        )}
        {error && <p className="clash" role="alert">{error}</p>}
      </section>
      {mode === 'look' && (
        <div className="decide glass">
          {cell.status === 'draft' ? <button type="button" className="primary" disabled={busy} onClick={() => void decide(index, { status: 'confirmed' })}>和原文一致</button>
            : DONE.has(cell.status) ? <button type="button" className="primary" disabled={busy} onClick={() => void decide(index, { status: 'undo' })}>撤销决定</button>
              : <button type="button" className="primary" onClick={() => go(nextDraft(index))}>下一格</button>}
          <button type="button" className="plain" onClick={() => setMode('edit')}>修改</button>
          <button type="button" className="plain" onClick={() => setMode('ask')}>问大学</button>
          <button type="button" className="plain" onClick={() => go(nextDraft(index))}>跳过</button>
          {history.current.length > 0 && <button type="button" className="plain" disabled={busy} onClick={undo}>撤销上一格</button>}
        </div>
      )}
    </div>
  )
}

function scopeText(doc: Doc, c: CellData): string {
  const n = Object.keys(doc.programs).length
  if (!c.scope.length) return '全校通用'
  if (c.scope.length === n && n > 1) return `全部 ${n} 个报考单位`
  const all = Object.values(doc.programs)
  const routes = new Set(all.map((p) => p.route)).size > 1
  // Name departments only where the cell covers part of a faculty.
  const byFaculty = new Map<string, string[]>()
  for (const s of c.scope) {
    const p = doc.programs[s]
    const label = p.faculty + (routes ? ` ${p.route}` : '')
    byFaculty.set(label, [...(byFaculty.get(label) ?? []), ...p.departments])
  }
  return [...byFaculty].map(([label, departments]) => {
    const whole = all.filter((p) => p.faculty + (routes ? ` ${p.route}` : '') === label).flatMap((p) => p.departments).length
    return departments.length === whole ? label : `${label}（${departments.join('・')}）`
  }).join('、')
}

function Original({ doc, page }: { doc: Doc; page: number | null }) {
  const [zoomed, setZoomed] = useState(false)
  const [failed, setFailed] = useState(false)
  const [shown, setShown] = useState(page ?? 1)
  useEffect(() => { setShown(page ?? 1); setFailed(false) }, [page])
  const link = <a href={`${doc.url}#page=${shown}`} target="_blank" rel="noreferrer">打开原文 PDF 第 {shown} 页</a>
  if (!doc.pages_ready || failed) {
    return (
      <aside className="original none">
        <p>{page ? link : '这一格没有对应的页码'}</p>
        <p className="hint">{api.trial ? '试用版不带原文图像。打开 PDF 对照，手机上可能要自己翻页。' : '原文图像还没准备。回审核台点「下载原文图像」，以后就能并排看。'}</p>
      </aside>
    )
  }
  return (
    <aside className="original">
      <div className="tools">
        <button type="button" onClick={() => setShown(Math.max(1, shown - 1))} aria-label="上一页">‹</button>
        <span className="num">{shown} / {doc.page_count}</span>
        <button type="button" onClick={() => setShown(Math.min(doc.page_count, shown + 1))} aria-label="下一页">›</button>
        <button type="button" aria-pressed={zoomed} onClick={() => setZoomed(!zoomed)}>{zoomed ? '缩小' : '放大'}</button>
      </div>
      <div className="sheet" tabIndex={0} aria-label={`原文第 ${shown} 页`}>
        <img src={`./api/desk/pages/${doc.sha256}/${shown}`} alt={`募集要项第 ${shown} 页`} className={zoomed ? 'zoomed' : ''}
          onError={() => setFailed(true)} onDoubleClick={() => setZoomed(!zoomed)} />
      </div>
    </aside>
  )
}
