import { useState } from "react"
import { Activity, Check, CircleHelp, FileDiff, GitMerge, ListChecks, MessagesSquare, Square, Wallet } from "lucide-react"
import { agentName, Attempt, date, message, Project, Question, request, short, stages, Task, Usage, useRead, words } from "./api"

type Props = { id: string, project?: Project, refresh: number, update: () => void }
type Draft = { checks: { command: string, script: string, requirement: string, extension: string }[] }
type Report = {
  reason: string, verdict: string, commitSha?: string,
  steps?: { command: string, exitCode: number | null, output: string }[],
  holdouts?: { requirement: string, exitCode: number | null }[], modifiedFiles?: string[]
}
const tabs = { Activity, Diff: FileDiff, Checks: ListChecks, Review: MessagesSquare, Cost: Wallet }

type Plan = {
  commitSha: string,
  specification: { requirements: { id: string, text: string, criteria: { id: string, text: string }[] }[] },
  list?: { tasks: { id: string, title: string, instructions: string, dependsOn: string[], criteria: string[],
    complexity: string, risk: string, defaultModel?: "Accept" | "Reject", modelReason?: string }[] }
}

function DocumentPreview({ path }: { path: string }) {
  const { data, error } = useRead<Plan>(path)
  if (!data) return <p>{error ?? "Reading the checked commit…"}</p>
  const requirements = data.specification.requirements
  const entries = data.list?.tasks
  return <div className="plan">
    <h3>{entries ? "Task list" : "Specification"} · {short(data.commitSha)}</h3>
    {entries?.map(item => <article key={item.id}>
      <strong>{item.id} · {item.title}</strong>
      <p>{item.instructions}</p>
      <small>{item.complexity} complexity · {item.risk} risk · {item.dependsOn.length ?
        "After " + item.dependsOn.join(", ") : "No dependencies"}</small>
      <small>Criteria · {item.criteria.join(", ") || "None"}</small>
      {item.defaultModel && <small className={item.defaultModel === "Reject" ? "waiting" : ""}>
        Default model {item.defaultModel === "Accept" ? "accepted" : "rejected"} · {item.modelReason}</small>}
    </article>)}
    <details open={!entries}>
      <summary>{entries ? "Approved specification" : "Requirements and acceptance criteria"}</summary>
      {requirements.map(r => <article key={r.id}>
        <strong>{r.id} · {r.text}</strong>
        {r.criteria.map(c => <p key={c.id}>{c.id} · {c.text}</p>)}
      </article>)}
    </details>
  </div>
}

function Decision({ task, question, update }: { task: Task, question: Question, update: () => void }) {
  const [comment, setComment] = useState("")
  const [inspect, setInspect] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const draft = useRead<Draft>(inspect ? "/tasks/" + task.taskId + "/draft/" + question.questionId : "")
  const privateDraft = task.kind === "Holdout" && question.kind === "Approval"
  async function answer(value: string) {
    if (value === "Reject" && !comment.trim()) { setError("Enter a comment explaining what to change."); return }
    if (value === "Stop" && !confirm(stopMessage(task))) return
    setBusy(true); setError("")
    try {
      await request("/tasks/" + task.taskId + "/answers", { questionId: question.questionId, answer: value, comment })
    } catch (e) { setError(message(e)); setBusy(false) }
    update()
  }
  return <section className="decision">
    <h3><CircleHelp/>{words(question.kind)} · Needs you</h3>
    <p>{question.prompt}</p>
    {privateDraft && <>
      <button onClick={() => setInspect(!inspect)}>{inspect ? "Hide" : "Inspect"} private tests</button>
      {inspect && (draft.data ? draft.data.checks.map((check,i) => <details key={i} open>
        <summary>{check.requirement}</summary>
        <pre>{check.command} · .{check.extension}{"\n"}{check.script}</pre>
      </details>) : <p>{draft.error ?? "Reading draft…"}</p>)}
    </>}
    {question.answers.includes("Reject") && <textarea aria-label="Comment" rows={2} placeholder="What should change? Required to reject."
      value={comment} onChange={e => setComment(e.target.value)}/>}
    {error && <div role="alert">{error}</div>}
    <div className="actions">{question.answers.map((value,i) =>
      <button key={value} className={i === 0 ? "primary" : value === "Stop" ? "stop" : ""}
        disabled={busy || (value === "Approve" && privateDraft && (!inspect || !draft.data))}
        onClick={() => answer(value)}>{value === "Approve" && <Check/>}
        {value === "DropFailing" ? "Save passing checks only" : value === "Approve" && task.kind === "Specification" ?
          "Approve and start task list" : value === "Approve" && task.kind === "TaskList" ? "Approve task list" :
          value === "Approve" && question.kind === "Commands" ? "Allow commands" :
          value === "Approve" && task.kind === "FinalCheck" ? "Approve final result" :
          value === "Approve" && task.kind === "Code" ? "Approve merge" : words(value)}
      </button>)}</div>
  </section>
}

