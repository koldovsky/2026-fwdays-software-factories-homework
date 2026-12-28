import { ReactNode, useEffect, useRef, useState } from "react"
import { X } from "lucide-react"
import { agentName, levels, message, Models, Project, request, Summary, useRead, Task } from "./api"

function Form({ title, action, close, save, children }: {
  title: string, action: string, close: () => void, save: (data: FormData) => Promise<void>, children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { ref.current!.showModal() }, [])
  return <dialog aria-label={title} ref={ref} onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <form onSubmit={async e => {
      e.preventDefault()
      if (busy) return
      setBusy(true); setError("")
      try { await save(new FormData(e.currentTarget)) }
      catch (err) { setError(message(err)); setBusy(false) }
    }}>
      <div className="row"><h2>{title}</h2><button type="button" disabled={busy} onClick={close} aria-label="Close"><X/></button></div>
      <fieldset disabled={busy}>{children}</fieldset>
      {error && <div role="alert">{error}</div>}
      <footer><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="primary" disabled={busy}>{busy ? "Submitting…" : action}</button></footer>
    </form>
  </dialog>
}

function modelTable(data: FormData) {
  if (!data.has("models")) return null
  const choice = (level: string) => ({ model: String(data.get(level)).trim(), effort: data.get(level + "Effort") })
  return { low: choice("low"), medium: choice("medium"), high: choice("high"), askModel: data.has("askModel") }
}

function ModelFields({ models }: { models?: Models }) {
  const [enabled, setEnabled] = useState(!!models)
  return <>
    <label className="tick"><input name="models" type="checkbox" checked={enabled}
      onChange={e => setEnabled(e.target.checked)}/>Select model and effort by task rating</label>
    {enabled && <>
      {levels.map(level => <div className="pair" key={level}>
        <label>{level[0].toUpperCase() + level.slice(1)} rating<input required name={level}
          defaultValue={models?.[level].model} placeholder="Model name"/></label>
        <label>Reasoning effort<select name={level + "Effort"} defaultValue={models?.[level].effort ?? level}>
          {levels.map(value => <option key={value}>{value}</option>)}
        </select></label>
      </div>)}
      <label className="tick"><input type="checkbox" name="askModel" defaultChecked={models?.askModel}/>
        Ask the low-tier model to rate coding tasks</label>
      <small>Uses an extra provider call after the baseline. Leave off for local rules.</small>
    </>}
  </>
}

export function ModelForm({ project, close, saved }: { project: Project, close: () => void, saved: () => void }) {
  return <Form title={"Models · " + project.name} action="Save models" close={close} save={async data => {
    await request("/projects/" + project.projectId + "/models", {
      versionId: project.versionId, models: modelTable(data)
    })
    saved()
  }}>
    <p>{agentName(project.agent.name)} · Changes apply to the next author launch, including retries.
      Disabling the table uses {project.agent.model || "the provider default"}.</p>
    <ModelFields models={project.agent.models}/>
  </Form>
}

function quotaSettings(data: FormData, other: string) {
  return {
    onQuotaExhaustion: data.get("policy") ?? "AskHuman",
    backup: data.has("backup") ? { name: other, model: data.get("backupModel") || null,
      timeLimitMinutes: Number(data.get("backupMinutes")) } : null
  }
}

function QuotaFields({ other, project }: { other: string, project?: Project }) {
  const [backup, setBackup] = useState(!!project?.agent.backup)
  return <>
    <label>When the subscription runs out<select name="policy" defaultValue={project?.onQuotaExhaustion ?? "AskHuman"}>
      <option value="AskHuman">Ask me</option><option value="WaitForReset">Wait for reset</option>
      <option value="SwitchProvider">Switch if authorized, otherwise ask me</option><option value="Stop">Stop the task</option>
    </select></label>
    <label className="tick"><input name="backup" type="checkbox" checked={backup}
      onChange={e => setBackup(e.target.checked)}/>Allow {agentName(other)} to take over as author</label>
    {backup && <>
      <small>Shares the request and working files with this provider. Requires a subscription login.
        If it normally reviews, the original provider will review its work.</small>
      <div className="pair">
        <label>Backup model<input name="backupModel" placeholder="Provider default" defaultValue={project?.agent.backup?.model}/></label>
        <label>Minutes per backup run<input name="backupMinutes" type="number" min={1} required
          defaultValue={project?.agent.backup?.timeLimitMinutes ?? 30}/></label>
      </div>
    </>}
  </>
}

