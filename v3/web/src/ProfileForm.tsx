import { useState, type FormEvent } from 'react'
import { sessionLabel } from './match'
import { Choice, Ja } from './parts'
import type { Profile, Subject, Unit } from './types'

const SCIENCES: [Subject, string][] = [['physics', '物理'], ['chemistry', '化学'], ['biology', '生物']]
// ETS replaced the 0–120 scale with 1–6 for tests from this day on.
const TOEFL_NEW_SCALE = '2026-01-21'

/** Label and full marks. 日本語 is reading and listening only; writing is a separate box. */
const SCORE: Partial<Record<Subject, [string, number]>> = {
  japanese: ['日本語（读解＋听力）', 400], general: ['総合科目', 200], math: ['数学', 200],
  physics: ['物理', 100], chemistry: ['化学', 100], biology: ['生物', 100],
}

function ScoreInput({ label, max, value, onChange }: {
  label: string
  max: number
  value: number | null
  onChange: (v: number | null) => void
}) {
  return (
    <label>
      <Ja>{label}</Ja>
      <input type="number" inputMode="numeric" min={0} max={max} placeholder={`满分 ${max}`} value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
    </label>
  )
}

export function ProfileForm({ initial, units, onSave, onCancel }: {
  initial: Profile
  units: Unit[]
  onSave: (p: Profile) => void
  onCancel?: () => void
}) {
  const [p, setP] = useState(initial)
  const set = (part: Partial<Profile>) => setP((old) => ({ ...old, ...part }))
  const has = (s: Subject) => s in p.subjects

  const rules = units.map((u) => u.program.facts)
  const sessions = [...new Set(rules.flatMap((f) => f.eju?.value?.sessions ?? []))].sort()
  const tests = [...new Set(rules.flatMap((f) => f.english?.value?.any_of?.map((o) => o.test) ?? []))]
  // Scores are asked for only when some program has a minimum.
  const minimums = new Set(rules.flatMap((f) => {
    const e = f.eju?.value
    if (!e) return []
    const all = [...e.required, ...(e.choose ?? []).flatMap((c) => c.from), ...(e.one_of ?? []).flat()]
    return e.combined_min ? all.map((r) => r.subject) : all.filter((r) => r.min != null).map((r) => r.subject)
  }))
  const jlptFrom = rules.map((f) => f.eju?.value?.or_jlpt?.taken_from).filter(Boolean).sort()[0]
  const usesJlpt = rules.some((f) => f.eju?.value?.or_jlpt)

  const toggle = (s: Subject, on: boolean) => {
    const subjects = { ...p.subjects }
    if (on) subjects[s] ??= null
    else delete subjects[s]
    return subjects
  }
  const second = has('general') ? 'general' : SCIENCES.some(([s]) => has(s)) ? 'science' : null
  const [science, setScience] = useState(second === 'science')
  const chosen = science ? 'science' : second

  const pickSecond = (v: string | null) => {
    setScience(v === 'science')
    const { general: _g, physics: _p, chemistry: _c, biology: _b, ...rest } = p.subjects
    set({ subjects: v === 'general' ? { ...rest, general: null } : rest })
  }
  const pickScience = (s: Subject) => {
    const on = SCIENCES.filter(([x]) => has(x)).length
    if (!has(s) && on >= 2) return
    set({ subjects: toggle(s, !has(s)) })
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSave({ ...p, english: p.english.filter((x) => x.test) })
  }

  return (
    <form className="profile-form" onSubmit={submit}>
      <Choice label="现在住在哪里" value={p.residence} onChange={(residence) => set({ residence })}
        options={[{ value: 'japan', label: '日本（有住民票）' }, { value: 'abroad', label: '日本以外' }]} />

      <Choice label="用哪一回的 EJU" value={p.ejuSession} onChange={(ejuSession) => set({ ejuSession })}
        options={[...sessions.map((s) => ({ value: s, label: sessionLabel(s) })), { value: '0000-0', label: '更早的' }]} />

      <fieldset className="field">
        <legend>这一回考了什么</legend>
        <div className="choices">
          <button type="button" aria-pressed={has('japanese')} onClick={() => set({ subjects: toggle('japanese', !has('japanese')) })}>
            <Ja>日本語</Ja>
          </button>
          <button type="button" aria-pressed={chosen === 'general'} onClick={() => pickSecond(chosen === 'general' ? null : 'general')}>
            <Ja>総合科目</Ja>
          </button>
          <button type="button" aria-pressed={chosen === 'science'} onClick={() => pickSecond(chosen === 'science' ? null : 'science')}>
            <Ja>理科</Ja>
          </button>
          {([1, 2] as const).map((c) => (
            <button key={c} type="button" aria-pressed={has('math') && p.mathCourse === c}
              onClick={() => {
                const on = !(has('math') && p.mathCourse === c)
                set({ subjects: toggle('math', on), mathCourse: on ? c : null })
              }}>
              <Ja>数学 コース{c}</Ja>
            </button>
          ))}
        </div>
        {chosen === 'science' && (
          <div className="choices sub" role="group" aria-label="理科考的两科">
            <span className="hint">理科选了哪两科</span>
            {SCIENCES.map(([s, label]) => (
              <button key={s} type="button" aria-pressed={has(s)} onClick={() => pickScience(s)}><Ja>{label}</Ja></button>
            ))}
          </div>
        )}
        {[...minimums].some(has) && (
          <div className="scores">
            {has('japanese') && <ScoreInput label={SCORE.japanese![0]} max={400} value={p.subjects.japanese ?? null}
              onChange={(japanese) => set({ subjects: { ...p.subjects, japanese } })} />}
            {has('japanese') && <ScoreInput label="記述" max={50} value={p.writing} onChange={(writing) => set({ writing })} />}
            {(Object.keys(SCORE) as Subject[]).filter((s) => s !== 'japanese' && has(s) && minimums.has(s)).map((s) => (
              <ScoreInput key={s} label={SCORE[s]![0]} max={SCORE[s]![1]} value={p.subjects[s] ?? null}
                onChange={(v) => set({ subjects: { ...p.subjects, [s]: v } })} />
            ))}
            <p className="hint">有些学部有最低分。不填也行，会标成「需确认」。</p>
          </div>
        )}
      </fieldset>

      <Choice label="EJU 的出题语言" value={p.ejuLanguage} onChange={(ejuLanguage) => set({ ejuLanguage })}
        options={[{ value: 'ja', label: '日语' }, { value: 'en', label: '英语' }]} />

      {usesJlpt && (
        <Choice label={`JLPT N1${jlptFrom ? `（${jlptFrom.replace(/-0?/, ' 年 ')} 月以后考的）` : ''}`} value={p.jlptN1}
          onChange={(jlptN1) => set({ jlptN1 })}
          options={[{ value: 'passed', label: '合格' }, { value: 'taken', label: '考过，没合格' }, { value: null, label: '没考' }]} />
      )}

      <fieldset className="field">
        <legend>英语成绩</legend>
        <div className="choices">
          {tests.map((t) => {
            const on = p.english.some((e) => e.test === t)
            return (
              <button key={t} type="button" aria-pressed={on} onClick={() => set({
                english: on ? p.english.filter((e) => e.test !== t) : [...p.english, { test: t, score: null, date: '' }],
              })}>{t}</button>
            )
          })}
        </div>
        {p.english.map((e, i) => {
          const update = (part: Partial<typeof e>) => set({ english: p.english.map((x, j) => (j === i ? { ...x, ...part } : x)) })
          const oldScale = e.test === 'TOEFL iBT' && e.date >= TOEFL_NEW_SCALE && (e.score ?? 0) > 6
          return (
            <div key={e.test} className="score">
              <strong>{e.test}</strong>
              <label>总分<input type="number" inputMode="decimal" step="0.5" min={0} value={e.score ?? ''}
                aria-invalid={oldScale}
                onChange={(ev) => update({ score: ev.target.value === '' ? null : Number(ev.target.value) })} /></label>
              <label>受验日期<input type="date" value={e.date} onChange={(ev) => update({ date: ev.target.value })} /></label>
              {oldScale && <p className="field-error">2026 年 1 月 21 日起的 TOEFL 按 1–6 分计，请填新分数。</p>}
            </div>
          )
        })}
        {!p.english.length && <p className="hint">还没考就空着。</p>}
      </fieldset>

      <div className="form-actions glass">
        <button className="primary">看我能报哪些</button>
        {onCancel && <button type="button" className="plain" onClick={onCancel}>取消</button>}
      </div>
      <p className="hint">只存在你这台设备的浏览器里，不会上传。</p>
    </form>
  )
}

export function ProfileSummary({ profile: p, onEdit }: { profile: Profile; onEdit: () => void }) {
  const has = (s: Subject) => s in p.subjects
  const subjects = [
    has('japanese') && '日本語', has('general') && '総合科目',
    ...SCIENCES.map(([s, l]) => has(s) && l), has('math') && `数学コース${p.mathCourse ?? '？'}`,
  ].filter(Boolean)
  return (
    <div className="summary">
      <p>
        {p.residence === 'japan' ? '住在日本' : p.residence === 'abroad' ? '住在海外' : '没填住在哪里'}，
        {subjects.length ? <>EJU 考了 <b lang="ja">{subjects.join('、')}</b></> : '还没考 EJU'}
        {subjects.length > 0 && p.ejuSession && `（${p.ejuSession === '0000-0' ? '较早的一回' : sessionLabel(p.ejuSession)}）`}，
        {p.jlptN1 === 'passed' && <><b>JLPT N1</b> 合格，</>}
        {p.english.length ? <>英语有 <b>{p.english.map((e) => `${e.test}${e.score != null ? ` ${e.score}` : ''}`).join('、')}</b></> : '还没有英语成绩'}。
      </p>
      <button type="button" onClick={onEdit}>修改</button>
    </div>
  )
}