function stopMessage(task: Task) {
  return "Stop this task? It cannot be resumed." +
    (task.plan && task.kind !== "FinalCheck" ? " Dependent tasks and the final check will stay blocked." : "")
}

function Stream({ path, live }: { path: string, live: boolean }) {
  const { data, error } = useRead<string[]>(path, live ? 2000 : 0)
  return error ? <p role="alert">{error}</p> : data?.length ? <pre>{data.join("\n")}</pre> :
    live ? <p>Waiting for agent activity…</p> : null
}

function Checks({ path, label }: { path: string, label: string }) {
  const { data, error } = useRead<Report>(path)
  if (!data) return <p>{error ?? "Loading check results…"}</p>
  return <article>
    <h3>{label} · {words(data.reason)} <code>{short(data.commitSha)}</code></h3>
    {data.steps?.map((s,i) => <details key={i}>
      <summary><b className={s.exitCode === 0 ? "Done" : "stop"}>{s.exitCode === 0 ? "Passed" :
        s.exitCode === null ? "Timed out" : "Exit " + s.exitCode}</b> <code>{s.command}</code></summary>
      <pre>{s.output || "No output"}</pre>
    </details>)}
    {data.holdouts?.map((s,i) => <p key={i}>Private check · {s.exitCode === 0 ? "Passed" : "Failed"} · {s.requirement}</p>)}
    {!!data.modifiedFiles?.length && <p>Changed by checks · {data.modifiedFiles.join(", ")}</p>}
  </article>
}

function Diff({ path }: { path: string }) {
  const { data, error } = useRead<{ from: string, to: string, patch: string, truncated: boolean }>(path)
  if (!data) return <p>{error ?? "Loading diff…"}</p>
  return <>
    <p><code title={data.from}>{short(data.from)}</code> → <code title={data.to}>{short(data.to)}</code></p>
    {data.truncated && <div role="alert">Partial diff. Inspect the full change locally before approving.</div>}
    <pre className="diff">{data.patch ? data.patch.split("\n").map((line,i) =>
      <span key={i} className={line.startsWith("+") ? "add" : line.startsWith("-") ? "remove" :
        line.startsWith("@@") ? "hunk" : ""}>{line}{"\n"}</span>) : "No file changes"}</pre>
  </>
}

function Cost({ task }: { task: Task }) {
  const { attempts, classification } = task
  const rows = attempts.flatMap(a => [
    ...(!a.mergeOf && a.agent ? [{ role: "Attempt " + a.number + (a.selection ? " · " + a.selection.rating : ""), run: a as Usage }] : []),
    ...a.reviews.map(r => ({ role: "Review " + r.round, run: r as Usage }))
  ])
  if (classification?.classifier) rows.unshift({ role: "Classification", run: classification.classifier })
  const total = rows.reduce((sum, r) => sum + (r.run.costUsd ?? 0), 0)
  const peak = Math.max(1, ...rows.flatMap(({ run }) => [run.inputTokens ?? 0, run.outputTokens ?? 0]))
  const missing = rows.filter(r => r.run.costUsd == null).length
  if (!rows.length) return <p>No agent runs yet.</p>
  return <div className="cost">
    <h3>{missing === rows.length ? "No estimates reported" : "$" + total.toFixed(4) + (missing ? " · Partial estimate" : " estimated")}</h3>
    <small>Includes classification, attempts and reviews. A dash means the provider has no figure for that run.</small>
    <table><thead><tr><th>Run</th><th>Input</th><th>Output</th><th>USD</th></tr></thead>
      <tbody>{rows.map(({ role, run }) => <tr key={run.runId}>
        <td>{role}<small>{agentName(run.agent)} {run.model}</small></td>
        {[run.inputTokens, run.outputTokens].map((tokens, i) => <td key={i}>
          {tokens?.toLocaleString() ?? "—"}
          {tokens != null && <meter aria-hidden="true" min="0" max={peak} value={tokens}/>}
        </td>)}
        <td>{run.costUsd?.toFixed(4) ?? "—"}</td>
      </tr>)}</tbody>
    </table>
  </div>
}

