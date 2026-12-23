import type { AdmissionEvent, Eju, English, EnglishOption, EnglishScore, Fact, Profile, Program, SubjectReq, Unit } from './types'

export interface Reason {
  kind: 'fail' | 'confirm'
  field: 'eju' | 'english' | 'eligibility'
  text: string
}

export interface Match {
  status: 'eligible' | 'confirm' | 'ineligible'
  reasons: Reason[]
}

const SUBJECTS = {
  japanese: '日本語', general: '総合科目', math: '数学', physics: '物理', chemistry: '化学', biology: '生物',
} as const

export function subjectLabel(s: SubjectReq): string {
  const course = s.course ? `（コース${s.course.join('・')}）` : ''
  const writing = s.excludes_writing === false ? '（含記述）' : s.excludes_writing ? '（不含記述）' : ''
  const min = s.min != null ? `${writing} ${s.min} 分以上` : ''
  return SUBJECTS[s.subject] + course + min
}

export function sessionLabel(s: string): string {
  const [year, n] = s.split('-')
  return `${year} 年度第 ${n} 回`
}

type SubjectState = 'met' | 'unmet' | 'unknown'

const WRITING_MAX = 50

/** When the writing score is not filled in, answer only if it cannot change the result. */
function reaches(score: number, writing: number | null, min: number): SubjectState {
  if (score + (writing ?? 0) >= min) return 'met'
  return writing == null && score + WRITING_MAX >= min ? 'unknown' : 'unmet'
}

export function checkSubject(profile: Profile, req: SubjectReq): SubjectState {
  if (!(req.subject in profile.subjects)) return 'unmet'
  if (req.course) {
    if (profile.mathCourse == null) return 'unknown'
    if (!req.course.includes(profile.mathCourse)) return 'unmet'
  }
  if (req.min != null) {
    const score = profile.subjects[req.subject]
    if (score == null) return 'unknown'
    return reaches(score, req.excludes_writing === false ? profile.writing : 0, req.min)
  }
  return 'met'
}

/** The threshold that applies to a score depends on the day the test was taken. */
function applies(option: EnglishOption, score: EnglishScore): boolean | null {
  if (option.test !== score.test) return false
  const { taken_on_or_before: before, taken_on_or_after: after } = option
  if (!before && !after) return true
  if (!score.date) return null
  return (!before || score.date <= before) && (!after || score.date >= after)
}

export function checkEnglish(rule: English, scores: EnglishScore[]): Omit<Reason, 'field'> | null {
  if (rule.not_required) return null
  const options = rule.any_of ?? []
  const tests = [...new Set(options.map((o) => o.test))]
  let unsure: string | null = null
  const failed: string[] = []
  for (const score of scores) {
    if (!tests.includes(score.test)) continue
    if (score.date && ((rule.valid_from && score.date < rule.valid_from) || (rule.valid_to && score.date > rule.valid_to))) {
      failed.push(`${score.test} 不在有效期内（${rule.valid_to ? `${rule.valid_from} 至 ${rule.valid_to}` : `要 ${rule.valid_from} 以后考的`}）`)
      continue
    }
    for (const option of options) {
      const fits = applies(option, score)
      if (fits === false) continue
      if (fits === null || (!score.date && (rule.valid_from || rule.valid_to))) {
        unsure ??= `填上 ${score.test} 的受验日期才能判断`
      } else if (option.min == null || (score.score != null && score.score >= option.min)) {
        if (option.also) {
          unsure ??= `用 ${score.test} 的话，还要交 ${option.also}`
          continue
        }
        return null // any one test is enough
      } else if (score.score == null) {
        unsure ??= `填上 ${score.test} 的分数才能判断`
      } else {
        failed.push(`${score.test} 要 ${option.min} 分以上，你是 ${score.score} 分`)
      }
    }
  }
  if (unsure) return { kind: 'confirm', text: unsure }
  if (failed.length) return { kind: 'fail', text: failed.join('；') }
  return { kind: 'fail', text: `英语成绩（${tests.join('、')}${tests.length > 1 ? ' 任一' : ''}）` }
}

const both = (set: SubjectReq[]) => set.map(subjectLabel).join('＋')

