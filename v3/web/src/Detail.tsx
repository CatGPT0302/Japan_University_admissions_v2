import type { ReactNode } from 'react'
import { capacityText, day, isProfileEmpty, keyDay, routeOf, yen } from './format'
import { checkSubject, dayOf, examOf, jlptLabel, match, sessionLabel, subjectLabel, sumLabel } from './match'
import { Ja, Source } from './parts'
import { Timeline } from './Schedule'
import type { AdmissionEvent, EnglishOption, Fact, Profile, Program, SubjectReq, Unit, University } from './types'

function Part({ title, facts, university, children }: {
  title: string
  facts: (Fact<unknown> | undefined)[]
  university: University
  children: ReactNode
}) {
  return (
    <section className="part" id={title}>
      <h2>{title}</h2>
      <div className="card pad">
        {children}
        <div className="sources">{facts.map((f, i) => <Source key={i} of={f} university={university} />)}</div>
      </div>
    </section>
  )
}

export function Detail({ unit, units, profile, picked, togglePick, trustDrafts }: {
  unit: Unit
  units: Unit[]
  profile: Profile
  picked: boolean
  togglePick: () => void
  trustDrafts: boolean
}) {
  const { program: p, university: u } = unit
  const f = p.facts
  const c = u.common
  const empty = isProfileEmpty(profile)
  const result = empty ? null : match(profile, p, { trustDrafts })
  const capacity = capacityText(p, units.filter((x) => x.university === u))
  const byDepartment = f.capacity?.value.by_department
  const english = f.english?.value
  const documents = c.required_documents?.value.items.filter((d) =>
    !(d.only_if === 'english' && english?.not_required) && !(d.only_if === 'in_japan' && profile.residence === 'abroad'))

  const mark = (req: SubjectReq) => {
    if (empty) return null
    const s = checkSubject(profile, req)
    return <span className={`mark ${s}`}>{s === 'met' ? '你有' : s === 'unmet' ? '你没有' : '未填'}</span>
  }

  return (
    <article className="page detail">
      <a href="#/" className="back">返回列表</a>
      <header>
        <p>{u.name} {u.year} 年度{p.term && <>，<Ja>{p.term}日程</Ja></>}</p>
        <h1><Ja>{p.faculty}</Ja> <span className="route">{routeOf(unit)}</span></h1>
        <p><Ja>{p.departments.join('、')}</Ja></p>
        <button type="button" className="primary" aria-pressed={picked} onClick={togglePick}>{picked ? '从日程移除' : '加入日程'}</button>
      </header>

      <KeyDates events={p.events} fee={f.fee?.value} />

      {result && (
        <section className={`verdict card pad ${result.status}`}>
          <h2>{result.status === 'eligible' ? '你的条件都符合' : result.status === 'confirm' ? `有 ${result.reasons.length} 项需确认` : '现在还报不了'}</h2>
          {result.reasons.length > 0 && (
            <ul>{result.reasons.map((r) => <li key={r.text}>{r.kind === 'confirm' ? '需确认：' : r.field === 'eligibility' ? '不符：' : '差：'}{r.text}</li>)}</ul>
          )}
        </section>
      )}

      <nav className="jump glass" aria-label="本页内容">
        {[['EJU 科目', '科目'], ['英语', '英语'], ['日程', '日程'], ['要花多少钱', '费用'], ['要交的材料', '材料'], ['出愿资格', '资格']].map(([id, label]) => (
          <button key={id} type="button" onClick={() => document.getElementById(id)?.scrollIntoView({ block: 'start' })}>{label}</button>
        ))}
      </nav>

      {f.eju && (
        <Part title="EJU 科目" facts={[f.eju, c.eju_submission]} university={u}>
          <ul className="needs-list">
            {f.eju.value.required.map((r) => <li key={r.subject}><Ja>{subjectLabel(r)}</Ja>{mark(r)}</li>)}
            {f.eju.value.choose?.map((g, i) => (
              <li key={i} className="group">
                <span>下面选 {g.n} 科</span>
                <ul>{g.from.map((r) => <li key={r.subject}><Ja>{subjectLabel(r)}</Ja>{mark(r)}</li>)}</ul>
              </li>
            ))}
            {f.eju.value.one_of?.length && (
              <li className="group">
                <span>下面任选一套</span>
                <ul>{f.eju.value.one_of.map((set, i) => (
                  <li key={i}><Ja>{set.map(subjectLabel).join('＋')}</Ja></li>
                ))}</ul>
              </li>
            )}
          </ul>
          {f.eju.value.combined_min && <p><Ja>{sumLabel(f.eju.value)}</Ja>要 <b className="num">{f.eju.value.combined_min.min}</b> 分以上。</p>}
          {f.eju.value.or_jlpt && (
            <p>没有 EJU 也可以用 <b>{jlptLabel(f.eju.value.or_jlpt)}</b>
              {f.eju.value.or_jlpt.taken_from && `（${f.eju.value.or_jlpt.taken_from.replace(/-0?/, ' 年 ')} 月以后考的）`}代替。</p>
          )}
          <p>
            可以用{f.eju.value.sessions.map(sessionLabel).join('、')}的成绩
            {c.eju_submission && `，${c.eju_submission.value.sessions_submittable > 1 ? '最多可以' : '只能'}交 ${c.eju_submission.value.sessions_submittable} 回`}。出题语言：{f.eju.value.language?.map((l) => (l === 'ja' ? '日语' : '英语')).join('或') ?? '原文没写'}。
          </p>
        </Part>
      )}

      {english && (
        <Part title="英语" facts={[f.english, english.not_required ? undefined : c.english_submission]} university={u}>
          {english.not_required ? <p>不要求英语成绩。</p> : (
            <>
              <p>下面任选一种：</p>
              <dl className="thresholds">
                {english.any_of?.map((o) => (
                  <div key={o.test + (o.taken_on_or_after ?? '')}>
                    <dt>{o.test}{whenTaken(o) && <small>{whenTaken(o)}</small>}</dt>
                    <dd>{o.also ? <>还要交 {o.also}</> : o.min == null ? '没有最低分，但必须提交' : <><b className="num">{o.min}</b> 分以上</>}</dd>
                  </div>
                ))}
              </dl>
              {english.valid_from && <p>{cn(english.valid_from)}{english.valid_to ? `到${cn(english.valid_to)}之间` : '以后'}考的才有效。</p>}
              <EnglishSubmission rules={c.english_submission?.value} tests={english.any_of?.map((o) => o.test) ?? []} />
            </>
          )}
        </Part>
      )}

      {f.screening_method && (
        <Part title="怎么选拔" facts={[f.screening_method]} university={u}>
          <p>
            <Ja>{f.screening_method.value.stage1}</Ja>
            {f.screening_method.value.stage2.length > 0 && <>{p.events.some((e) => e.kind === 'stage1_result') ? '，合格后考 ' : '，考 '}<Ja>{f.screening_method.value.stage2.join('、')}</Ja></>}。
          </p>
        </Part>
      )}

      <section className="part" id="日程">
        <h2>日程</h2>
        <Timeline units={[unit]} residence={profile.residence} showNames={false} foldPast={false} />
      </section>

      {capacity && (
        <Part title="招生人数" facts={[f.capacity]} university={u}>
          <p>{capacity}。</p>
          {byDepartment && (
            <dl className="money">{Object.entries(byDepartment).map(([d, n]) => <div key={d}><dt><Ja>{d}</Ja></dt><dd><b className="num">{n}</b> 人</dd></div>)}</dl>
          )}
        </Part>
      )}

      {(f.fee || f.tuition) && (
        <Part title="要花多少钱" facts={[f.fee, f.tuition]} university={u}>
          <dl className="money">
            {f.fee && <div><dt>检定料{f.fee.value.stage2_amount_jpy && <small>一次合格后再交 {yen(f.fee.value.stage2_amount_jpy)}</small>}
              <small>{f.fee.value.handling_fee_jpy == null ? '另有手续费，原文没写金额' : `另加手续费 ${yen(f.fee.value.handling_fee_jpy)}`}</small></dt><dd>{yen(f.fee.value.amount_jpy)}</dd></div>}
            {f.tuition?.value?.tiers.map((t) => (
              <div key={t.first_year_total + (t.departments?.join() ?? '')} className="tier">
                <dt>首年学费合计{t.departments?.length ? <small lang="ja">{t.departments.join('、')}</small> : null}
                  <small>入学手续时交 {yen(t.at_enrollment)}，秋学期交 {yen(t.autumn)}</small></dt>
                <dd>{yen(t.first_year_total)}</dd>
              </div>
            ))}
          </dl>
          {f.tuition?.value?.reference_year && <p className="hint">学费是 {f.tuition.value.reference_year} 年度的参考值，{u.year} 年度的还没定。</p>}
          {f.tuition?.status === 'missing' && <p className="hint">募集要项没有写学费，请看大学官网。</p>}
        </Part>
      )}

      {documents && (
        <Part title="要交的材料" facts={[c.required_documents]} university={u}>
          <ul className="plain-list" lang="ja">{documents.map((d) => <li key={d.name}>{d.name}</li>)}</ul>
        </Part>
      )}

      <Part title="出愿资格" facts={[c.eligibility, f.eligibility, c.combination_rules]} university={u}>
        <ul className="plain-list">
          {c.eligibility?.value.items.map((x) => <li key={x}>{x}</li>)}
          {f.eligibility && f.eligibility.value.period && (
            <li>
              <b>{cn(f.eligibility.value.period[0])}到{cn(f.eligibility.value.period[1])}之间，
              {f.eligibility.value.japan_residence_registration === 'must_not_have' ? '没有在日本登记过住民票' : '在日本有住民票'}</b>
            </li>
          )}
        </ul>
        {c.combination_rules && (
          <p>{c.combination_rules.value.other_faculties === false ? `${u.name}只能报一个学科。`
            : c.combination_rules.value.same_faculty_departments ? '同一学部的几个学科可以同时报。' : '不同学部可以同时报，同一学部里只能报一个。'}</p>
        )}
      </Part>

      {f.study_campus?.value && <p className="hint">入学后在<Ja>{f.study_campus.value}</Ja>校区上课{f.prefecture?.value && <>（<Ja>{f.prefecture.value}</Ja>）</>}。</p>}
      {f.study_campus?.status === 'missing' && (
        <p className="hint">募集要项没有写入学后在哪个校区上课，考试会场不一定就是上课的校区。请看大学官网。</p>
      )}
    </article>
  )
}

