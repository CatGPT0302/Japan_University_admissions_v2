import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, call, exportTrial, type CellData, type Doc, type Job, type Overview } from './api'
import './desk.css'
import { DONE, Review } from './Review'

export default function Desk({ route }: { route: string }) {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const load = useCallback(() => api.overview().then((d) => { setData(d); setError(null) }, (e) => setError(e as ApiError)), [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { scrollTo(0, 0) }, [route])

  const working = data?.jobs.some((j) => j.status === 'queued' || j.status === 'running')
  useEffect(() => {
    if (!working) return
    const t = setInterval(() => void load(), 2000)
    return () => clearInterval(t)
  }, [working, load])

  const onCell = useCallback((before: CellData, after: CellData) => setData((old) => old && {
    ...old, documents: old.documents.map((d) => ({ ...d, cells: d.cells.map((c) => (c === before ? after : c)) })),
  }), [])

  const doc = data?.documents.find((d) => d.id === route)
  let page
  if (error?.status === 401) page = <Login onDone={load} />
  else if (error && !data) page = <div className="page"><h1>审核台打不开</h1><p>{error.message}</p><button className="button" type="button" onClick={() => void load()}>再试一次</button></div>
  else if (!data) page = <div className="page" aria-busy="true"><p>正在加载…</p></div>
  else if (doc) page = <Review key={doc.id} doc={doc} onCell={onCell} />
  else if (route.startsWith('job/')) page = <Fix id={route.slice(4)} onDone={() => { location.hash = '#/desk'; void load() }} />
  else page = <Home data={data} reload={load} />

  return (
    <>
      <header className="site desk-site">
        <a href={doc || route ? '#/desk' : '#/'} className="brand">{doc ? `‹ ${doc.name}` : route ? '‹ 审核台' : '审核台'}</a>
        {!doc && <a href="#/">看学生端</a>}
      </header>
      {api.trial && !doc && <p className="trial">试用版：结果只存在这台设备的浏览器里。审完记得导出。</p>}
      <main>{page}</main>
    </>
  )
}

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    call('/login', { json: { password } }).then(onDone, (x) => setError((x as Error).message))
  }
  return (
    <form className="page login" onSubmit={submit}>
      <h1>登录审核台</h1>
      <label>密码<input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {error && <p className="field-error" role="alert">{error}</p>}
      <button className="primary">登录</button>
    </form>
  )
}

function Home({ data, reload }: { data: Overview; reload: () => void }) {
  const [message, setMessage] = useState('')
  const run = (work: Promise<string>) => work.then((m) => { setMessage(m); reload() }, (e) => setMessage((e as Error).message))
  const all = data.documents.flatMap((d) => d.cells)
  const left = all.filter((c) => c.status === 'draft').length
  return (
    <div className="page desk-home">
      <h1>{left ? `还有 ${left} 格要对原文` : '全部审完了'}</h1>
      <p className="hint">一格就是原文里的一个格子或一句话。只有审过的内容才会给学生看。</p>
      {message && <p className="notice" role="status">{message}</p>}

      <div className="docs">
        {data.documents.map((d) => <DocCard key={d.id} doc={d} onPages={(pdf) => {
          const f = new FormData()
          f.set('kind', 'pages')
          f.set('document', d.id)
          if (pdf) f.set('pdf', pdf)
          run(call('/desk/jobs', { method: 'POST', body: f }).then(() => `正在准备 ${d.name} 的原文图像，进度在下面`))
        }} />)}
      </div>

      {api.trial ? <Carry run={run} count={all.filter((c) => DONE.has(c.status)).length} /> : (
        <>
          <section className="card pad">
            <h2>给学生看</h2>
            <p>{data.published?.at ? `学生端现在有 ${data.published.programs} 个报考单位。` : '还没有发布过，学生端是空的。'}审完一所大学的全部内容后再发布，没审完的会自动留下。</p>
            <button type="button" className="primary" onClick={() => run(call<{ programs: number; held_back: number }>('/desk/publish', { method: 'POST' })
              .then((r) => `发布了 ${r.programs} 个报考单位${r.held_back ? `，${r.held_back} 个还有没审的内容，没有放出去` : ''}`))}>发布已审完的</button>
          </section>
          <Add model={data.model} run={run} />
          {data.jobs.length > 0 && (
            <section className="card pad">
              <h2>最近的任务</h2>
              <ul className="jobs">{data.jobs.map((j) => <JobRow key={j.id} job={j} />)}</ul>
            </section>
          )}
          <Import run={run} />
        </>
      )}
    </div>
  )
}

function DocCard({ doc, onPages }: { doc: Doc; onPages: (pdf?: File) => void }) {
  const n = (s: string[]) => doc.cells.filter((c) => s.includes(c.status)).length
  const left = n(['draft'])
  const ask = n(['needs_inquiry'])
  return (
    <article className="card doc">
      <a href={`#/desk/${doc.id}`}>
        <h2><span lang="ja">{doc.name}</span> <span className="route">{doc.year}</span></h2>
        <div className="progress"><i style={{ width: `${100 * (1 - left / doc.cells.length)}%` }} /></div>
        <p>{left ? `还剩 ${left} 格，共 ${doc.cells.length} 格` : `${doc.cells.length} 格全部审完`}{ask > 0 && `，${ask} 格要问大学`}</p>
      </a>
      {doc.pages_ready === false && (
        <div className="fetch">
          <button type="button" className="plain" onClick={() => onPages()}>下载原文图像</button>
          {/* Some universities refuse downloads from a server. */}
          <label className="plain">或上传 PDF<input type="file" className="visually-hidden" accept="application/pdf"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onPages(f); e.target.value = '' }} /></label>
        </div>
      )}
    </article>
  )
}

