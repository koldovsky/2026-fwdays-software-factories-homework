import { ReactNode, useEffect, useRef, useState } from "react"
import { X } from "lucide-react"
import { AgentModels, agentName, levels, message, Project, providerIds, providersOf, request, Summary, useRead, Task }
  from "./api"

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

function ModelSelect({ name, catalog, provider, value, required, empty }: {
  name: string, catalog?: AgentModels[], provider: string, value?: string, required?: boolean, empty: string
}) {
  const models = catalog?.find(c => c.agent === provider)?.models ?? []
  // Without a list, as when the CLI could not be asked at start, the name is typed.
  if (!models.length) return <input name={name} required={required} defaultValue={value}
    placeholder={required ? "Model name" : empty}/>
  return <select name={name} required={required} defaultValue={value ?? ""}>
    <option value="">{required ? "Choose a model" : empty}</option>
    {value && !models.some(m => m.id === value) && <option value={value}>{value}</option>}
    {models.map(m => <option key={m.id} value={m.id}>{m.name === m.id ? m.id : m.name + " · " + m.id}</option>)}
  </select>
}

// The providers a project ticks are the ones that may see its code: the author, the reviewer and the backup.
function agentSettings(data: FormData, billing: string, saved?: Project["agent"]) {
  const value = (name: string) => String(data.get(name) ?? "").trim() || null
  const ticked = data.getAll("provider").map(String)
  const both = ticked.length === 2
  const author = both ? String(data.get("author")) : ticked[0]
  const reviewer = both ? providerIds.find(id => id !== author)! : author
  const before = saved?.review?.agent === reviewer ? saved.review : undefined
  const choice = (level: string) => ({ model: value(level), effort: data.get(level + "Effort") })
  return {
    agent: author,
    model: data.has("models") ? saved?.name === author ? saved.model ?? null : null : value("model"),
    developmentModel: value("developmentModel"),
    models: data.has("models")
      ? { low: choice("low"), medium: choice("medium"), high: choice("high"), askModel: data.has("askModel") } : null,
    // Two providers always review each other's work. With one, a second reviewer model is what turns review on.
    review: both || data.has("secondReviewer") ? {
      agent: reviewer, model: value("reviewer"), roundLimit: saved?.review?.roundLimit ?? 3,
      fallbackModel: both ? before?.fallbackModel ?? null : value("secondReviewer")
    } : null,
    backup: both && billing === "Subscription" ? {
      name: reviewer, model: value("backupModel"), timeLimitMinutes: Number(data.get("backupMinutes") ?? 30)
    } : null
  }
}

