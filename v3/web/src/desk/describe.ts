import { KIND, day, yen } from '../format'
import { jlptLabel, sessionLabel, subjectLabel } from '../match'
import { RULE_TEXT } from '../parts'
import type { Eju, English, MailRule, SubjectReq, TuitionTier } from '../types'
import type { CellData } from './api'

const FIELD: Record<string, string> = {
  eju: 'EJU 科目', english: '英语', capacity: '招生人数', fee: '检定料', tuition: '首年学费', study_campus: '上课校区',
  prefecture: '校区所在地', screening_method: '怎么选拔', eligibility: '出愿资格', required_documents: '要交的材料',
  combination_rules: '能不能同时报', refund_policy: '检定料退不退', eju_submission: 'EJU 怎么交',
  english_submission: '英语成绩怎么交', payment: '付款期限', enrollment_payment: '入学手续付款', result_notice: '放榜方式',
}
export const cellTitle = (c: CellData) => (c.is_event ? KIND : FIELD)[c.name] ?? c.name

/** Names of the keys that appear in values, for the plain view and the editor. */
export const KEY: Record<string, string> = {
  starts_at: '开始', ends_at: '截止', venue: '会场', submission_rules: '邮寄规则', mail_from_japan: '从日本寄',
  mail_from_abroad: '从海外寄', exception_note: '补充说明', conflict: '原文矛盾', explain: '说明', page: '页码', quote: '原文',
  sessions: '能用的回', language: '出题语言', required: '必考', choose: '选考', one_of: '任选一套', subject: '科目', course: '数学コース',
  min: '最低分', excludes_writing: '不含記述', combined_min: '合计最低分', includes_writing: '含記述', or_jlpt: '可用 JLPT 代替',
  level: '级别', passed: '要合格', taken_from: '从什么时候起考的', n: '选几科', from: '从哪些里选', any_of: '任选一种', test: '考试',
  taken_on_or_before: '这天以前考的', taken_on_or_after: '这天以后考的', submission_required: '必须提交', also: '还要一起交',
  valid_from: '有效期从', valid_to: '有效期到', not_required: '不要求', total: '人数', approximate: '「程度」（约）', shared_with: '和谁共用名额',
  by_department: '各学科', amount_jpy: '金额（日元）', handling_fee_jpy: '手续费（日元）', stage2_amount_jpy: '二次再交（日元）',
  tiers: '各档学费', departments: '学科', entrance_fee: '入学金', at_enrollment: '入学手续时交', autumn: '秋学期交',
  first_year_total: '首年合计', reference_year: '参考的是哪一年', stage1: '第一步', stage2: '之后考什么', items: '内容', name: '名称', only_if: '只有这种情况要交',
  same_faculty_departments: '同学部的几个学科', other_faculties: '别的学部', routes: '入试类型之间', programs: '报考单位', allowed: '可以',
  handling_fee_refundable: '手续费能退', sessions_submittable: '最多交几回', japan_residence_registration: '日本住民票', period: '期间',
  toefl_institution_code: 'TOEFL 学校代码', toefl_mybest_accepted: 'TOEFL MyBest', toefl_home_edition_accepted: 'TOEFL 家考',
  toeic_ip_accepted: 'TOEIC IP', toeic_digital_certificate_accepted: 'TOEIC 电子证书', ielts_module: 'IELTS 类别',
  ielts_one_skill_retake_accepted: 'IELTS 单科重考', days_after_application: '出愿后几天内',
}
export const keyName = (k: string) => KEY[k] ?? k

type Line = [string, string]
const RULE: Record<string, string> = RULE_TEXT satisfies Record<MailRule, string>
const list = (r: SubjectReq[]) => r.map(subjectLabel).join('、')
const yes = (v: boolean) => (v ? '可以' : '不可以')

