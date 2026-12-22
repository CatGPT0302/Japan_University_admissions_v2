import type { ReactNode } from 'react'
import { capacityText, day, keyDay, tuitionRange, yen } from './format'
import { examOf, subjectLabel } from './match'
import { Ja } from './parts'
import type { Unit } from './types'

export const MAX_COMPARE = 4

export function Compare({ units, all }: { units: Unit[]; all: Unit[] }) {
  if (units.length < 2) {
    return (
      <div className="page">
        <h1>比较</h1>
        <p>先把 2 到 {MAX_COMPARE} 个报考单位加入日程，再来这里并排看。</p>
        <a className="button" href="#/">去选学部</a>
      </div>
    )
  }
  const shown = units.slice(0, MAX_COMPARE)
  const eventDay = (u: Unit, kind: string) => {
    const e = u.program.events.find((x) => x.kind === kind)
    return e ? <span className="num">{day(keyDay(e)).md}</span> : '无'
  }
  const rows: [string, (u: Unit) => ReactNode][] = [
    ['出愿截止', (u) => eventDay(u, 'application')],
    ['考试日', (u) => eventDay(u, 'exam')],
    ['放榜', (u) => eventDay(u, 'result')],
    ['考试内容', (u) => <Ja>{u.program.facts.screening_method?.value.stage2.join('、') || '書類選考のみ'}</Ja>],
    ['会场', (u) => <Ja>{examOf(u.program)?.venue ?? '无'}</Ja>],
    ['EJU', (u) => {
      const e = u.program.facts.eju?.value
      if (!e) return '需确认'
      return <Ja>{[...e.required.map(subjectLabel), ...(e.choose ?? []).map((c) => `${c.from.map(subjectLabel).join('／')}から${c.n}`)].join('、')}</Ja>
    }],
    ['英语', (u) => {
      const e = u.program.facts.english?.value
      if (!e) return '需确认'
      if (e.not_required) return '不要求'
      return e.any_of!.filter((o) => !o.taken_on_or_before)
        .map((o) => <span key={o.test} className="line">{o.test} {o.min ?? '（无最低分）'}</span>)
    }],
    ['招生', (u) => capacityText(u.program, all.filter((x) => x.university === u.university))],
    ['检定料', (u) => u.program.facts.fee && yen(u.program.facts.fee.value.amount_jpy)],
    ['首年学费', (u) => u.program.facts.tuition && tuitionRange(u.program.facts.tuition.value.tiers)],
  ]
  return (
    <div className="page wide">
      <h1>比较</h1>
      {units.length > MAX_COMPARE && <p className="hint">日程里有 {units.length} 个，这里显示前 {MAX_COMPARE} 个。</p>}
      <div className="table-scroll" tabIndex={0} role="region" aria-label="比较表，可左右滑动">
        <table>
          <thead>
            <tr>
              <td />
              {shown.map((u) => (
                <th key={u.program.id} scope="col">
                  <a href={`#/p/${u.program.id}`}><Ja>{u.program.faculty}</Ja> {u.program.route}</a>
                  <small lang="ja">{u.program.departments.join('、')}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, cell]) => (
              <tr key={label}><th scope="row">{label}</th>{shown.map((u) => <td key={u.program.id}>{cell(u)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.some((u) => u.program.facts.english?.value.any_of?.some((o) => o.taken_on_or_before)) && (
        <p className="hint">有新旧两种分制的考试，这里显示新分制的要求。旧分制看各单位详情。</p>
      )}
    </div>
  )
}
