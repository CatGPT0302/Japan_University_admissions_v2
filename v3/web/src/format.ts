import type { AdmissionEvent, Profile, Program, TuitionTier, Unit } from './types'

export const KIND: Record<string, string> = {
  eligibility_precheck: '事前资格审查截止', mypage_open: 'My Page 开放注册', overseas_contact: '海外申请者先联系',
  application: '出愿', documents_due: '寄材料', stage2_application: '二次审查登记', fee_payment: '交检定料', admission_ticket: '受験票可下载', stage1_result: '一次选考放榜',
  exam: '考试', result: '最终放榜', enrollment: '入学手续', refund_request: '检定料退费申请截止',
}

const WEEK = '日一二三四五六'

/** Everything is shown in Japan time, whatever the time zone of the device. */
export const day = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return { y, m, d, md: `${m}/${d}`, week: WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] }
}
export const time = (iso: string | null) => (iso?.includes('T') ? iso.slice(11, 16) : null)

export const todayInJapan = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)

export const daysUntil = (iso: string, today: string) =>
  Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(today)) / 86400e3)

/** The day that matters: the deadline if there is one, otherwise the day itself. */
export const keyDay = (e: AdmissionEvent) => (e.ends_at ?? e.starts_at)!.slice(0, 10)

/** Steps whose name does not already say that the date is a deadline. */
export const hasDeadline = (e: AdmissionEvent) =>
  e.ends_at != null && ['application', 'documents_due', 'stage2_application', 'fee_payment', 'enrollment', 'overseas_contact'].includes(e.kind)

export const yen = (n: number) => `${n.toLocaleString('en-US')} 日元`
export const man = (n: number) => `${(n / 10000).toFixed(1).replace(/\.0$/, '')} 万日元`

export function tuitionRange(p: Program): string | null {
  const v = p.facts.tuition?.value
  if (!v) return null
  const tiers: TuitionTier[] = v.tiers
  const all = tiers.map((t) => t.first_year_total)
  const [lo, hi] = [Math.min(...all), Math.max(...all)]
  return lo === hi ? man(lo) : `${man(lo).replace(' 万日元', '')}–${man(hi)}`
}

export function capacityText(p: Program, units: Unit[]): string | null {
  const c = p.facts.capacity?.value
  if (!c) return null
  const others = (c.shared_with ?? []).filter((s) => s !== p.slug)
  if (c.total == null) return '招若干人'
  const n = `${c.approximate ? '约 ' : ''}${c.total} 人`
  if (!others.length) return `招 ${n}`
  const partners = units.filter((u) => others.includes(u.program.slug)).map((u) => u.program)
  const sameRoute = partners.every((q) => q.route === p.route)
  if (sameRoute && partners.every((q) => q.faculty === p.faculty)) return `同学部几个学科共招 ${n}`
  const label = sameRoute ? '全学部' : [...new Set([p, ...partners].map((q) => q.route))].sort().join('和')
  return `${label}共招 ${n}`
}

export function mailRule(e: AdmissionEvent, residence: Profile['residence']) {
  const r = e.submission_rules
  if (!r) return null
  return (residence === 'abroad' ? r.mail_from_abroad : r.mail_from_japan) ?? null
}

/** The route is worth showing only where a university has more than one. */
export const routeOf = ({ program, university }: Unit) =>
  new Set(university.programs.map((q) => q.route)).size > 1 ? program.route : ''

export const isProfileEmpty = (p: Profile) => !p.jlptN1 && !p.residence && !p.ejuSession && !Object.keys(p.subjects).length && !p.english.length
