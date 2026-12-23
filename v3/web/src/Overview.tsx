import { day, daysUntil, todayInJapan } from './format'
import { dayOf } from './match'
import { Ja } from './parts'
import type { AdmissionEvent, Unit } from './types'

const SHOWN = ['application', 'documents_due', 'stage2_application', 'exam', 'result', 'enrollment']
const start = (e: AdmissionEvent) => (e.starts_at ?? e.ends_at)!.slice(0, 10)
const end = (e: AdmissionEvent) => (e.ends_at ?? e.starts_at)!.slice(0, 10)
const iso = (y: number, m: number) => new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10)

/** All chosen programs on one time axis, so that overlaps show before any date is read. */
export function Overview({ units }: { units: Unit[] }) {
  const events = units.map((u) => u.program.events.filter((e) => SHOWN.includes(e.kind)))
  const all = events.flat()
  if (!all.length) return null
  const first = day(all.map(start).sort()[0])
  const last = day(all.map(end).sort().at(-1)!)
  const from = iso(first.y, first.m - 1)
  const months = Array.from({ length: (last.y - first.y) * 12 + last.m - first.m + 1 }, (_, i) => iso(first.y, first.m - 1 + i))
  const span = daysUntil(iso(last.y, last.m), from)
  const at = (d: string) => `${(100 * daysUntil(d, from)) / span}%`
  const today = todayInJapan()
  const examDays = events.map((list) => list.filter((e) => e.kind === 'exam').map(dayOf)[0])
  const clash = (d?: string) => d !== undefined && examDays.filter((x) => x === d).length > 1

  // The list below says all of this in words, so a screen reader can skip the drawing.
  return (
    <figure className="overview card" aria-hidden="true">
      <div className="axis">{months.map((m) => <span key={m} style={{ left: at(m) }}>{day(m).m}月</span>)}</div>
      <div className="lanes">
        {months.slice(1).map((m) => <i key={m} className="month" style={{ left: at(m) }} />)}
        {units.map((u, i) => (
          <a key={u.program.id} className="lane" href={`#/p/${u.program.id}`} tabIndex={-1}>
            <span className="lane-name"><Ja>{u.university.name.replace(/大学$/, '')}</Ja> <Ja>{u.program.faculty}</Ja></span>
            <span className="track">
              {events[i].map((e) => {
                const point = e.kind === 'exam' || e.kind === 'result'
                const width = point ? undefined : `max(6px, ${(100 * (daysUntil(end(e), start(e)) + 1)) / span}%)`
                return <i key={e.kind + e.starts_at + e.ends_at} className={`e-${e.kind}${e.kind === 'exam' && clash(dayOf(e)) ? ' same' : ''}`}
                  style={{ left: at(point ? dayOf(e) : start(e)), width }} />
              })}
            </span>
          </a>
        ))}
        {today >= from && daysUntil(today, from) < span && <i className="today" style={{ left: at(today) }}><b>今天</b></i>}
      </div>
      <figcaption>
        <span><i className="e-application" />出愿</span><span><i className="e-exam" />考试</span><span><i className="e-result" />放榜</span><span><i className="e-enrollment" />入学手续</span>
        {examDays.some(clash) && <span><i className="e-exam same" />同一天考试</span>}
      </figcaption>
    </figure>
  )
}
