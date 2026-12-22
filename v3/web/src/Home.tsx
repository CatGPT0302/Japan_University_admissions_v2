import { useState } from 'react'
import { capacityText, day, isProfileEmpty, keyDay, routeOf, todayInJapan, tuitionRange } from './format'
import { clashes, dayOf, examOf, match, type Match } from './match'
import { Ja } from './parts'
import { ProfileForm, ProfileSummary } from './ProfileForm'
import { useStored } from './store'
import type { Profile, Unit, University } from './types'

interface Props {
  units: Unit[]
  profile: Profile
  setProfile: (p: Profile) => void
  picked: string[]
  togglePick: (id: string) => void
  trustDrafts: boolean
}

interface Judged {
  unit: Unit
  result: Match | null
}

const shortName = (u: University) => u.name.replace(/大学$/, '')
const isOpen = (j: Judged) => j.result?.status !== 'ineligible'

export function Home({ units, profile, setProfile, picked, togglePick, trustDrafts }: Props) {
  const empty = isProfileEmpty(profile)
  // On a phone the form would push every school below the fold, so it opens on request.
  const [editing, setEditing] = useState(() => empty && matchMedia('(min-width: 900px)').matches)
  const [school, setSchool] = useStored<string>('admissions.school', '')
  const save = (p: Profile) => {
    setProfile(p)
    setEditing(false)
    scrollTo({ top: 0 })
  }
  const universities = [...new Set(units.map((u) => u.university))]
  const only = universities.find((u) => u.id === school)
  const everything: Judged[] = units.map((unit) => ({ unit, result: empty ? null : match(profile, unit.program, { trustDrafts }) }))
  const judged = only ? everything.filter((j) => j.unit.university === only) : everything
  const open = judged.filter(isOpen)
  const closed = judged.filter((j) => !isOpen(j)).sort((a, b) => fails(a.result!) - fails(b.result!))
  const unsure = open.filter((j) => j.result?.status === 'confirm').length

  const groups = new Map<string, Judged[]>()
  for (const j of open) {
    const exam = examOf(j.unit.program)
    const key = exam ? dayOf(exam) : 'none'
    groups.set(key, [...(groups.get(key) ?? []), j])
  }
  const problems = clashes(units.filter((u) => picked.includes(u.program.id)))
  // A warning sits under the program that was added last: that is where the student is looking.
  const lastPicked = (ids: string[]) => picked.filter((id) => ids.includes(id)).at(-1)

  return (
    <div className="home">
      <section className={editing ? 'you card editing' : empty ? 'you intro' : 'you card'} aria-labelledby="you-title">
        {editing || empty ? <h1 id="you-title">填一次成绩，<br />看能报哪些、哪天考</h1>
          : <h1 id="you-title" className="visually-hidden">我的条件</h1>}
        {editing ? (
          <ProfileForm initial={profile} units={units} onSave={save} onCancel={() => setEditing(false)} />
        ) : empty ? (
          <button type="button" className="primary" onClick={() => setEditing(true)}>填成绩</button>
        ) : (
          <ProfileSummary profile={profile} onEdit={() => setEditing(true)} />
        )}
      </section>

      <section className="results" aria-labelledby="results-title">
        <div className="schools" role="group" aria-label="看哪所学校">
          {[undefined, ...universities].map((u) => {
            const own = everything.filter((j) => (!u || j.unit.university === u) && isOpen(j)).length
            return (
              <button key={u?.id ?? 'all'} type="button" aria-pressed={u === only} onClick={() => setSchool(u?.id ?? '')}>
                {u ? <Ja>{shortName(u)}</Ja> : '全部'}<span className="num">{own}</span>
              </button>
            )
          })}
        </div>
        <h2 id="results-title">{empty ? `${judged.length} 个报考单位，按考试日排` : heading(open.length - unsure, unsure)}</h2>
        <Season units={judged.map((j) => j.unit)} />
        {!empty && !open.length && <p>看看下面每个学部还差什么。差得最少的排在最前面。</p>}

        {[...groups.keys()].sort().map((key) => (
          <ExamDay key={key} date={key} count={groups.get(key)!.length}>
            {universities.map((u) => {
              const own = groups.get(key)!.filter((j) => j.unit.university === u)
              return own.length > 0 && (
                <div key={u.id} className="card">
                  <h4><Ja>{u.name}</Ja></h4>
                  {own.map(({ unit, result }) => (
                    <Row key={unit.program.id} unit={unit} units={units} result={result} picked={picked.includes(unit.program.id)}
                      onPick={() => togglePick(unit.program.id)}
                      warnings={problems.filter((c) => lastPicked(c.ids) === unit.program.id).map((c) => c.text)} />
                  ))}
                </div>
              )
            })}
          </ExamDay>
        ))}

        {closed.length > 0 && (
          <details className="closed card" open={!open.length}>
            <summary>现在还报不了的 {closed.length} 个</summary>
            <ul>
              {closed.map(({ unit, result }) => (
                <li key={unit.program.id}>
                  <a href={`#/p/${unit.program.id}`}>
                    {!only && <span className="school"><Ja>{unit.university.name}</Ja></span>}
                    <Name unit={unit} />
                  </a>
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
  return [sure && `能报 ${sure} 个`, unsure && `${unsure} 个还需确认`].filter(Boolean).join('，')
}

const fails = (m: Match) => m.reasons.filter((r) => r.kind === 'fail').length

/** Say plainly when the data is for a season that is already over. */
function Season({ units }: { units: Unit[] }) {
  const deadlines = units.flatMap((u) => u.program.events.filter((e) => e.kind === 'application').map(keyDay)).sort()
  const last = deadlines.at(-1)
  if (!last || last >= todayInJapan()) return null
  const year = units[0].university.year
  return (
    <p className="season">
      {year} 年度的出愿已经全部截止，这里可以用来看要准备什么。{year + 1} 年度的日期和要求以新的募集要项为准。
    </p>
  )
}

function ExamDay({ date, count, children }: { date: string; count: number; children: React.ReactNode }) {
  const d = date === 'none' ? null : day(date)
  return (
    <section className="exam-day">
      <h3>
        {d ? <><span className="visually-hidden">考试 </span><span className="big-date">{d.md}</span><span className="week">周{d.week}</span></>
          : <span className="no-exam">不用考试</span>}
        <span className="week">{count} 个</span>
      </h3>
      <div className="day-cards">{children}</div>
    </section>
  )
}

function Name({ unit }: { unit: Unit }) {
  const p = unit.program
  const route = routeOf(unit)
  return (
    <>
      <span className="faculty"><Ja>{p.faculty}</Ja>{route && <> <span className="route">{route}</span></>}</span>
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
  const tuition = tuitionRange(p)
  const stage2 = p.facts.screening_method?.value.stage2 ?? []
  return (
    <article className="row">
      <a href={`#/p/${p.id}`} className="row-main">
        <Name unit={unit} />
        <span className="meta">
          {stage2.length > 0 && <span><Ja>{stage2.join('＋')}</Ja>{exam?.venue && !stage2.join().includes(exam.venue) && <>，<Ja>{exam.venue}</Ja></>}</span>}
          {capacity && <span>{capacity}</span>}
          {tuition && <span>首年 {tuition}</span>}
        </span>
        {result?.reasons.map((r) => <span key={r.text} className="needs">{r.text}</span>)}
      </a>
      <button type="button" className="pick" aria-pressed={picked} onClick={onPick}
        aria-label={`${picked ? '从日程移除' : '加入日程'}：${unit.university.name} ${p.faculty} ${p.departments.join('、')} ${p.route}`}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d={picked ? 'M4.5 10.5 8.5 14.5 15.5 6' : 'M10 4v12M4 10h12'} /></svg>
      </button>
      {warnings.map((w) => <p key={w} className="clash" role="status">{w}</p>)}
    </article>
  )
}