export function Workspace({ id, project, refresh, update }: Props) {
  const root = "/tasks/" + id
  const { data: task, error } = useRead<Task>(root, 2000, refresh)
  const [tab, setTab] = useState("Activity")
  const [number, select] = useState(0)
  const [problem, setProblem] = useState("")
  const [stopping, setStopping] = useState(false)
  if (!task) return <div className="empty">{error || "Loading task…"}</div>
  const last = task.attempts.at(-1)
  const attempt = task.attempts.find(a => a.number === number) ?? last
  const live = (task.state === "Active" || task.state === "WaitingForReset") && task.stage !== "Done"
  const state = task.state === "Cancelled" ? "Cancelled" : stages[task.stage]
  const reviewer = attempt?.reviews.at(-1)
  const classification = task.classification
  const run = task.stage === "Classify" ? classification?.classifier : reviewer?.outcome === "Pending" ? reviewer : attempt
  const title = task.text.trim().split("\n")[0] || "Set up project commands"
  async function cancel() {
    if (!task || !confirm(stopMessage(task))) return
    setStopping(true)
    try { await request(root + "/cancel", {}); update() }
    catch (e) { setProblem(message(e)); setStopping(false) }
  }
  return <div className="workspace">
    {(error || problem) && <div role="alert">{error || problem}</div>}
    <div className="row meta"><small>{project?.name ?? "Archived project"} · {words(task.kind)} · {date(task.createdAt)}</small>
      {live && (task.stage !== "Merge" || !task.admitted) && <button className="stop" disabled={stopping} onClick={cancel}><Square/>Stop task</button>}
    </div>
    <h2>{title.slice(0,120)}{title.length > 120 && "…"}</h2>
    <div className="status"><strong>{state}</strong>
      {classification && task.stage !== "Classify" && <span>Initial rating · {classification.rating} ({classification.source})</span>}
      {task.mergedInto && <span><GitMerge/>{task.mergedInto} · <code title={task.commitSha}>{short(task.commitSha)}</code></span>}
      {task.requireApproval && live && task.stage !== "Merge" && <span>Approval required</span>}
      {task.holdoutTaskId && task.holdoutVersion && <span>Private tests attached</span>}
      {task.plan && <span>Approved list · <code title={task.plan.listSha}>{short(task.plan.listSha)}</code></span>}
      {task.plan?.risk && <span>{task.plan.risk} risk</span>}
    </div>
    {task.state === "WaitingForReset" && task.quota?.resetsAt && <p className="notice">
      {agentName(task.quota.agent)} subscription exhausted. Queued to resume after {date(task.quota.resetsAt)}.</p>}
    {task.state === "Active" && live && !task.admitted && !task.waitingFor?.length &&
      <p className="notice">{task.stage === "Merge" ? "Queued to merge after the work ahead of it." :
        "Queued for the next available task slot."}</p>}
    {task.plan && task.stage === "ToDo" && live && !!task.waitingFor?.length && <p className="notice">Waiting for {task.waitingFor.map(key =>
      key === "$suite" ? "private test approval" : key + " to merge").join(", ")}</p>}
    {task.text && <details className="request"><summary>Full request</summary><p>{task.text}</p></details>}
    {task.kind === "FinalCheck" && task.commitSha && <p>Approved local result · <code>{task.commitSha}</code></p>}
    {(task.kind === "Specification" || task.kind === "TaskList") && attempt?.verdict === "Passed" &&
      <DocumentPreview key={attempt.commitSha} path={root + "/plan/" + attempt.number}/>}
    {task.question && (attempt !== last ?
      <button onClick={() => select(0)}>Return to latest attempt to answer</button> :
      <Decision key={task.question.questionId} question={task.question} task={task} update={update}/>)}
    <nav>{Object.entries(tabs).map(([name, Icon]) => <button key={name}
      aria-pressed={tab === name} onClick={() => setTab(name)}><Icon/>{name}</button>)}</nav>
    {tab === "Cost" ? <Cost task={task}/> : <>
      {attempt && <div className="attempt">
        <select aria-label="Attempt" value={number} onChange={e => select(Number(e.target.value))}>
          <option value="0">Latest · {last?.number}</option>
          {task.attempts.map(a => <option key={a.runId} value={a.number}>{a.mergeOf ? "Controller merge" : "Attempt"} {a.number} · {a.verdict ?? a.runState ?? "Waiting"}</option>)}
        </select>
        <span>{task.kind === "FinalCheck" ? "Combined result" : attempt.mergeOf ?
          "Controller merge of " + short(attempt.mergeOf) : agentName(attempt.agent) ?? "Queued"} {attempt.model ?? attempt.selection?.model}</span>
        <code title={attempt.commitSha}>{short(attempt.commitSha)}</code>
        <b className={attempt.verdict === "Passed" ? "Done" : attempt.verdict ? "stop" : ""}>{attempt.verdict ?? attempt.runState}</b>
      </div>}
      {attempt && attempt !== last && <p className="notice">Earlier attempt. Its diff starts from the commit this attempt built on.</p>}
      {tab === "Activity" && <>
        {!attempt && !task.waitingFor?.length && <p>{task.kind === "CreateTasks" ? "Created by the controller without a model." :
          task.stage === "Classify" ? "Rating with " + run?.model :
          live ? "Waiting for the project baseline…" : "No agent started."}</p>}
        {attempt?.selection && <p>{attempt.selection.rating} rating · {attempt.selection.effort ?? "Default"} effort
          {attempt.selection.failedChecks >= 2 && " · " + attempt.selection.failedChecks + " failed checks before this attempt"}</p>}
        {attempt?.selection?.source && <p>{attempt.selection.source}</p>}
        {classification?.classifier && <p>Classifier · {classification.classifier.model} · {classification.classifier.outcome}</p>}
        {!task.question && [...classification?.reviewReasons ?? [], ...attempt?.reviewReasons ?? []]
          .map(reason => <p key={reason}>{reason}</p>)}
        {attempt?.problems.map((p,i) => <p key={i}>{p}</p>)}
        {attempt?.verdictReason && <p>{words(attempt.verdictReason)}</p>}
        {reviewer && <p>{agentName(reviewer.agent)} review · {words(reviewer.outcome)}</p>}
        {run && task.kind !== "Holdout" && run.agent &&
          <Stream key={run.runId} path={root + "/activity/" + run.runId} live={live && attempt === last}/>}
        {task.kind === "Holdout" && <p>Private drafting output is hidden from activity.</p>}
      </>}
      {tab === "Diff" && (attempt?.commitSha ?
        <Diff key={attempt.commitSha + task.attempts.length} path={root + "/diff/" + attempt.number}/> : <p>No committed change.</p>)}
      {tab === "Checks" && <>
        {attempt?.evidencePath && <Checks key={attempt.evidencePath} path={root + "/checks/" + attempt.number} label="Attempt"/>}
        {task.baselineEvidence ? <Checks key={task.baselineEvidence} path={root + "/checks/0"}
          label={task.kind === "Code" ? "Baseline" : "Repository access"}/> : !attempt?.evidencePath && <p>No check results yet.</p>}
      </>}
      {tab === "Review" && (attempt?.reviews.length ? attempt.reviews.map(r =>
        <article key={r.runId}><h3>Round {r.round} · {words(r.outcome)}</h3>
          <small>{agentName(r.agent)} {r.model} {(r.fallback || r.agent === attempt?.agent) && "· Same provider"} · {short(r.commitSha)}</small>
          <p>{r.summary}</p>
          {r.comments?.map((c,i) => <p key={i}><strong className={c.blocking ? "stop" : ""}>{c.blocking ? "Blocking" : "Optional"}</strong> · {c.text}</p>)}
        </article>) : <p>No AI review recorded for this attempt.</p>)}
    </>}
  </div>
}