/** The four things students look for first. */
function KeyDates({ events, fee }: { events: AdmissionEvent[]; fee?: { amount_jpy: number; stage2_amount_jpy?: number | null } }) {
  const find = (kind: string) => events.find((e) => e.kind === kind)
  const due = find('documents_due') ?? find('application')
  const exam = examOf({ events } as Program)
  const result = find('result')
  const cell = (label: string, iso?: string, none = '没写') => {
    const d = iso ? day(iso) : null
    return <div><dt>{label}</dt><dd>{d ? <><b className="num">{d.md}</b> 周{d.week}</> : none}</dd></div>
  }
  return (
    <dl className="key card">
      {cell(find('documents_due') ? '材料截止' : '出愿截止', due && keyDay(due))}
      {cell('考试', exam && dayOf(exam), '不用考')}
      {cell('放榜', result?.starts_at ?? result?.ends_at ?? undefined)}
      {fee && <div><dt>检定料</dt><dd><b className="num">{((fee.amount_jpy + (fee.stage2_amount_jpy ?? 0)) / 10000).toFixed(1).replace(/\.0$/, '')}</b> 万日元</dd></div>}
    </dl>
  )
}

const cn = (iso: string) => {
  const { y, m, d } = day(iso)
  return `${y} 年 ${m} 月 ${d} 日`
}