export function QuotaForm({ project, close, saved }: { project: Project, close: () => void, saved: () => void }) {
  const other = project.agent.backup?.name ?? (project.agent.name === "codex" ? "claude-code" : "codex")
  return <Form title={"Subscription · " + project.name} action="Save settings" close={close} save={async data => {
    await request("/projects/" + project.projectId + "/quota", {
      versionId: project.versionId, ...quotaSettings(data, other)
    })
    saved()
  }}><QuotaFields other={other} project={project}/></Form>
}

export function ProjectForm({ close, saved }: { close: () => void, saved: (id: string) => void }) {
  const [agent, setAgent] = useState("claude-code")
  const [billing, setBilling] = useState("Subscription")
  const [review, setReview] = useState(false)
  const [planning, setPlanning] = useState(false)
  const reviewer = agent === "codex" ? "claude-code" : "codex"
  return <Form title="Add project" action="Add project" close={close} save={async data => {
    const field = (name: string) => String(data.get(name) ?? "").trim()
    const result = await request<Project>("/projects", {
      name: field("name"), repository: field("repository"), base: field("base"), setup: field("setup") || null,
      github: field("github") || null, ...quotaSettings(data, reviewer),
      checks: field("checks").split("\n").map(line => line.trim()).filter(Boolean), agent,
      model: field("model") || null, models: modelTable(data), attemptLimit: Number(field("attempts")),
      agentTimeLimitMinutes: Number(field("minutes")), billing: field("billing"),
      brief: planning ? { description: field("description"), statementOfWork: field("work"), stack: field("stack") } : null,
      review: review || planning ? { agent: reviewer, model: field("reviewer") || null } : null
    })
    saved(result.projectId)
  }}>
    <div className="pair">
      <label>Project name<input name="name" required placeholder="Keyboard converter"/></label>
      <label>Base branch or commit<input name="base" required defaultValue="main"/></label>
    </div>
    <label>Repository<input name="repository" required placeholder="Absolute path or Git URL"/></label>
    <label>GitHub repository (only if the address does not name it)<input name="github" placeholder="owner/name"/></label>
    <label className="tick"><input type="checkbox" checked={planning} onChange={e => setPlanning(e.target.checked)}/>
      Plan a new project before coding</label>
    {planning && <>
      <small>Save a fixed brief now. Start planning later with New task. Each document needs AI review and your approval.</small>
      <label>Description<input name="description" required placeholder="A keyboard layout converter"/></label>
      <label>Statement of work<textarea name="work" rows={4} required placeholder="Describe the scope and expected results."/></label>
      <label>Technology stack<input name="stack" required placeholder="Python 3.12"/></label>
    </>}
    <label>Setup command (optional)<input name="setup" placeholder="npm ci"/></label>
    <label>Check commands<textarea name="checks" rows={3} placeholder={"npm test\nnpm run lint"}/></label>
    <small>Enter one command per line or leave blank to draft checks {planning ? "with the skeleton" : "in a setup task"}.</small>
    <div className="pair">
      <label>Author<select value={agent} onChange={e => setAgent(e.target.value)}>
        <option value="claude-code">Claude Code</option><option value="codex">Codex</option>
      </select></label>
      <label>Model without a table<input key={agent} name="model" placeholder="Provider default"/></label>
      <label>Attempt limit<input name="attempts" type="number" defaultValue="3" required min={1}/></label>
      <label>Minutes per run<input name="minutes" type="number" defaultValue="30" required min={1}/></label>
    </div>
    <ModelFields key={agent}/>
    <label>Billing<select name="billing" value={billing} onChange={e => setBilling(e.target.value)}><option>Subscription</option><option value="Api">API key</option></select></label>
    {billing === "Subscription" && <QuotaFields key={reviewer} other={reviewer}/>}
    <label className="tick"><input type="checkbox" disabled={planning} checked={review || planning} onChange={e => setReview(e.target.checked)}/>
      Share {planning ? "plans and checked code" : "checked code"} with {agentName(reviewer)} for review</label>
    {(review || planning) && <label>Reviewer model<input key={reviewer} name="reviewer" placeholder="Provider default"/></label>}
  </Form>
}

