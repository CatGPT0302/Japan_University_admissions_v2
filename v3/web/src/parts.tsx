import type { ReactNode } from 'react'
import { day } from './format'
import type { Fact, MailRule, University } from './types'

export const Ja = ({ children }: { children: ReactNode }) => <span lang="ja">{children}</span>

/** Postal rules drawn the way they reach an envelope: a red "must arrive" stamp or a round postmark. */
export function Stamp({ rule, date }: { rule: MailRule; date: string }) {
  if (rule !== 'hikkyaku' && rule !== 'keshiin') return null
  const { md } = day(date)
  if (rule === 'hikkyaku') {
    return (
      <svg className="stamp stamp-red" viewBox="0 0 60 60" role="img" aria-label={`必着：${md} 前必须寄到`}>
        <rect x="4" y="4" width="52" height="52" rx="3" />
        <rect x="8" y="8" width="44" height="44" rx="1" strokeWidth="1" />
        <text x="30" y="30" className="stamp-ja" fontSize="17">必着</text>
        <text x="30" y="47" className="stamp-num" fontSize="17">{md}</text>
      </svg>
    )
  }
  return (
    <svg className="stamp stamp-ink" viewBox="0 0 60 60" role="img" aria-label={`消印有效：${md} 的邮戳有效`}>
      <circle cx="30" cy="30" r="27" />
      <path d="M4.5 21.5h51M4.5 38.5h51" strokeWidth="1.2" />
      <text x="30" y="17" className="stamp-ja" fontSize="10.5">消印</text>
      <text x="30" y="36" className="stamp-num" fontSize="18">{md}</text>
      <text x="30" y="50" className="stamp-ja" fontSize="10.5">有効</text>
    </svg>
  )
}

export const RULE_TEXT: Record<MailRule, string> = {
  hikkyaku: '必着：截止日当天必须寄到', keshiin: '消印有効：截止日当天的邮戳有效',
  not_allowed: '不能邮寄', unknown: '原文没写邮寄规则',
}

type Sourced = Pick<Fact<unknown>, 'page' | 'quote' | 'status'>

export function Source({ of, university }: { of: Sourced | undefined; university: University }) {
  if (!of?.page) return null
  return (
    <details className="source">
      <summary>原文第 {of.page} 页</summary>
      <blockquote lang="ja">{of.quote}</blockquote>
      <a href={`${university.document.url}#page=${of.page}`} target="_blank" rel="noreferrer">
        打开募集要项 PDF
      </a>
      <span className="hint">手机上可能不会自动跳页，请翻到第 {of.page} 页</span>
    </details>
  )
}

export function Choice<T extends string | number | null>({ label, value, options, onChange }: {
  label: string
  value: T | undefined
  options: { value: T; label: ReactNode }[]
  onChange: (v: T) => void
}) {
  return (
    <fieldset className="field">
      <legend>{label}</legend>
      <div className="choices">
        {options.map((o) => (
          <button key={String(o.value)} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  )
}
