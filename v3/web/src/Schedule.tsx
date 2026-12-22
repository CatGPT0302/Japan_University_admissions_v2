import { day, daysUntil, hasDeadline, KIND, keyDay, mailRule, time, todayInJapan } from './format'
import { clashes } from './match'
import { Overview } from './Overview'
import { Ja, RULE_TEXT, Source, Stamp } from './parts'
import type { AdmissionEvent, Profile, Unit } from './types'

interface Entry {
  event: AdmissionEvent
  units: Unit[]
}

/** Programs that share the same step on the same day become one entry. */
export function mergeEvents(units: Unit[]): Entry[] {
  const merged = new Map<string, Entry>()
  for (const unit of units) {
    for (const event of unit.program.events) {
      const key = [unit.university.id, event.kind, event.starts_at, event.ends_at, event.venue].join('|')
      const entry = merged.get(key)
      if (entry) entry.units.push(unit)
      else merged.set(key, { event, units: [unit] })
    }
  }
  return [...merged.values()].sort((a, b) => keyDay(a.event).localeCompare(keyDay(b.event)))
}

// Steps most students never need. They are listed, but never presented as "what to do next".
const OPTIONAL = new Set(['eligibility_precheck', 'refund_request'])

export function Timeline({ units, residence, showNames, foldPast }: {
  units: Unit[]
  residence: Profile['residence']
  showNames: boolean
  foldPast: boolean
}) {
  const today = todayInJapan()
  const entries = mergeEvents(units)
  const past = entries.filter((e) => keyDay(e.event) < today)
  const ahead = entries.filter((e) => keyDay(e.event) >= today)
  const next = ahead.find((e) => !OPTIONAL.has(e.event.kind))
  const steps = (list: Entry[]) => (
    <ol className="timeline card">
      {list.map((entry) => (
        <Step key={[entry.event.kind, keyDay(entry.event), entry.units[0].program.id].join()} entry={entry} today={today}
          isNext={entry === next} residence={residence} names={showNames ? names(entry.units, units) : null} />
      ))}
    </ol>
  )
  if (!foldPast || !past.length || !ahead.length) return steps(entries)
  return (
    <>
      <details className="fold"><summary>已经过去的 {past.length} 步</summary>{steps(past)}</details>
      {steps(ahead)}
    </>
  )
}

function Step({ entry: { event: e, units }, today, isNext, residence, names }: {
  entry: Entry
  today: string
  isNext: boolean
  residence: Profile['residence']
  names: string | null
}) {
  const date = keyDay(e)
  const d = day(date)
  const left = daysUntil(date, today)
  const rule = mailRule(e, residence)
  const start = e.starts_at && e.ends_at ? day(e.starts_at) : null
  const clock = time(e.ends_at) ?? (e.ends_at ? null : time(e.starts_at))
  const when = [
    start && `${start.md}${time(e.starts_at) ? ` ${time(e.starts_at)}` : ''} 开始`,
    clock && (e.ends_at ? `${clock} 截止` : `${clock} 起`),
    e.kind === 'exam' && !clock && '这里没写开始时间',
  ].filter(Boolean).join('，')
  return (
    <li className={left < 0 ? 'past' : isNext ? 'next' : ''}>
      <div className="when">
        <span className="big-date">{d.md}</span>
        <span className="week">周{d.week}</span>
      </div>
      <div className="what">
        <h3>
          {KIND[e.kind] ?? e.kind}{hasDeadline(e) && '截止'}
          {left >= 0 && <span className="left">{left === 0 ? '今天' : `还有 ${left} 天`}</span>}
        </h3>
        {(when || e.venue) && <p>{when}{e.venue && <>{when && '，'}<Ja>{e.venue}</Ja></>}</p>}
        {names && <p className="for">{names}</p>}
        {rule && (
          <div className="rule">
            <Stamp rule={rule} date={date} />
            <p>{residence === 'abroad' ? '从海外寄' : '从日本国内寄'}，{RULE_TEXT[rule]}</p>
          </div>
        )}
        {rule === 'keshiin' && e.conflict && <p className="needs">{e.conflict.explain}请提前寄出，或先问大学。</p>}
        {e.exception_note && <p className="hint">{e.exception_note}</p>}
        <Source of={e} university={units[0].university} />
      </div>
    </li>
  )
}

function names(us: Unit[], all: Unit[]): string {
  if (us.length === all.length && all.length > 1) return '全部所选学部'
  const many = new Set(all.map((u) => u.university)).size > 1
  const own = us.map((u) => (us.some((x) => x !== u && x.program.faculty === u.program.faculty) ? u.program.faculty + u.program.departments.join('・') : u.program.faculty)
    + (u.university.programs.some((q) => q.faculty === u.program.faculty && q.route !== u.program.route) ? u.program.route : ''))
  return (many ? `${us[0].university.name} ` : '') + [...new Set(own)].join('、')
}

export function Schedule({ units, profile }: { units: Unit[]; profile: Profile }) {
  if (!units.length) {
    return (
      <div className="page">
        <h1>日程</h1>
        <p>在学部列表里点右边的加号，这里会按日期排好每一步，也会提醒哪些考试在同一天。</p>
        <a className="button" href="#/">去选学部</a>
      </div>
    )
  }
  const problems = clashes(units)
  return (
    <div className="page">
      <h1>{units.length} 个报考单位的日程</h1>
      <p className="hint">全部是日本时间。邮寄规则按你{profile.residence === 'abroad' ? '住在海外' : '住在日本'}显示。</p>
      {problems.length > 0 && (
        <div className="problems">
          {problems.map((c) => <p key={c.text} className="clash">{c.text}</p>)}
        </div>
      )}
      <Overview units={units} />
      <Timeline units={units} residence={profile.residence} showNames={units.length > 1} foldPast />
    </div>
  )
}
