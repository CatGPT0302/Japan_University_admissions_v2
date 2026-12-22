import { describe, expect, it } from 'vitest'
import { checkEnglish, clashes, match } from './match'
import type { English, Fact, Profile, Program, ProgramFacts, Unit, University } from './types'

const fact = <T,>(value: T, status: Fact<T>['status'] = 'confirmed'): Fact<T> => ({ value, status, page: 1, quote: '原文' })

const profile = (p: Partial<Profile> = {}): Profile => ({
  residence: 'japan', ejuSession: '2026-1', ejuLanguage: 'ja', mathCourse: 1,
  subjects: { japanese: 300, general: 150, math: 120 },
  english: [{ test: 'TOEIC L&R', score: 700, date: '2026-05-01' }],
  ...p,
})

const program = (facts: Partial<ProgramFacts> = {}, rest: Partial<Program> = {}): Program => ({
  id: 'x', slug: 'x', faculty: '法学部', departments: ['法律学科'], route: 'Ⅰ型', term: null, events: [],
  facts: {
    eju: fact({ sessions: ['2025-2', '2026-1'], language: ['ja'], required: [{ subject: 'japanese' }] }),
    english: fact({ any_of: [{ test: 'TOEIC L&R', min: 600 }], valid_from: '2024-10-01', valid_to: '2026-07-31' }),
    ...facts,
  },
  ...rest,
})

const eju = (extra: object) => fact({ sessions: ['2026-1'], language: ['ja' as const], required: [], ...extra })

describe('priority', () => {
  it('eligible when every confirmed rule is met', () => {
    expect(match(profile(), program())).toEqual({ status: 'eligible', reasons: [] })
  })

  it('a definite failure beats something unconfirmed (SPEC section 7)', () => {
    const p = program({
      eju: eju({ required: [{ subject: 'japanese', min: 280 }] }),
      english: fact({ any_of: [] }, 'needs_inquiry'),
    })
    const result = match(profile({ subjects: { japanese: 200 } }), p)
    expect(result.status).toBe('ineligible')
    expect(result.reasons.map((r) => r.kind)).toEqual(['fail', 'confirm'])
  })

  it.each(['needs_inquiry', 'missing', 'draft'] as const)('%s facts lead to confirm, never to a verdict', (status) => {
    const p = program({ english: fact({ any_of: [{ test: 'IELTS', min: 9 }] }, status) })
    expect(match(profile(), p).status).toBe('confirm')
  })

  it('judges with drafts only when asked to', () => {
    const p = program({ english: fact({ any_of: [{ test: 'IELTS', min: 9 }] }, 'draft') })
    expect(match(profile(), p, { trustDrafts: true }).status).toBe('ineligible')
  })
})

describe('EJU', () => {
  it('lists every missing subject', () => {
    const p = program({ eju: eju({ required: [{ subject: 'physics' }, { subject: 'math', course: [2] }] }) })
    expect(match(profile(), p).reasons.map((r) => r.text)).toEqual(['EJU 物理', 'EJU 数学（コース2）'])
  })

  it('choose can cross subjects and accept either maths course', () => {
    const p = program({ eju: eju({ choose: [{ n: 1, from: [{ subject: 'general' }, { subject: 'math', course: [1, 2] }] }] }) })
    expect(match(profile({ subjects: { japanese: null, math: null }, mathCourse: 2 }), p).status).toBe('eligible')
    expect(match(profile({ subjects: { japanese: null }, mathCourse: null }), p).status).toBe('ineligible')
  })

  it('choose 2 needs two', () => {
    const p = program({ eju: eju({ choose: [{ n: 2, from: [{ subject: 'physics' }, { subject: 'chemistry' }] }] }) })
    expect(match(profile({ subjects: { physics: null } }), p).status).toBe('ineligible')
  })

  it('needs a score only when there is a minimum', () => {
    const p = program({ eju: eju({ required: [{ subject: 'japanese', min: 280 }] }) })
    expect(match(profile({ subjects: { japanese: null } }), p).status).toBe('confirm')
    expect(match(profile({ subjects: { japanese: 280 } }), p).status).toBe('eligible')
  })

  it('rejects a session or language that is not accepted', () => {
    expect(match(profile({ ejuSession: '2024-2' }), program()).status).toBe('ineligible')
    expect(match(profile({ ejuLanguage: 'en' }), program()).status).toBe('ineligible')
    expect(match(profile({ ejuSession: null }), program()).status).toBe('confirm')
  })
})