const whenTaken = (o: EnglishOption) =>
  o.taken_on_or_before ? `${cn(o.taken_on_or_before)}以前考的`
    : o.taken_on_or_after ? `${cn(o.taken_on_or_after)}以后考的` : null

function EnglishSubmission({ rules, tests }: { rules?: Record<string, string | boolean>; tests: string[] }) {
  if (!rules) return null
  const lines = [
    tests.includes('TOEFL iBT') && rules.toefl_institution_code && `TOEFL 要从 ETS 直接送分，学校代码 ${rules.toefl_institution_code}`,
    tests.includes('TOEFL iBT') && rules.toefl_mybest_accepted === false && 'TOEFL 只看单次成绩，不认 MyBest',
    tests.includes('TOEIC L&R') && rules.toeic_ip_accepted === false && 'TOEIC 的 IP 考试（团体考）不行',
    tests.includes('TOEIC L&R') && rules.toeic_digital_certificate_accepted === false && 'TOEIC 要交纸质原件，电子版不行',
    tests.includes('IELTS') && rules.ielts_module && `IELTS 要 ${rules.ielts_module} 类`,
    tests.includes('IELTS') && rules.ielts_one_skill_retake_accepted === false && 'IELTS 单科重考成绩不行',
  ].filter(Boolean)
  return <ul className="plain-list">{lines.map((l) => <li key={String(l)}>{l}</li>)}</ul>
}
