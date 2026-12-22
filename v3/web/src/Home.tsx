import { useState } from 'react'
import { capacityText, day, isProfileEmpty, keyDay, todayInJapan, tuitionRange } from './format'
import { clashes, dayOf, examOf, match, type Match } from './match'
import { Ja } from './parts'
import { ProfileForm, ProfileSummary } from './ProfileForm'
import type { Profile, Unit } from './types'

interface Props {
  units: Unit[]
  profile: Profile
  setProfile: (p: Profile) => void
  picked: string[]
  togglePick: (id: string) => void
  trustDrafts: boolean
}

export function Home({ units, profile, setProfile, picked, togglePick, trustDrafts }: Props) {
  const empty = isProfileEmpty(profile)
  const [editing, setEditing] = useState(empty)
  const save = (p: Profile) => {
    setProfile(p)
    setEditing(false)
    scrollTo({ top: 0 })
  }
  const judged = units.map((unit) => ({ unit, result: empty ? null : match(profile, unit.program, { trustDrafts }) }))
  const open = judged.filter((j) => j.result?.status !== 'ineligible')
  const closed = judged.filter((j) => j.result?.status === 'ineligible')
    .sort((a, b) => fails(a.result!) - fails(b.result!))

  const unsure = open.filter((j) => j.result?.status === 'confirm').length

  const groups = new Map<string, typeof open>()
  for (const j of open) {
    const exam = examOf(j.unit.program)
    const key = exam ? dayOf(exam) : 'none'
    groups.set(key, [...(groups.get(key) ?? []), j])
  }
  const days = [...groups.keys()].sort()
  const problems = clashes(units.filter((u) => picked.includes(u.program.id)))
  // A warning sits under the program that was added last: that is where the student is looking.
  const lastPicked = (ids: string[]) => picked.filter((id) => ids.includes(id)).at(-1)

  return (
    <div className="home">
      <section className={editing ? 'you editing' : 'you'} aria-labelledby="you-title">
        {editing ? (
          <>
            <h1 id="you-title">填一次成绩，<br />看能报哪些、哪天考</h1>
            <ProfileForm initial={profile} units={units} onSave={save} onCancel={empty ? undefined : () => setEditing(false)} />
          </>
        ) : (
          <>
            <h1 id="you-title" className="visually-hidden">我的条件</h1>
            <ProfileSummary profile={profile} onEdit={() => setEditing(true)} />
          </>
        )}
      </section>

      <section className="results" aria-labelledby="results-title">
        <Season units={units} />
        <h2 id="results-title">
          {empty ? `全部 ${units.length} 个报考单位` : heading(open.length - unsure, unsure)}
        </h2>
        {!empty && !open.length && <p>看看下面每个学部还差什么。差得最少的排在最前面。</p>}

        {days.map((key) => (
          <ExamDay key={key} date={key}>
            {groups.get(key)!.map(({ unit, result }) => (
              <Row key={unit.program.id} unit={unit} units={units} result={result} picked={picked.includes(unit.program.id)}
                onPick={() => togglePick(unit.program.id)}
                warnings={problems.filter((c) => lastPicked(c.ids) === unit.program.id).map((c) => c.text)} />
            ))}
          </ExamDay>
        ))}

        {closed.length > 0 && (
          <details className="closed" open={!open.length}>
            <summary>现在还报不了的 {closed.length} 个</summary>
            <ul>
              {closed.map(({ unit, result }) => (
                <li key={unit.program.id}>
                  <a href={`#/p/${unit.program.id}`}><Name unit={unit} /></a>
                  <ul className="reasons">
                    {result!.reasons.filter((r) => r.kind === 'fail').map((r) => (
                      <li key={r.text}><span>{r.field === 'eligibility' ? '不符' : '差'}</span> {r.text}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </div>
  )
}

function heading(sure: number, unsure: number): string {
  if (!sure && !unsure) return '现在还没有能报的'
  const parts = [sure && `能报 ${sure} 个`, unsure && `${unsure} 个还需确认`].filter(Boolean)
  return `${parts.join('，')}（按考试日排）`
}

const fails = (m: Match) => m.reasons.filter((r) => r.kind === 'fail').length

/** Say plainly when the data is for a season that is already over. */
function Season({ units }: { units: Unit[] }) {
  const deadlines = units.flatMap((u) => u.program.events.filter((e) => e.kind === 'application').map(keyDay)).sort()
  const last = deadlines.at(-1)
  if (!last || last >= todayInJapan()) return null
  const year = units[0].university.year
  const { y, m, d } = day(last)
  return (
    <p className="season">
      {year} 年度的出愿已在 {y} 年 {m} 月 {d} 日全部截止。可以用来看要准备什么，{year + 1} 年度的日期和要求以新的募集要项为准。
    </p>
  )
}

function ExamDay({ date, children }: { date: string; children: React.ReactNode }) {
  const d = date === 'none' ? null : day(date)
  return (
    <section className="exam-day">
      <h3>
        {d ? (
          <><span className="visually-hidden">二次选考 </span><span className="big-date">{d.md}</span><span className="week">周{d.week}</span></>
        ) : (
          <span className="no-exam">不用<br />考试</span>
        )}
      </h3>
      <div className="day-rows">{children}</div>
    </section>
  )
}

export function Name({ unit: { program: p } }: { unit: Unit }) {
  return (
    <>
      <span className="faculty"><Ja>{p.faculty}</Ja> <span className="route">{p.route}</span></span>
      <span className="departments"><Ja>{p.departments.join('、')}</Ja></span>
    </>
  )
}

function Row({ unit, units, result, picked, onPick, warnings }: {
  unit: Unit
  units: Unit[]
  result: Match | null
  picked: boolean
  onPick: () => void
  warnings: string[]
}) {
  const p = unit.program
  const exam = examOf(p)
  const capacity = capacityText(p, units.filter((u) => u.university === unit.university))
  const stage2 = p.facts.screening_method?.value.stage2 ?? []
  return (
    <article className={picked ? 'row picked' : 'row'}>
      <a href={`#/p/${p.id}`} className="row-main">
        <Name unit={unit} />
        <span className="meta">
          {stage2.length > 0 && <span><Ja>{stage2.join('＋')}</Ja>{exam?.venue && !stage2.join().includes(exam.venue) && <>，<Ja>{exam.venue}</Ja></>}</span>}
          {capacity && <span>{capacity}</span>}
          {p.facts.tuition && <span>首年 {tuitionRange(p.facts.tuition.value.tiers)}</span>}
        </span>
        {result?.reasons.map((r) => <span key={r.text} className="needs">{r.text}</span>)}
      </a>
      <button type="button" className="pick" aria-pressed={picked} onClick={onPick}
        aria-label={`${picked ? '从日程移除' : '加入日程'}：${p.faculty} ${p.departments.join('、')} ${p.route}`}>
        {picked ? '已加入' : '加入日程'}
      </button>
      {warnings.map((w) => <p key={w} className="clash" role="status">{w}</p>)}
    </article>
  )
}