export function TaskForm({ close, list, tasks, initial, saved }: {
  close: () => void, list: Project[], tasks: Summary[], initial: string, saved: (project: string, id: string) => void
}) {
  const [id, setId] = useState(initial || list[0].projectId)
  const project = list.find(p => p.projectId === id)!
  const plans = tasks.filter(t => t.projectId === id && t.state !== "Cancelled")
  const spec = plans.find(t => t.kind === "Specification")
  const listTask = plans.find(t => t.kind === "TaskList")
  const brief = project.source.brief
  const pendingSuite = tasks.some(t => t.projectId === id && t.planKey === "$suite" && t.stage !== "Done")
  const blocked = brief && (listTask?.stage !== "Done" || pendingSuite)
  const next = brief && !spec ? "Specification" : brief && spec?.stage === "Done" && !listTask ? "TaskList" :
    listTask?.stage === "Done" && !plans.some(t => t.kind === "CreateTasks") ? "CreateTasks" : ""
  const [choice, setKind] = useState("")
  const kind = choice || next || (project.source.checks.length && !blocked ? "Code" : "Setup")
  const planning = kind === "Specification" || kind === "TaskList"
  const building = kind === "CreateTasks"
  const [suite, setSuite] = useState("")
  const approved = tasks.filter(t => t.projectId === id && t.kind === "Holdout" && !t.planKey && t.stage === "Done")
  const draft = useRead<Task>(suite ? "/tasks/" + suite : "")
  const { agent } = project
  return <Form title="New task" action={building ? "Create tasks" : "Start task"} close={close} save={async data => {
    const result = await request<Summary>("/tasks", {
      projectId: id, kind, text: suite ? "" : data.get("text"), holdoutTaskId: suite || null,
      requireApproval: data.has("approval"), rating: data.get("rating") || null
    })
    saved(id, result.taskId)
  }}>
    <label>Project<select value={id} onChange={e => {
      setId(e.target.value); setSuite("")
      setKind("")
    }}>{list.map(p => <option value={p.projectId} key={p.projectId}>{p.name}</option>)}</select></label>
    <label>Task type<select value={kind} onChange={e => { setKind(e.target.value); setSuite("") }}>
      {next && <option value={next}>{next === "Specification" ? "Write the specification" :
        next === "CreateTasks" ? "Create tasks from the approved list" : "Restart task list"}</option>}
      <option value="Code" disabled={!project.source.checks.length || blocked}>Code</option>
      <option value="Setup">Draft setup and checks</option>
      <option value="Holdout">Draft private tests</option>
    </select></label>
    {blocked && <small>{pendingSuite ? "Planned coding waits for private test approval." :
      "Code unlocks after both planning documents merge and project checks are configured."}</small>}
    {!blocked && !building && !project.source.checks.length && <small>Approve setup commands before starting a coding task.</small>}
    {kind === "Code" && !!approved.length && <label>Private tests<select value={suite} onChange={e => setSuite(e.target.value)}>
      <option value="">Project checks only</option>
      {approved.map(t => <option key={t.taskId} value={t.taskId}>{t.title} · {t.taskId.slice(-6)}</option>)}
    </select></label>}
    {building ? <div>
      <strong>Build the approved plan</strong>
      <p>The controller creates each task once and starts a private test draft. Review the tests before coding starts.</p>
      <small>The skeleton comes first. Each task waits for its dependencies to merge. You approve the final checked commit.</small>
    </div> : planning && brief ? <div>
      <strong>Project brief · {brief.stack}</strong><p>{brief.description}</p><p>{brief.statementOfWork}</p>
      <small>High rating · Approving the specification starts task list drafting. Each document requires a separate approval.</small>
    </div> : suite ? <details open><summary>Approved request</summary><p>{draft.data?.text ?? draft.error ?? "Loading…"}</p></details> :
      <label>{kind === "Setup" ? "Notes (optional)" : "Public request"}
        <textarea name="text" rows={7} placeholder="What should the agent do?" required={kind !== "Setup"}/></label>}
    {agent.models && !planning && !building && <label>Starting rating<select name="rating" key={id + kind}>
      <option value="">Automatic · {kind !== "Code" ? "Medium" : agent.models.askModel ? "Model suggestion" : "Local rules"}</option>
      {levels.map(level => <option key={level} value={level}>{level} · {agent.models![level].model} · {agent.models![level].effort} effort</option>)}
    </select></label>}
    {kind === "Code" && <>
      <label className="tick"><input type="checkbox" name="approval"/>
        Always require my approval before merging locally</label>
      <small>Risky changes still need approval. Other passing changes merge automatically.</small>
    </>}
    <div className="notice">{agentName(agent.name)} {agent.models ? "· Model by rating" : agent.model}
      {(kind === "Code" || planning || building) && agent.review && " · Review by " + agentName(agent.review.agent)}
      {" · "}{project.billing} billing · {project.attemptLimit} attempts
      <br/>Starting sends the request to the selected providers. Runs may incur charges and execute commands with your permissions.</div>
  </Form>
}