function ejuReasons(profile: Profile, rule: Eju): Reason[] {
  const reasons: Reason[] = []
  const add = (kind: Reason['kind'], text: string) => reasons.push({ kind, field: 'eju', text })
  for (const req of rule.required) {
    const state = checkSubject(profile, req)
    if (state === 'unmet') add('fail', `EJU ${subjectLabel(req)}`)
    if (state === 'unknown') add('confirm', `填上 EJU ${subjectLabel(req)} 的详情才能判断`)
  }
  for (const group of rule.choose ?? []) {
    const states = group.from.map((r) => checkSubject(profile, r))
    const met = states.filter((s) => s === 'met').length
    const possible = met + states.filter((s) => s === 'unknown').length
    const names = group.from.map(subjectLabel).join('、')
    if (possible < group.n) add('fail', `EJU ${names} 选 ${group.n}`)
    else if (met < group.n) add('confirm', `填上 EJU ${names} 的详情才能判断`)
  }
  if (rule.one_of?.length) {
    const sets = rule.one_of.map((set) => set.map((r) => checkSubject(profile, r)))
    if (!sets.some((set) => set.every((s) => s === 'met'))) {
      const possible = sets.some((set) => !set.includes('unmet'))
      const names = rule.one_of.map(both).join('，或 ')
      add(possible ? 'confirm' : 'fail', possible ? `填上分数才能判断 EJU ${names}` : `EJU ${names}`)
    }
  }
  if (rule.combined_min && !reasons.length) {
    const { min, includes_writing } = rule.combined_min
    const text = `EJU ${sumLabel(rule)} ${min} 分以上`
    const chosen = (rule.choose ?? []).map((g) =>
      g.from.filter((r) => checkSubject(profile, r) === 'met').map((r) => profile.subjects[r.subject]))
    const scores = [...rule.required.map((r) => profile.subjects[r.subject]), ...chosen.map((c) =>
      c.some((x) => x == null) ? null : Math.max(...(c as number[])))]
    const state = scores.some((s) => s == null) ? 'unknown'
      : reaches((scores as number[]).reduce((x, y) => x + y, 0), includes_writing ? profile.writing : 0, min)
    if (state === 'unmet') add('fail', text)
    if (state === 'unknown') add('confirm', `填上分数才能判断 ${text}`)
  }
  if (Object.keys(profile.subjects).length) {
    if (!profile.ejuSession) add('confirm', '选了 EJU 是哪一回才能判断')
    else if (!rule.sessions.includes(profile.ejuSession)) add('fail', `EJU ${sessionLabel(profile.ejuSession)}的成绩不能用`)
    if (rule.language && !rule.language.includes(profile.ejuLanguage)) {
      add('fail', `EJU 要用${rule.language.map((l) => (l === 'ja' ? '日语' : '英语')).join('或')}出题`)
    }
    if (!rule.language && profile.ejuLanguage === 'en') add('confirm', '原文没写能不能用英语出题的 EJU')
  }
  return reasons
}

export const sumLabel = (rule: Eju) => [
  ...rule.required.map(subjectLabel), rule.combined_min?.includes_writing && '記述',
  ...(rule.choose ?? []).map((g) => g.from.map(subjectLabel).join('或')),
].filter(Boolean).join('＋') + ' 合计'

export const jlptLabel = (j: NonNullable<Eju['or_jlpt']>) => `JLPT ${j.level} ${j.passed ? '合格' : '考过就行'}`

/** JLPT can stand in for EJU, so what is missing on the EJU side only counts when JLPT does not help. */
export function checkEju(profile: Profile, rule: Eju): Reason[] {
  const jlpt = rule.or_jlpt
  // The profile records N1 only. An N1 pass is not assumed to replace an N2 certificate.
  if (jlpt?.level === 'N1' && (profile.jlptN1 === 'passed' || (profile.jlptN1 === 'taken' && !jlpt.passed))) return []
  const reasons = ejuReasons(profile, rule)
  if (jlpt && reasons.some((r) => r.kind === 'fail')) {
    const text = `${reasons.filter((r) => r.kind === 'fail').map((r) => r.text).join('；')}，或者 ${jlptLabel(jlpt)}`
    return [{ kind: 'fail', field: 'eju', text }]
  }
  return reasons
}

export interface MatchOptions {
  /** Preview builds only: judge with drafts as if a person had confirmed them. */
  trustDrafts?: boolean
}