const JOB: Record<Job['status'], string> = { queued: '排队中', running: '进行中', needs_fix: '要人来改', done: '完成', failed: '没成功' }
const JobRow = ({ job: j }: { job: Job }) => (
  <li>
    <span><b lang="ja">{j.title}</b><small>{j.message}</small></span>
    {j.status === 'needs_fix' ? <a href={`#/desk/job/${j.id}`}>去修改</a> : <span className={`status ${j.status}`}>{JOB[j.status]}</span>}
  </li>
)

type Run = (work: Promise<string>) => void

function Add({ model, run }: { model: string | null; run: Run }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    f.set('kind', 'extract')
    if (!(f.get('pdf') as File).size) f.delete('pdf')
    run(call('/desk/jobs', { method: 'POST', body: f }).then(() => { form.reset(); return '开始读了。可以先去审别的，进度在下面' }))
  }
  return (
    <section className="card pad">
      <h2>加一所大学</h2>
      {model ? (
        <form className="edit" onSubmit={submit}>
          <p>{model} 会逐页读图，整理成草稿。读完还是要你来审。</p>
          <label>募集要项的网址<input name="url" type="url" required placeholder="https://" /></label>
          <label>PDF 文件（大学挡住服务器下载时用）<input name="pdf" type="file" accept="application/pdf" /></label>
          <button className="primary">开始读</button>
        </form>
      ) : <p>还没有接模型。在服务器上设置 LLM_BASE_URL、LLM_API_KEY、LLM_MODEL 后重启，就能上传 PDF 自动整理。</p>}
    </section>
  )
}

function Import({ run }: { run: Run }) {
  return (
    <section className="card pad">
      <h2>导入在手机上审的结果</h2>
      <label className="file">选导出的文件<input type="file" accept=".json,application/json" onChange={(e) => {
        const file = e.target.files?.[0]
        if (file) run(file.text().then((t) => take(t)))
        e.target.value = ''
      }} /></label>
    </section>
  )
}

async function take(text: string): Promise<string> {
  let decisions
  try {
    decisions = JSON.parse(text).decisions
  } catch { /* reported below */ }
  if (!Array.isArray(decisions)) throw new Error('这不是审核台导出的内容')
  const r = await api.importDecisions(decisions)
  return [`导入了 ${r.applied ?? 0} 格`, r.already_decided && `${r.already_decided} 格已经审过，没有动`, r.unknown && `${r.unknown} 格对不上，可能数据更新过`].filter(Boolean).join('，')
}

/** Trial only: get the decisions out of this browser. */
function Carry({ run, count }: { run: Run; count: number }) {
  const [text, setText] = useState('')
  return (
    <section className="card pad">
      <h2>带走审好的 {count} 格</h2>
      <p>复制下面的内容，存成一个 .json 文件，再到自己电脑的审核台里导入。</p>
      <div className="row-actions">
        <button type="button" className="primary" disabled={!count} onClick={() => {
          const out = exportTrial()
          setText(out)
          run(navigator.clipboard.writeText(out).then(() => `复制了 ${count} 格的结果`, () => '没法自动复制，请长按下面的内容全选复制'))
        }}>复制结果</button>
      </div>
      {text && <textarea readOnly rows={5} value={text} onFocus={(e) => e.target.select()} aria-label="导出的结果" />}
    </section>
  )
}

/** What the model could not get right by itself. */
function Fix({ id, onDone }: { id: string; onDone: () => void }) {
  const [job, setJob] = useState<(Job & { payload: unknown }) | null>(null)
  const [text, setText] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    call<Job & { payload: unknown }>(`/desk/jobs/${id}`).then((j) => { setJob(j); setText(JSON.stringify(j.payload, null, 2)) }, (e) => setMessage((e as Error).message))
  }, [id])
  const save = () => {
    let payload
    try {
      payload = JSON.parse(text)
    } catch (e) {
      return setMessage(`JSON 格式不对：${(e as Error).message}`)
    }
    call<Job>(`/desk/jobs/${id}`, { method: 'PUT', json: payload }).then((j) => {
      if (j.status === 'done') onDone()
      else { setJob({ ...j, payload }); setMessage(j.message) }
    }, (e) => setMessage((e as Error).message))
  }
  return (
    <div className="page wide">
      <h1>{job?.title || '修改抽取结果'}</h1>
      {message && <p className="notice" role="status">{message}</p>}
      {job && (
        <>
          <p>下面这些问题模型自己改不好。对照原文改完再保存，没有问题了才会入库。</p>
          <ul className="problems-list card pad">{job.problems?.map((p) => <li key={p}>{p}</li>)}</ul>
          <textarea className="payload" rows={24} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} aria-label="抽取结果（JSON）" />
          <button type="button" className="primary" onClick={save}>检查并入库</button>
        </>
      )}
    </div>
  )
}
