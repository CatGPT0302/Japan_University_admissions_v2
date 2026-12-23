import '@fontsource/instrument-sans/latin-500.css'
import '@fontsource/instrument-sans/latin-600.css'
import { lazy, StrictMode, Suspense, useEffect, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { Compare } from './Compare'
import { Detail } from './Detail'
import { Home } from './Home'
import { Schedule } from './Schedule'
import { EMPTY_PROFILE, usePublished, useRoute, useStored } from './store'
import './styles.css'
import type { Profile, Unit } from './types'

const Desk = lazy(() => import('./desk/Desk')) // reviewers only: students never download it

let listScroll = 0 // where the student was in the list before opening a program
const TABS = [['', '学部'], ['schedule', '日程'], ['compare', '比较']]

function App() {
  const { data, failed } = usePublished()
  const route = useRoute()
  const [saved, setProfile] = useStored<Profile>('admissions.profile', EMPTY_PROFILE)
  const profile = { ...EMPTY_PROFILE, ...saved } // a profile saved by an older version lacks the newer fields
  const [picked, setPicked] = useStored<string[]>('admissions.picked', [])
  useEffect(() => {
    // The braces matter: scrollTo returns a promise in recent browsers, and React would call it as a cleanup.
    scrollTo({ top: route ? 0 : listScroll, behavior: 'instant' }) // smooth scrolling is for jumps inside a page
    if (route) return
    const remember = () => { listScroll = scrollY }
    addEventListener('scroll', remember, { passive: true })
    return () => removeEventListener('scroll', remember)
  }, [route, !data])

  if (failed) return <main className="page"><h1>数据没有加载出来</h1><p>检查网络后刷新页面。</p></main>
  if (!data) return <main className="page" aria-busy="true"><p>正在加载…</p></main>

  const units: Unit[] = data.universities.flatMap((university) => university.programs.map((program) => ({ program, university })))
  const chosen = units.filter((u) => picked.includes(u.program.id))
  const togglePick = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])
  const detail = route.startsWith('p/') && units.find((u) => u.program.id === route.slice(2))

  let page
  if (!units.length) page = <div className="page"><h1>还没有可以显示的学校</h1><p>数据正在人工核对，核对完一个学部就会出现在这里。</p></div>
  else if (detail) {
    page = <Detail unit={detail} units={units} profile={profile} trustDrafts={data.preview}
      picked={picked.includes(detail.program.id)} togglePick={() => togglePick(detail.program.id)} />
  } else if (route === 'schedule') page = <Schedule units={chosen} profile={profile} />
  else if (route === 'compare') page = <Compare units={chosen} all={units} />
  else page = <Home {...{ units, profile, setProfile, picked, togglePick }} trustDrafts={data.preview} />

  const tab = route === 'schedule' || route === 'compare' ? route : ''
  return (
    <>
      {data.preview && <p className="preview">预览：内容由 AI 整理，还没有人工核对，不能用来报考</p>}
      <header className="site">
        <a href="#/" className="brand">出愿手帐</a>
        <nav className="tabs glass" aria-label="主要" style={{ '--i': TABS.findIndex(([to]) => to === tab) } as CSSProperties}>
          {TABS.map(([to, label]) => (
            <a key={to} href={`#/${to}`} aria-current={tab === to ? 'page' : undefined}>
              {label}{to === 'schedule' && chosen.length > 0 && <span className="count">{chosen.length}</span>}
            </a>
          ))}
        </nav>
      </header>
      <main>{page}</main>
      <footer>
        <p>「能报」只表示按这里的数据，你的条件满足要求，不保证资格。出愿前请以募集要项原文为准。</p>
        {data.preview && <a href="#/desk">审核台（试用）</a>}
        {data.universities.map((u) => (
          <a key={u.id + u.year} href={u.document.url} target="_blank" rel="noreferrer">{u.name} {u.year} 年度募集要项（PDF）</a>
        ))}
      </footer>
    </>
  )
}

function Root() {
  const route = useRoute()
  if (!/^desk(\/|$)/.test(route)) return <App />
  return <Suspense fallback={<main className="page" aria-busy="true"><p>正在加载…</p></main>}><Desk route={route.slice(5)} /></Suspense>
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
