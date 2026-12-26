import { ReactNode, useEffect, useRef, useState } from "react"
import { X } from "lucide-react"
import { agentName, message, Project, request, Summary, useRead, Task } from "./api"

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

export function ProjectForm({ close, saved }: { close: () => void, saved: (id: string) => void }) {
  const [agent, setAgent] = useState("claude-code")
  const [review, setReview] = useState(false)
  const reviewer = agent === "codex" ? "claude-code" : "codex"
  return <Form title="Add project" action="Add project" close={close} save={async data => {
    const field = (name: string) => String(data.get(name) ?? "").trim()
    const result = await request<Project>("/projects", {
      name: field("name"), repository: field("repository"), base: field("base"), setup: field("setup") || null,
      checks: field("checks").split("\n").map(line => line.trim()).filter(Boolean), agent,
      model: field("model") || null, attemptLimit: Number(field("attempts")),
      agentTimeLimitMinutes: Number(field("minutes")), billing: field("billing"),
      review: review ? { agent: reviewer, model: field("reviewer") || null } : null
    })
    saved(result.projectId)
  }}>
    <div className="pair">
      <label>Project name<input name="name" required placeholder="Keyboard converter"/></label>
      <label>Base branch or commit<input name="base" required defaultValue="main"/></label>
    </div>
    <label>Repository<input name="repository" required placeholder="Absolute path or Git URL"/></label>
    <label>Setup command (optional)<input name="setup" placeholder="npm ci"/></label>
    <label>Check commands<textarea name="checks" rows={3} placeholder={"npm test\nnpm run lint"}/></label>
    <small>Enter one command per line or leave blank to draft checks in a setup task.</small>
    <div className="pair">
      <label>Author<select value={agent} onChange={e => setAgent(e.target.value)}>
        <option value="claude-code">Claude Code</option><option value="codex">Codex</option>
      </select></label>
      <label>Model<input key={agent} name="model" placeholder="Provider default"/></label>
      <label>Attempt limit<input name="attempts" type="number" defaultValue="3" required min={1}/></label>
      <label>Minutes per run<input name="minutes" type="number" defaultValue="30" required min={1}/></label>
    </div>
    <label>Billing<select name="billing"><option>Subscription</option><option value="Api">API key</option></select></label>
    <label className="tick"><input type="checkbox" checked={review} onChange={e => setReview(e.target.checked)}/>
      Share checked code with {agentName(reviewer)} for review</label>
    {review && <label>Reviewer model<input key={reviewer} name="reviewer" placeholder="Provider default"/></label>}
  </Form>
}

export function TaskForm({ close, list, tasks, initial, saved }: {
  close: () => void, list: Project[], tasks: Summary[], initial: string, saved: (project: string, id: string) => void
}) {
  const [id, setId] = useState(initial || list[0].projectId)
  const project = list.find(p => p.projectId === id)!
  const [kind, setKind] = useState(project.source.checks.length ? "Code" : "Setup")
  const [suite, setSuite] = useState("")
  const approved = tasks.filter(t => t.projectId === id && t.kind === "Holdout" && t.stage === "Done")
  const draft = useRead<Task>(suite ? "/tasks/" + suite : "")
  const { agent } = project
  return <Form title="New task" action="Start task" close={close} save={async data => {
    const result = await request<Summary>("/tasks", {
      projectId: id, kind, text: suite ? "" : data.get("text"), holdoutTaskId: suite || null,
      requireApproval: data.has("approval")
    })
    saved(id, result.taskId)
  }}>
    <label>Project<select value={id} onChange={e => {
      setId(e.target.value); setSuite("")
      setKind(list.find(p => p.projectId === e.target.value)!.source.checks.length ? "Code" : "Setup")
    }}>{list.map(p => <option value={p.projectId} key={p.projectId}>{p.name}</option>)}</select></label>
    <label>Task type<select value={kind} onChange={e => { setKind(e.target.value); setSuite("") }}>
      <option value="Code" disabled={!project.source.checks.length}>Code</option>
      <option value="Setup">Draft setup and checks</option>
      <option value="Holdout">Draft private tests</option>
    </select></label>
    {!project.source.checks.length && <small>Approve setup commands before starting a coding task.</small>}
    {kind === "Code" && !!approved.length && <label>Private tests<select value={suite} onChange={e => setSuite(e.target.value)}>
      <option value="">Project checks only</option>
      {approved.map(t => <option key={t.taskId} value={t.taskId}>{t.title} · {t.taskId.slice(-6)}</option>)}
    </select></label>}
    {suite ? <details open><summary>Approved request</summary><p>{draft.data?.text ?? draft.error ?? "Loading…"}</p></details> :
      <label>{kind === "Setup" ? "Notes (optional)" : "Public request"}
        <textarea name="text" rows={7} placeholder="What should the agent do?" required={kind !== "Setup"}/></label>}
    {kind === "Code" && <label className="tick"><input type="checkbox" name="approval" defaultChecked/>
      Require my approval before merging locally</label>}
    <div className="notice">{agentName(agent.name)} {agent.model}
      {kind === "Code" && agent.review && " · Review by " + agentName(agent.review.agent)}
      {" · "}{project.billing} billing · {project.attemptLimit} attempts
      <br/>Starting sends the request to the selected providers. Runs may incur charges and execute commands with your permissions.</div>
  </Form>
}
