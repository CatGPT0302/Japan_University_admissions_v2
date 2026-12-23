export type Status = 'draft' | 'confirmed' | 'edited' | 'needs_inquiry' | 'missing'
export type Subject = 'japanese' | 'general' | 'math' | 'physics' | 'chemistry' | 'biology'
export type MailRule = 'hikkyaku' | 'keshiin' | 'not_allowed' | 'unknown'

export interface Fact<T> {
  value: T
  page: number | null
  quote: string | null
  status: Status
}

export interface SubjectReq {
  subject: Subject
  course?: (1 | 2)[]
  min?: number | null
  excludes_writing?: boolean
}

export interface Eju {
  sessions: string[]
  language?: ('ja' | 'en')[] | null
  required: SubjectReq[]
  choose?: { n: number; from: SubjectReq[] }[]
  /** Complete any one of these sets, on top of `required`. */
  one_of?: SubjectReq[][]
  /** Minimum for the sum of `required` and the best `choose` subject. */
  combined_min?: { min: number; includes_writing: boolean } | null
  /** JLPT accepted in place of EJU. */
  or_jlpt?: { level: 'N1' | 'N2'; passed: boolean; taken_from?: string | null } | null
}

export interface EnglishOption {
  test: string
  min: number | null
  taken_on_or_before?: string
  taken_on_or_after?: string
  submission_required?: boolean
  /** Something else that has to be handed in with this test. */
  also?: string | null
}

export interface English {
  not_required?: boolean
  any_of?: EnglishOption[]
  valid_from?: string | null
  valid_to?: string | null
}

export interface Residence {
  japan_residence_registration: 'must_not_have' | 'must_have'
  period?: [string, string] | null
}

export interface TuitionTier {
  departments?: string[]
  entrance_fee: number
  at_enrollment: number
  autumn: number
  first_year_total: number
}

export interface ProgramFacts {
  eju: Fact<Eju>
  english: Fact<English>
  screening_method: Fact<{ stage1: string; stage2: string[] }>
  capacity: Fact<{ total: number | null; approximate?: boolean; shared_with?: string[]; by_department?: Record<string, number> }>
  fee: Fact<{ amount_jpy: number; handling_fee_jpy?: number | null; stage2_amount_jpy?: number | null }>
  tuition: Fact<{ tiers: TuitionTier[]; reference_year?: number | null } | null>
  study_campus: Fact<string | null>
  prefecture: Fact<string | null>
  eligibility?: Fact<Residence>
}

export interface Conflict {
  page: number
  quote: string
  explain: string
}

export interface AdmissionEvent {
  kind: string
  starts_at: string | null
  ends_at: string | null
  all_day: boolean
  venue: string | null
  submission_rules: { mail_from_japan?: MailRule; mail_from_abroad?: MailRule } | null
  exception_note: string | null
  conflict: Conflict | null
  page: number
  quote: string
  status: Status
}

export interface Program {
  id: string
  slug: string
  faculty: string
  departments: string[]
  route: string
  term: string | null
  facts: Partial<ProgramFacts>
  events: AdmissionEvent[]
}

export interface CommonFacts {
  eligibility?: Fact<{ items: string[] }>
  required_documents?: Fact<{ items: { name: string; only_if?: 'english' | 'in_japan' }[] }>
  combination_rules?: Fact<{
    same_faculty_departments: boolean
    other_faculties?: boolean
    routes?: { programs: string[]; allowed: boolean }[]
  }>
  eju_submission?: Fact<{ sessions_submittable: number }>
  english_submission?: Fact<Record<string, string | boolean>>
  payment?: Fact<{ days_after_application: number }>
}

export interface University {
  id: string
  name: string
  year: number
  document: { url: string; page_count: number; fetched_at: string }
  common: CommonFacts
  programs: Program[]
}

export interface Published {
  preview: boolean
  generated_at: string
  universities: University[]
}

/** A program together with the university it belongs to. */
export interface Unit {
  program: Program
  university: University
}

export interface EnglishScore {
  test: string
  score: number | null
  date: string
}

export interface Profile {
  residence: 'japan' | 'abroad' | null
  ejuSession: string | null
  ejuLanguage: 'ja' | 'en'
  /** Present = taken. The number is the score when the student entered one. */
  subjects: Partial<Record<Subject, number | null>>
  /** EJU Japanese writing, out of 50. It is not part of `subjects.japanese`. */
  writing: number | null
  mathCourse: 1 | 2 | null
  jlptN1: 'passed' | 'taken' | null
  english: EnglishScore[]
}