describe('English', () => {
  const toefl: English = {
    any_of: [
      { test: 'TOEFL iBT', taken_on_or_before: '2026-01-20', min: 45 },
      { test: 'TOEFL iBT', taken_on_or_after: '2026-01-21', min: 3 },
      { test: 'IELTS', min: 4 },
    ],
    valid_from: '2024-10-01', valid_to: '2026-07-31',
  }
  const taken = (test: string, score: number | null, date: string) => checkEnglish(toefl, [{ test, score, date }])

  it('uses the threshold for the test date', () => {
    expect(taken('TOEFL iBT', 45, '2026-01-20')).toBeNull()
    expect(taken('TOEFL iBT', 44, '2026-01-20')?.kind).toBe('fail')
    expect(taken('TOEFL iBT', 3, '2026-01-21')).toBeNull()
    expect(taken('TOEFL iBT', 2.5, '2026-01-21')?.kind).toBe('fail')
  })

  it('asks for the date or score when the answer depends on it', () => {
    expect(taken('TOEFL iBT', 45, '')?.kind).toBe('confirm')
    expect(taken('IELTS', null, '2026-01-21')?.kind).toBe('confirm')
  })

  it('checks the validity period', () => {
    expect(taken('IELTS', 6, '2024-09-30')?.kind).toBe('fail')
    expect(taken('IELTS', 6, '2024-10-01')).toBeNull()
    expect(taken('IELTS', 6, '2026-08-01')?.kind).toBe('fail')
  })

  it('one passing test is enough', () => {
    const scores = [{ test: 'TOEFL iBT', score: 10, date: '2025-01-01' }, { test: 'IELTS', score: 4, date: '2025-01-01' }]
    expect(checkEnglish(toefl, scores)).toBeNull()
  })

  it('no minimum still needs a score sheet, not required needs nothing', () => {
    const noMin: English = { any_of: [{ test: 'IELTS', min: null, submission_required: true }] }
    expect(checkEnglish(noMin, [])?.kind).toBe('fail')
    expect(checkEnglish(noMin, [{ test: 'IELTS', score: null, date: '' }])).toBeNull()
    expect(checkEnglish({ not_required: true }, [])).toBeNull()
  })
})

describe('residence registration', () => {
  const p = program({ eligibility: fact({ japan_residence_registration: 'must_not_have', period: ['2026-04-01', '2026-12-17'] }) })
  it.each([['japan', 'ineligible'], ['abroad', 'eligible'], [null, 'confirm']] as const)('%s -> %s', (residence, status) => {
    expect(match(profile({ residence }), p).status).toBe(status)
  })
})

describe('clashes', () => {
  const university = {
    common: {
      combination_rules: fact({
        same_faculty_departments: false,
        routes: [{ programs: ['com-1', 'com-2'], allowed: false }, { programs: ['gj-1', 'gj-2'], allowed: true }],
      }),
    },
  } as unknown as University
  const unit = (slug: string, faculty: string, day?: string): Unit => ({
    university,
    program: program({}, {
      id: slug, slug, faculty,
      events: day ? [{ kind: 'exam', starts_at: day, ends_at: null } as Program['events'][number]] : [],
    }),
  })
  const kinds = (...us: Unit[]) => clashes(us).map((c) => c.kind)

  it('finds exams on the same day', () => {
    expect(kinds(unit('law', '法学部', '2026-12-05T13:30+09:00'), unit('pol', '政経', '2026-12-05'))).toEqual(['same_day'])
    expect(kinds(unit('law', '法学部', '2026-12-05'), unit('gj-1', '国日', '2026-12-19'))).toEqual([])
  })

  it('follows the rules for applying to several programs', () => {
    expect(kinds(unit('com-1', '商学部', '2026-11-28'), unit('com-2', '商学部'))).toEqual(['combination'])
    expect(kinds(unit('gj-1', '国日', '2026-12-19'), unit('gj-2', '国日'))).toEqual([])
  })

  it('reports departments of one faculty once, not also as a same-day clash', () => {
    expect(kinds(unit('a1', '農学部', '2026-11-28'), unit('a2', '農学部', '2026-11-28'))).toEqual(['combination'])
  })
})