// With one provider and review on, the author's model is named too, so the reviewer is known to differ.
function ModelFields({ catalog, provider, saved, named }: {
  catalog?: AgentModels[], provider: string, saved?: Project["agent"], named: boolean
}) {
  const models = saved?.models
  const [enabled, setEnabled] = useState(!!models)
  return <>
    <label className="tick"><input name="models" type="checkbox" checked={enabled}
      onChange={e => setEnabled(e.target.checked)}/>Select model and effort by task rating</label>
    {!enabled && <label>Model without a table
      <ModelSelect name="model" required={named} catalog={catalog} provider={provider} value={saved?.model}
        empty="Provider default"/></label>}
    {enabled && <>
      {levels.map(level => <div className="pair" key={level}>
        <label>{level[0].toUpperCase() + level.slice(1)} rating<ModelSelect name={level} required catalog={catalog}
          provider={provider} value={models?.[level].model} empty=""/></label>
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

function ProviderFields({ project, planning, billing }: { project?: Project, planning: boolean, billing: string }) {
  const catalog = useRead<AgentModels[]>("/models").data
  const saved = project?.agent
  const [ticked, setTicked] = useState(() => saved ? providersOf(saved) : ["claude-code"])
  const [chosen, setAuthor] = useState(saved?.name ?? "claude-code")
  const [review, setReview] = useState(!!saved?.review)
  const both = ticked.length === 2
  const author = ticked.includes(chosen) ? chosen : ticked[0]
  const reviewer = both ? providerIds.find(id => id !== author)! : author
  // A saved model is offered again only for the provider it belongs to.
  const mine = saved?.name === author ? saved : undefined
  const theirs = saved?.review?.agent === reviewer ? saved.review : undefined
  return <>
    <fieldset className="providers"><legend>AI providers</legend>
      {providerIds.map(id => <label className="tick" key={id}>
        <input type="checkbox" name="provider" value={id} checked={ticked.includes(id)} onChange={e => {
          const next = providerIds.filter(p => p === id ? e.target.checked : ticked.includes(p))
          if (next.length) setTicked(next)
        }}/>{agentName(id)}
      </label>)}
    </fieldset>
    {both && <>
      <label>Writes plans and code<select name="author" value={author} onChange={e => setAuthor(e.target.value)}>
        {providerIds.map(id => <option key={id} value={id}>{agentName(id)}</option>)}
      </select></label>
      <small>Both see this project's code. {agentName(reviewer)} reviews it{billing === "Subscription" &&
        " and may take over as author when a subscription runs out"}.</small>
    </>}
    <label>Default development model<ModelSelect key={author} name="developmentModel" catalog={catalog}
      provider={author} value={mine?.developmentModel} empty="None"/></label>
    <small>Writes the code of every task, whatever its rating. With a rating table, the architect may reject it
      for a task and say why, and the table also takes over after two failed checks.</small>
    <ModelFields key={author + "models"} catalog={catalog} provider={author} saved={mine}
      named={!both && (review || planning)}/>
    {both ? <>
      <label>Reviewer model<ModelSelect key={reviewer} name="reviewer" catalog={catalog} provider={reviewer}
        value={theirs?.model} empty="Provider default"/></label>
      {billing === "Subscription" && <div className="pair">
        <label>Backup model<ModelSelect key={reviewer} name="backupModel" catalog={catalog} provider={reviewer}
          value={saved?.backup?.name === reviewer ? saved.backup.model : undefined} empty="Provider default"/></label>
        <label>Minutes per backup run<input name="backupMinutes" type="number" min={1} required
          defaultValue={saved?.backup?.timeLimitMinutes ?? 30}/></label>
      </div>}
    </> : <>
      <label className="tick"><input type="checkbox" disabled={planning} checked={review || planning}
        onChange={e => setReview(e.target.checked)}/>AI review by another {agentName(author)} model</label>
      {(review || planning) && <div className="pair">
        <label>Reviewer model<ModelSelect key={author} name="reviewer" required catalog={catalog} provider={author}
          value={theirs?.model} empty=""/></label>
        <label>Reviewer when that model wrote the work<ModelSelect key={author} name="secondReviewer" required
          catalog={catalog} provider={author} value={theirs?.fallbackModel} empty=""/></label>
      </div>}
    </>}
  </>
}

export function ProvidersForm({ project, close, saved }: { project: Project, close: () => void, saved: () => void }) {
  return <Form title={"Providers and models · " + project.name} action="Save" close={close} save={async data => {
    await request("/projects/" + project.projectId + "/providers", {
      versionId: project.versionId, ...agentSettings(data, project.billing, project.agent)
    })
    saved()
  }}>
    <p>Changes apply to the next launch, including retries.</p>
    <ProviderFields project={project} planning={!!project.source.brief} billing={project.billing}/>
  </Form>
}

function PolicyField({ value }: { value?: string }) {
  return <label>When the subscription runs out<select name="policy" defaultValue={value ?? "AskHuman"}>
    <option value="AskHuman">Ask me</option><option value="WaitForReset">Wait for reset</option>
    <option value="SwitchProvider">Switch if authorized, otherwise ask me</option><option value="Stop">Stop the task</option>
  </select></label>
}

export function QuotaForm({ project, close, saved }: { project: Project, close: () => void, saved: () => void }) {
  const backup = project.agent.backup
  return <Form title={"Subscription · " + project.name} action="Save settings" close={close} save={async data => {
    await request("/projects/" + project.projectId + "/quota", {
      versionId: project.versionId, onQuotaExhaustion: data.get("policy"),
      backup: backup ? { name: backup.name, model: backup.model ?? null, timeLimitMinutes: backup.timeLimitMinutes } : null
    })
    saved()
  }}>
    <PolicyField value={project.onQuotaExhaustion}/>
    <small>{backup ? agentName(backup.name) + " may take over as author. " : "No other provider may take over. "}
      Change that under Providers and models.</small>
  </Form>
}

export function ProjectForm({ close, saved }: { close: () => void, saved: (id: string) => void }) {
  const [billing, setBilling] = useState("Subscription")
  const [planning, setPlanning] = useState(false)
  return <Form title="Add project" action="Add project" close={close} save={async data => {
    const field = (name: string) => String(data.get(name) ?? "").trim()
    const result = await request<Project>("/projects", {
      name: field("name"), repository: field("repository"), base: field("base"), setup: field("setup") || null,
      github: field("github") || null, checks: field("checks").split("\n").map(line => line.trim()).filter(Boolean),
      ...agentSettings(data, billing), attemptLimit: Number(field("attempts")),
      agentTimeLimitMinutes: Number(field("minutes")), billing: field("billing"),
      onQuotaExhaustion: field("policy") || "AskHuman",
      brief: planning ? { description: field("description"), statementOfWork: field("work"), stack: field("stack") } : null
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
    <ProviderFields planning={planning} billing={billing}/>
    <div className="pair">
      <label>Attempt limit<input name="attempts" type="number" defaultValue="3" required min={1}/></label>
      <label>Minutes per run<input name="minutes" type="number" defaultValue="30" required min={1}/></label>
    </div>
    <label>Billing<select name="billing" value={billing} onChange={e => setBilling(e.target.value)}><option>Subscription</option><option value="Api">API key</option></select></label>
    {billing === "Subscription" && <PolicyField/>}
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
      {levels.map(level => <option key={level} value={level}>{level} · {kind === "Code" && agent.developmentModel ||
        agent.models![level].model} · {agent.models![level].effort} effort</option>)}
    </select></label>}
    {kind === "Code" && <>
      <label className="tick"><input type="checkbox" name="approval"/>
        Always require my approval before merging locally</label>
      <small>Risky changes still need approval. Other passing changes merge automatically.</small>
    </>}
    <div className="notice">{agentName(agent.name)} {agent.developmentModel ? "· Default " + agent.developmentModel :
      agent.models ? "· Model by rating" : agent.model}
      {(kind === "Code" || planning || building) && agent.review && " · Review by " + agentName(agent.review.agent)}
      {" · "}{project.billing} billing · {project.attemptLimit} attempts
      <br/>Starting sends the request to the selected providers. Runs may incur charges and execute commands with your permissions.</div>
  </Form>
}
