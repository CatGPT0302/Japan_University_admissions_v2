import { useState } from 'react'
import type { CellData, Decision } from './api'
import { keyName } from './describe'

type Json = null | string | number | boolean | Json[] | { [k: string]: Json }

/** Typing into an empty field: digits become a number, anything else stays text. */
const typed = (before: Json, text: string): Json => {
  if (text === '') return typeof before === 'string' ? '' : null
  return typeof before !== 'string' && /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text
}

function Field({ name, value, onChange }: { name: string; value: Json; onChange: (v: Json) => void }) {
  if (Array.isArray(value)) {
    return (
      <fieldset>
        <legend>{name}</legend>
        {value.map((v, i) => (
          <div key={i} className="item">
            <Field name={`${i + 1}`} value={v} onChange={(x) => onChange(value.map((y, j) => (j === i ? x : y)))} />
            <button type="button" className="plain" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`删掉${name}第 ${i + 1} 项`}>删掉</button>
          </div>
        ))}
        {/* A new item starts as a copy of the last one, so it has the right shape. */}
        <button type="button" className="plain" onClick={() => onChange([...value, structuredClone(value.at(-1) ?? '')])}>加一项</button>
      </fieldset>
    )
  }
  if (value && typeof value === 'object') {
    return (
      <fieldset>
        <legend>{name}</legend>
        {Object.entries(value).map(([k, v]) => <Field key={k} name={keyName(k)} value={v} onChange={(x) => onChange({ ...value, [k]: x })} />)}
      </fieldset>
    )
  }
  if (typeof value === 'boolean') {
    return <label className="check"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />{name}</label>
  }
  const text = value === null ? '' : String(value)
  return (
    <label>
      {name}
      {text.length > 28
        ? <textarea rows={3} value={text} onChange={(e) => onChange(typed(value, e.target.value))} />
        : <input value={text} placeholder={value === null ? '没写' : ''} inputMode={typeof value === 'number' ? 'decimal' : undefined}
            onChange={(e) => onChange(typed(value, e.target.value))} />}
    </label>
  )
}

export function Edit({ cell, onSave, onCancel }: { cell: CellData; onSave: (d: Decision) => void; onCancel: () => void }) {
  const [value, setValue] = useState(cell.value as Json)
  const [page, setPage] = useState(cell.page)
  const [quote, setQuote] = useState(cell.quote ?? '')
  // A cell that was marked missing has no shape to fill in, so it starts as JSON.
  const [raw, setRaw] = useState<string | null>(cell.value == null ? '' : null)
  const [bad, setBad] = useState('')

  const save = () => {
    let v = value
    if (raw !== null) {
      try {
        v = JSON.parse(raw)
      } catch {
        // For a plain text value such as a campus name, quotes are not needed.
        if (/^[[{"]/.test(raw.trim()) || !raw.trim()) return setBad('JSON 格式不对，检查括号和引号')
        v = raw.trim()
      }
    }
    onSave({ status: 'edited', value: v, page, quote })
  }
  return (
    <form className="edit" onSubmit={(e) => { e.preventDefault(); save() }}>
      {raw === null ? <Field name="内容" value={value} onChange={setValue} /> : (
        <label>内容{typeof cell.value === 'object' && cell.value ? '（JSON）' : ''}
          <textarea rows={10} value={raw} spellCheck={false} onChange={(e) => { setRaw(e.target.value); setBad('') }} />
        </label>
      )}
      {bad && <p className="field-error">{bad}</p>}
      <div className="pair">
        <label>原文页码<input type="number" min={1} value={page ?? ''} onChange={(e) => setPage(e.target.value ? Number(e.target.value) : null)} /></label>
        <label>原文<textarea rows={3} lang="ja" value={quote} onChange={(e) => setQuote(e.target.value)} /></label>
      </div>
      <div className="row-actions">
        <button className="primary">保存修改并确认</button>
        <button type="button" className="plain" onClick={onCancel}>取消</button>
        {cell.value != null && (
          <button type="button" className="plain" onClick={() => {
            if (raw === null) setRaw(JSON.stringify(value, null, 2))
            else try { setValue(JSON.parse(raw)); setRaw(null) } catch { setBad('JSON 格式不对，检查括号和引号') }
          }}>{raw === null ? '用 JSON 改' : '用表单改'}</button>
        )}
      </div>
    </form>
  )
}