function plain(v: unknown): string {
  if (v === null || v === undefined) return '没写'
  if (typeof v === 'boolean') return v ? '是' : '否'
  if (Array.isArray(v)) return v.map(plain).join('、')
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${keyName(k)}：${plain(x)}`).join('，')
  return String(v)
}

export function when(iso: string): string {
  const { y, md, week } = day(iso)
  return `${y}/${md}（${week}）${iso.includes('T') ? ` ${iso.slice(11, 16)}` : ''}`
}

/** What the stored value says, one checkable statement per line. */
export function describe(c: CellData): Line[] {
  const v = c.value as any // eslint-disable-line -- each branch below knows its own shape
  if (v === null || v === undefined) return []
  if (c.is_event) {
    return [
      v.starts_at && ['开始', when(v.starts_at)], v.ends_at && ['截止', when(v.ends_at)], v.venue && ['会场', v.venue],
      v.submission_rules?.mail_from_japan && ['从日本寄', RULE[v.submission_rules.mail_from_japan]],
      v.submission_rules?.mail_from_abroad && ['从海外寄', RULE[v.submission_rules.mail_from_abroad]],
      v.exception_note && ['补充说明', v.exception_note],
      v.conflict && ['原文矛盾', `${v.conflict.explain}（第 ${v.conflict.page} 页：${v.conflict.quote}）`],
    ].filter(Boolean) as Line[]
  }
  switch (c.name) {
    case 'eju': {
      const e = v as Eju
      return [
        ['必考', list(e.required) || '没有'],
        ...(e.choose ?? []).map((g): Line => [`选 ${g.n} 科`, list(g.from)]),
        ...(e.one_of?.length ? [['任选一套', e.one_of.map((s) => s.map(subjectLabel).join('＋')).join('　或　')] as Line] : []),
        ...(e.combined_min ? [['合计最低分', `${e.combined_min.min} 分（${e.combined_min.includes_writing ? '含' : '不含'}記述）`] as Line] : []),
        ...(e.or_jlpt ? [['可以代替', `${jlptLabel(e.or_jlpt)}${e.or_jlpt.taken_from ? `，${e.or_jlpt.taken_from} 以后考的` : ''}`] as Line] : []),
        ['能用的回', e.sessions.map(sessionLabel).join('、')],
        ['出题语言', e.language?.map((l) => (l === 'ja' ? '日语' : '英语')).join('或') ?? '原文没写'],
      ]
    }
    case 'english': {
      const e = v as English
      if (e.not_required) return [['要求', '不要求英语成绩']]
      return [
        ...(e.any_of ?? []).map((o): Line => [o.test, [
          o.min == null ? '必须提交，没有最低分' : `${o.min} 分以上`,
          o.taken_on_or_before && `${o.taken_on_or_before} 以前考的`, o.taken_on_or_after && `${o.taken_on_or_after} 以后考的`, o.also && `还要交 ${o.also}`,
        ].filter(Boolean).join('，')]),
        ['有效期', `${e.valid_from ?? '没写'} 到 ${e.valid_to ?? '没写'}`],
      ]
    }
    case 'capacity': return [
      ['人数', v.total == null ? '若干名' : `${v.approximate ? '约 ' : ''}${v.total} 人${v.shared_with?.length ? '（下面几个单位共用）' : ''}`],
      ...Object.entries(v.by_department ?? {}).map(([d, n]): Line => [d, `${n} 人`])]
    case 'fee': return [['检定料', yen(v.amount_jpy)],
      ['手续费', v.handling_fee_jpy == null ? '有，但没写金额' : yen(v.handling_fee_jpy)],
      ...(v.stage2_amount_jpy ? [['二次再交', yen(v.stage2_amount_jpy)] as Line] : [])]
    case 'tuition': return [
      ...(v.reference_year ? [['注意', `这是 ${v.reference_year} 年度的参考值`] as Line] : []),
      ...(v.tiers as TuitionTier[]).map((t): Line => [t.departments?.join('、') || '首年合计',
        `${yen(t.first_year_total)}（入学手续时 ${yen(t.at_enrollment)}，其中入学金 ${yen(t.entrance_fee)}；秋学期 ${yen(t.autumn)}）`])]
    case 'screening_method': return [['第一步', v.stage1], ['之后考', v.stage2?.join('、') || '不再考试']]
    case 'combination_rules': return [
      ['别的学部', v.other_faculties === false ? '不能同时报' : '可以同时报'],
      ['同学部的几个学科', v.same_faculty_departments ? '可以同时报' : '不能同时报'],
      ...(v.routes ?? []).map((r: any): Line => [r.programs.join('、'), `${yes(r.allowed)}同时报`])]
  }
  if (Array.isArray(v.items)) return v.items.map((x: any, i: number): Line => [`${i + 1}`, typeof x === 'string' ? x : x.name])
  if (typeof v !== 'object') return [['内容', String(v)]]
  return Object.entries(v).map(([k, x]): Line => [keyName(k), k.endsWith('_accepted') ? yes(x as boolean) : plain(x)])
}
