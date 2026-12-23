import type { Status } from '../types'

export interface CellData {
  key: string
  name: string
  is_event: boolean
  /** Empty: applies to the whole university. */
  scope: string[]
  value: unknown
  page: number | null
  quote: string | null
  status: Status
  note: string | null
}

export interface Doc {
  id: string
  name: string
  year: number
  url: string
  sha256: string
  page_count: number
  pages_ready?: boolean
  programs: Record<string, { faculty: string; departments: string[]; route: string }>
  cells: CellData[]
}

export interface Job {
  id: number
  kind: 'pages' | 'extract'
  status: 'queued' | 'running' | 'needs_fix' | 'done' | 'failed'
  title: string
  message: string
  problems: string[] | null
  updated_at: string
}

export interface Overview {
  documents: Doc[]
  jobs: Job[]
  model: string | null
  published: { at: string | null; programs: number } | null
}

export interface Decision {
  status: 'confirmed' | 'edited' | 'needs_inquiry' | 'undo'
  value?: unknown
  note?: string
  page?: number | null
  quote?: string | null
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export interface Api {
  trial: boolean
  overview(): Promise<Overview>
  decide(doc: Doc, cell: CellData, d: Decision): Promise<CellData>
  importDecisions(decisions: unknown[]): Promise<Record<string, number>>
}

export async function call<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init
  const res = await fetch(`./api${path}`, json === undefined ? rest : {
    ...rest, method: rest.method ?? 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json),
  }).catch(() => { throw new ApiError(0, '连不上服务器，检查网络后再试') })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, typeof body?.detail === 'string' ? body.detail : `服务器返回 ${res.status}`)
  return body as T
}

const server: Api = {
  trial: false,
  overview: () => call('/desk'),
  decide: (doc, cell, d) => call('/desk/decide', { json: { document: doc.id, key: cell.key, ...d } }),
  importDecisions: (decisions) => call('/desk/import', { json: { decisions } }),
}

/* The preview has no server. Decisions stay in this browser until they are exported. */
type Saved = Record<string, Decision>
const TRIAL = 'desk.decisions'
let memory: Saved | null = null
const saved = (): Saved => {
  if (memory) return memory
  try {
    memory = JSON.parse(localStorage.getItem(TRIAL) ?? '{}')
  } catch {
    memory = {}
  }
  return memory!
}
const keep = (s: Saved) => {
  memory = s
  try {
    localStorage.setItem(TRIAL, JSON.stringify(s))
  } catch {
    /* kept in memory for this visit */
  }
}
const apply = (c: CellData, d?: Decision): CellData => d && d.status !== 'undo' ? {
  ...c, status: d.status, note: d.note ?? c.note,
  ...(d.status === 'edited' && { value: d.value, page: d.page ?? c.page, quote: d.quote ?? c.quote }),
} : c

let original: Doc[] | null = null
const trial: Api = {
  trial: true,
  async overview() {
    original ??= await fetch('./review.json').then((r) => r.json()) as Doc[]
    const s = saved()
    return {
      documents: original.map((d) => ({ ...d, cells: d.cells.map((c) => apply(c, s[c.key])) })),
      jobs: [], model: null, published: null,
    }
  },
  async decide(doc, cell, d) {
    if (d.status === 'needs_inquiry' && !d.note?.trim()) throw new ApiError(422, '写一下要问什么')
    const s = { ...saved() }
    if (d.status === 'undo') delete s[cell.key]
    else s[cell.key] = d
    keep(s)
    const before = original!.find((x) => x.id === doc.id)!.cells.find((c) => c.key === cell.key)!
    return apply(before, s[cell.key])
  },
  async importDecisions(list) {
    const s = { ...saved() }
    let applied = 0
    for (const { key, ...d } of list as ({ key: string } & Decision)[]) if (!s[key]) { s[key] = d; applied++ }
    keep(s)
    return { applied }
  },
}
export const exportTrial = () => JSON.stringify({
  exported_at: new Date().toISOString(), decisions: Object.entries(saved()).map(([key, d]) => ({ key, ...d })),
})

export const api: Api = import.meta.env.MODE === 'preview' ? trial : server
