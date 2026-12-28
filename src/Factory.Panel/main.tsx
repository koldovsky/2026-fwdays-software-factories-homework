import { createRoot } from "react-dom/client"
import { useEffect, useRef, useState } from "react"
import { Activity, CheckCircle2, Circle, CircleHelp, CircleSlash, FolderGit2, Inbox, ListTodo,
  Plus, Search, GitMerge, GitBranch, CodeXml, ShieldCheck, Wrench, ChevronRight, FileText } from "lucide-react"
import { agentName, providersOf, date, levels, Project, stages, Summary, useRead, words } from "./api"
import { ProvidersForm, ProjectForm, QuotaForm, TaskForm } from "./forms"
import { onGitHub, Publication, PublicationCard } from "./publications"
import { Workspace } from "./workspace"
import "./style.css"

const stageList = Object.entries(stages)
const kindIcon = { Setup: Wrench, Code: CodeXml, Holdout: ShieldCheck, Specification: FileText, TaskList: ListTodo,
  CreateTasks: ListTodo, FinalCheck: CheckCircle2 }
function status(task: Summary) {
  if (task.state === "WaitingForReset") return "Waiting for reset"
  if (task.state === "Cancelled") return "Cancelled"
  if (task.state === "WaitingForHuman") return "Needs you"
  if (task.stage === "Done") return "Done"
  return task.admitted ? "Running" : "Queued"
}
const statusIcons = { "Waiting for reset": Circle, Cancelled: CircleSlash, "Needs you": CircleHelp, Done: CheckCircle2, Running: Activity, Queued: Circle }

// Only question IDs cross this boundary. A desktop alert never exposes a request or a private check.
function Decisions({ ids, open }: { ids: string[], open: () => void }) {
  const available = "Notification" in window
  const [alerts, setAlerts] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const previous = useRef(new Set<string>())
  const count = ids.length
  useEffect(() => {
    document.title = (count ? "(" + count + ") " : "") + "Factory Control Room"
    if (alerts && ids.some(id => !previous.current.has(id))) {
      try {
        const alert = new Notification("Factory Control Room", {
          tag: "factory-decisions", body: count === 1 ? "One decision needs you." : count + " decisions need you."
        })
        alert.onclick = () => { window.focus(); open(); alert.close() }
      } catch { setBlocked(true); setAlerts(false) }
    }
    previous.current = new Set(ids)
  }, [ids, alerts])
  async function toggle() {
    if (alerts) { setAlerts(false); return }
    try {
      const allowed = await Notification.requestPermission() === "granted"
      setAlerts(allowed); setBlocked(!allowed)
    } catch { setBlocked(true) }
  }
  return <div className="actions">
    <span role="status">{!!count && <button className="waiting" onClick={open}>
      <Inbox/>Needs you · {count}</button>}</span>
    {available && <button aria-pressed={alerts} onClick={toggle} title="While this tab is open">
      {alerts ? "Mute alerts" : "Enable alerts"}</button>}
    {blocked && <small>Desktop alerts unavailable</small>}
  </div>
}

