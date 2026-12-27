import { useState } from "react"
import { Check, CircleHelp, Upload } from "lucide-react"
import { date, message, Project, request, short } from "./api"

export type Publication = {
  publicationId: string, projectId: string, state: "Active" | "Merged" | "Closed" | "Stopped", step: string,
  gitHubRepository: string, base: string, candidateSha?: string, publishedSha?: string,
  pullRequestNumber?: number, pullRequestUrl?: string,
  question?: { questionId: string, prompt: string, answers: string[] },
  history: { at: string, text: string }[]
}

export const onGitHub = (project: Project) => !!project.source.gitHub ||
  /^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i.test(project.source.repository)

const steps: Record<string, string> = { Preparing: "Preparing the commit", Checking: "Checking the commit",
  Pushing: "Pushing to GitHub", Approval: "Waiting for your approval", Merging: "Moving the target branch" }
const ended = { Merged: "Last pull request merged", Closed: "Pull request closed", Stopped: "Publishing stopped" }

export function PublicationCard({ project, publication, name, awaitingPlan, update }: {
  project?: Project, publication?: Publication, name?: string, awaitingPlan?: boolean, update: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const active = publication?.state === "Active" ? publication : undefined
  async function send(path: string, body: unknown) {
    setBusy(true); setError("")
    try { await request(path, body) }
    catch (e) { setError(message(e)) }
    setBusy(false)
    update()
  }
  function answer(value: string) {
    if (value === "Approve" && !confirm("Move '" + active!.base + "' on GitHub to " + short(active!.publishedSha) + "?")) return
    send("/publications/" + active!.publicationId + "/answers", { questionId: active!.question!.questionId, answer: value })
  }
  return <div className={active?.question ? "decision" : "notice"}>
    <h3>{active?.question ? <CircleHelp/> : <Upload/>}{name ? name + " · " : ""}
      {active ? steps[active.step] + (active.question ? " · Needs you" : "") :
        publication && publication.state !== "Active" ? ended[publication.state] : "Not published"}</h3>
    {publication?.pullRequestUrl?.startsWith("https://") &&
      <p><a href={publication.pullRequestUrl} target="_blank" rel="noreferrer">
        Pull request #{publication.pullRequestNumber} · {publication.gitHubRepository}</a></p>}
    {active?.question && <p>{active.question.prompt}</p>}
    {error && <div role="alert">{error}</div>}
    <div className="actions">
      {active?.question?.answers.map(value => <button key={value} disabled={busy} onClick={() => answer(value)}
        className={value === "Stop" ? "stop" : "primary"}>{value === "Approve" && <Check/>}
        {value === "Approve" ? "Approve merge into " + active.base : value === "Stop" ? "Stop publishing" : value}</button>)}
      {active && !active.question && active.step !== "Merging" && <button className="stop" disabled={busy}
        onClick={() => send("/publications/" + active.publicationId + "/stop", {})}>Stop publishing</button>}
      {!active && project && <button disabled={busy || awaitingPlan} onClick={() => send("/projects/" + project.projectId + "/publish", {})}>
        <Upload/>Publish accepted work</button>}
    </div>
    {!active && project && <small>{awaitingPlan ? "Approve the plan’s final result before publishing to GitHub." :
      "Allows one pull request. Later accepted work goes to it until it is merged or closed."}</small>}
    {!!publication?.history.length && <details><summary>History</summary>
      {publication.history.map((event,i) => <p key={i}><time>{date(event.at)}</time> {event.text}</p>)}
    </details>}
  </div>
}
