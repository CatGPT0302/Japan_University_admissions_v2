import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Profile, Published } from './types'

export const EMPTY_PROFILE: Profile = {
  residence: null, ejuSession: null, ejuLanguage: 'ja', subjects: {}, writing: null, mathCourse: null, jlptN1: null, english: [],
}

/** Kept in this browser only. Storage can be blocked, so every access may fail. */
export function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key)
      return saved ? JSON.parse(saved) : initial
    } catch {
      return initial
    }
  })
  const save = (v: T) => {
    setValue(v)
    try {
      localStorage.setItem(key, JSON.stringify(v))
    } catch {
      /* still works for this visit */
    }
  }
  return [value, save]
}

const subscribe = (cb: () => void) => {
  addEventListener('hashchange', cb)
  return () => removeEventListener('hashchange', cb)
}
export const useRoute = () => useSyncExternalStore(subscribe, () => location.hash.replace(/^#\/?/, ''))

async function fetchData(file: string): Promise<Published> {
  const res = await fetch(file)
  if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error(`${file}: ${res.status}`)
  return res.json()
}

export function usePublished(): { data?: Published; failed?: boolean } {
  const [state, setState] = useState<{ data?: Published; failed?: boolean }>({})
  useEffect(() => {
    // A production build never looks for preview.json.
    const wantsPreview = import.meta.env.DEV || import.meta.env.MODE === 'preview'
    const load = wantsPreview
      ? fetchData('./preview.json').catch(() => fetchData('./published.json'))
      : fetchData('./published.json')
    load.then((data) => setState({ data })).catch(() => setState({ failed: true }))
  }, [])
  return state
}