function Room() {
  const [page, setPage] = useState("Tasks")
  const [form, setForm] = useState("")
  const [quota, setQuota] = useState<Project>()
  const [editing, setEditing] = useState<Project>()
  const [project, setProject] = useState("")
  const [selected, setSelected] = useState("")
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState("")
  const [refresh, setRefresh] = useState(0)
  const projects = useRead<Project[]>("/projects", 10000, refresh)
  const tasks = useRead<Summary[]>("/tasks", 3000, refresh)
  const publications = useRead<Publication[]>("/publications", 3000, refresh)
  const list = projects.data ?? []
  const all = tasks.data ?? []
  const offline = tasks.error || projects.error
  const ready = !!projects.data && !!tasks.data
  const scoped = all.filter(t => !project || t.projectId === project)
  const filtered = scoped.filter(t => (!filter || (filter === "Needs you" || filter === "Cancelled"
    ? status(t) === filter : t.stage === filter && t.state !== "Cancelled")) &&
    (t.title + " " + t.kind + " " + t.taskId).toLowerCase().includes(search.trim().toLowerCase())).reverse()
  const current = filtered.find(t => t.taskId === selected) ?? filtered.find(t => status(t) === "Needs you") ?? filtered[0]
  const byId = (id: string) => list.find(p => p.projectId === id)
  function showTasks(id = "", task = "") {
    setProject(id); setPage("Tasks"); setFilter(""); setSearch(""); setSelected(task)
    setForm(""); setRefresh(v => v + 1)
  }
  const waiting = scoped.filter(t => status(t) === "Needs you").length
  const publicationOf = (id: string) => publications.data?.find(p => p.projectId === id)
  const asking = (publications.data ?? []).filter(p => p.question && (!project || p.projectId === project))
  const decisions = [...all.map(t => t.questionId), ...(publications.data ?? []).map(p => p.question?.questionId)]
    .filter((id): id is string => !!id)
  const updated = () => setRefresh(v => v + 1)
  return <>
    <header><div className="bar">
      <strong className="brand"><svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
        <path fill="currentColor" d="M2 5h28l-5 6H2zm0 9h20l-5 6H2zm0 9h12l-5 6H2z"/></svg>Factory <span>Control Room</span></strong>
      <nav>{["Tasks","Projects"].map(name => <button key={name} aria-pressed={page === name}
        onClick={() => setPage(name)}>{name === "Tasks" ? <ListTodo/> : <FolderGit2/>}{name}</button>)}</nav>
      <small role="status" className={offline ? "offline" : ""}><i/>{offline ? "Reconnecting" : ready ? "Connected" : "Connecting"}</small>
    </div></header>
    <main>
      {offline && <div role="alert">{offline} Retrying automatically.</div>}
      <div className="heading">
        <h1>{page}</h1>
        {page === "Tasks" && !!list.length && <select aria-label="Filter by project" value={project}
          onChange={e => showTasks(e.target.value)}>
          <option value="">All projects</option>
          {list.map(p => <option key={p.projectId} value={p.projectId}>{p.name}</option>)}
        </select>}
        <div className="actions">
          <Decisions ids={decisions} open={() => { showTasks(); setFilter("Needs you") }}/>
          <button className={page === "Projects" || !list.length ? "primary" : ""} disabled={!ready}
            onClick={() => setForm("project")}><FolderGit2/>Add project</button>
          {page === "Tasks" && !!list.length &&
            <button className="primary" onClick={() => setForm("task")}><Plus/>New task</button>}
        </div>
      </div>
      {!ready ? <div className="empty">Loading projects and tasks…</div> :
        !list.length && (!all.length || page === "Projects") ? <section className="empty">
          <FolderGit2/><h2>Connect your first project</h2>
          <p>Add a Git repository and choose the agent that will work on it.</p>
          <button className="primary" onClick={() => setForm("project")}><Plus/>Add project</button>
        </section> : page === "Projects" ? <section>
          {list.map(p => <article className="project" key={p.projectId}>
            <div className="row"><FolderGit2/><h2>{p.name}</h2>
              <button onClick={() => showTasks(p.projectId)}>View tasks <ChevronRight/></button></div>
            <p><GitBranch/> {p.source.base} · {p.source.repository}</p>
            {p.source.brief && <details><summary>Project brief · {p.source.brief.stack}</summary>
              <p>{p.source.brief.description}</p><p>{p.source.brief.statementOfWork}</p></details>}
            <p>{agentName(p.agent.name)} {!p.agent.models && p.agent.model} · {p.billing} · {p.attemptLimit} attempts · {p.agent.timeLimitMinutes} min per run</p>
            <p>AI providers · {providersOf(p.agent).map(agentName).join(", ")}
              {p.agent.developmentModel && " · Default development model " + p.agent.developmentModel}</p>
            {p.agent.models && <p>{levels.map(level => level + " → " + p.agent.models![level].model +
              " (" + p.agent.models![level].effort + ")").join(" · ")}</p>}
            <div className="actions"><button onClick={() => setEditing(p)}>Providers and models</button>
              {p.billing === "Subscription" && <button onClick={() => setQuota(p)}>Subscription settings</button>}
            </div>
            <p>{p.agent.review ? "Review by " + agentName(p.agent.review.agent) : "AI review off"}</p>
            {(onGitHub(p) || publicationOf(p.projectId)) && <PublicationCard project={onGitHub(p) ? p : undefined}
              awaitingPlan={!!p.source.brief && !all.some(t => t.projectId === p.projectId &&
                t.kind === "FinalCheck" && t.stage === "Done" && t.state === "Active")}
              publication={publicationOf(p.projectId)} update={updated}/>}
            {p.source.setup && <code>Setup · {p.source.setup}</code>}
            {p.source.checks.map((command,i) => <code key={i}>{command}</code>)}
            {!p.source.checks.length && <p>{p.source.brief ? "The first planned task will propose setup and checks." :
              "Run a setup task before requesting code."}</p>}
          </article>)}
        </section> : <>
          {asking.map(p => <PublicationCard key={p.publicationId} publication={p}
            name={byId(p.projectId)?.name ?? "Archived project"} update={updated}/>)}
          <div className="stages" aria-label="Filter by stage">
            {[["", "All tasks"], ...stageList, ["Cancelled","Cancelled"]].map(([key,label]) => {
              const count = scoped.filter(t => !key || (t.state === "Cancelled" ? key === "Cancelled" : key === t.stage)).length
              return <button key={key} aria-pressed={filter === key} onClick={() => setFilter(filter === key ? "" : key)}>
                <span>{label}</span><b>{count}</b>
              </button>
            })}
          </div>
          <section className="board">
            <aside>
              <div className="search"><Search/><input placeholder="Find a task" aria-label="Find a task"
                type="search" value={search} onChange={e => setSearch(e.target.value)}/></div>
              <button className="priority" aria-pressed={filter === "Needs you"}
                onClick={() => setFilter(filter === "Needs you" ? "" : "Needs you")}><Inbox/>Needs you <b>{waiting}</b></button>
              <div className="queue">{filtered.map(t => {
                const Icon = kindIcon[t.kind], State = statusIcons[status(t)]
                return <button key={t.taskId} aria-pressed={t.taskId === current?.taskId} onClick={() => setSelected(t.taskId)}>
                  <small><Icon/>{words(t.kind)} · {byId(t.projectId)?.name ?? "Archived project"}</small>
                  <strong>{t.title || "Set up project commands"}</strong>
                  <small className={t.state === "Cancelled" ? "cancelled" : t.state === "WaitingForHuman" ? "waiting" : t.stage}>
                    <State/>{status(t) === "Running" ? stages[t.stage] : status(t)}<time>{date(t.createdAt)}</time>
                  </small>
                </button>
              })}</div>
            </aside>
            {current ? <Workspace key={current.taskId} id={current.taskId} project={byId(current.projectId)}
              refresh={refresh} update={() => setRefresh(v => v + 1)}/> :
              <div className="empty"><GitMerge/><h2>{scoped.length ? "No matching tasks" : "No tasks yet"}</h2>
                {scoped.length ? <button onClick={() => showTasks(project)}>Clear filters</button> :
                  <p>{byId(project)?.source.brief ? "Use New task to start the specification." :
                    "Use New task to start a request or draft project checks."}</p>}</div>}
          </section>
        </>}
    </main>
    {quota && <QuotaForm project={quota} close={() => setQuota(undefined)} saved={() => { setQuota(undefined); updated() }}/>}
    {editing && <ProvidersForm project={editing} close={() => setEditing(undefined)}
      saved={() => { setEditing(undefined); setRefresh(v => v + 1) }}/>}
    {form === "project" && <ProjectForm close={() => setForm("")} saved={id => showTasks(id)}/>}
    {form === "task" && <TaskForm close={() => setForm("")} list={list} tasks={all} initial={project}
      saved={showTasks}/>}
  </>
}
createRoot(document.getElementById("root")!).render(<Room/>)