export function match(profile: Profile, program: Program, { trustDrafts = false }: MatchOptions = {}): Match {
  const reasons: Reason[] = []
  const usable = (f?: Fact<unknown>) =>
    f && (f.status === 'confirmed' || f.status === 'edited' || (trustDrafts && f.status === 'draft'))
  const { eju, english, eligibility } = program.facts

  if (!usable(eju)) {
    reasons.push({ kind: 'confirm', field: 'eju', text: 'EJU 要求需要向大学确认' })
  } else {
    reasons.push(...checkEju(profile, eju!.value))
  }

  if (!usable(english)) {
    reasons.push({ kind: 'confirm', field: 'english', text: '英语要求需要向大学确认' })
  } else {
    const r = checkEnglish(english!.value, profile.english)
    if (r) reasons.push({ field: 'english', ...r })
  }

  if (eligibility) {
    if (!usable(eligibility)) {
      reasons.push({ kind: 'confirm', field: 'eligibility', text: '住民票条件需要向大学确认' })
    } else {
      const { japan_residence_registration: rule, period } = eligibility.value
      const during = period ? `${period[0]} 至 ${period[1]} ` : ''
      const text = rule === 'must_not_have' ? `${during}不能在日本登记住民票` : `${during}必须在日本登记住民票`
      if (!profile.residence) reasons.push({ kind: 'confirm', field: 'eligibility', text })
      else if ((profile.residence === 'japan') === (rule === 'must_not_have')) {
        reasons.push({ kind: 'fail', field: 'eligibility', text })
      }
    }
  }

  const status = reasons.some((r) => r.kind === 'fail') ? 'ineligible' : reasons.length ? 'confirm' : 'eligible'
  return { status, reasons }
}

export const examOf = (p: Program): AdmissionEvent | undefined => p.events.find((e) => e.kind === 'exam')
export const dayOf = (e: AdmissionEvent): string => (e.starts_at ?? e.ends_at)!.slice(0, 10)

export interface Clash {
  kind: 'same_day' | 'combination'
  ids: string[]
  text: string
}

export const unitName = (p: Program) => `${p.faculty} ${p.route}`

/** Problems between programs the student wants to apply to together. */
export function clashes(units: Unit[]): Clash[] {
  const found: Clash[] = []
  const byDay = new Map<string, Unit[]>()
  for (const u of units) {
    const exam = examOf(u.program)
    if (exam) byDay.set(dayOf(exam), [...(byDay.get(dayOf(exam)) ?? []), u])
  }
  for (const university of new Set(units.map((u) => u.university))) {
    const own = units.filter((u) => u.university === university)
    if (own.length < 2 || university.common.combination_rules?.value?.other_faculties !== false) continue
    found.push({ kind: 'combination', ids: own.map((u) => u.program.id), text: `${university.name}只能报一个学科，你选了 ${own.length} 个` })
  }
  units.forEach((a, i) =>
    units.slice(i + 1).forEach((b) => {
      if (a.university !== b.university) return
      const rules = a.university.common.combination_rules
      if (!rules || rules.value == null || rules.value.other_faculties === false) return
      const pair = [a.program.slug, b.program.slug]
      const route = rules.value.routes?.find((r) => pair.every((s) => r.programs.includes(s)))
      const allowed = route ? route.allowed : a.program.faculty !== b.program.faculty || rules.value.same_faculty_departments
      if (allowed) return
      const names = route
        ? `${unitName(a.program)}和${b.program.route}`
        : `${a.program.faculty}的${a.program.departments.join('・')}和${b.program.departments.join('・')}`
      found.push({ kind: 'combination', ids: [a.program.id, b.program.id], text: `${a.university.name}：${names}不能同时报` })
    }),
  )
  for (const [day, us] of byDay) {
    const excluded = (a: Unit, b: Unit) =>
      found.some((c) => c.kind === 'combination' && c.ids.includes(a.program.id) && c.ids.includes(b.program.id))
    // Two units that cannot be combined anyway do not need a second warning.
    if (!us.some((a, i) => us.slice(i + 1).some((b) => !excluded(a, b)))) continue
    const many = new Set(us.map((u) => u.university)).size > 1
    const [, m, d] = day.split('-').map(Number)
    found.push({
      kind: 'same_day',
      ids: us.map((u) => u.program.id),
      text: `${m}/${d} 同一天考试：${[...new Set(us.map((u) => (many ? u.university.name : '') + u.program.faculty))].join('、')}。先确认时间能不能错开`,
    })
  }
  return found
}
