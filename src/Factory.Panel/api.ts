import { useEffect, useState } from "react"

export const levels = ["low", "medium", "high"] as const
export type Models = Record<typeof levels[number], { model: string, effort: string }> & { askModel: boolean }
export type Project = {
  projectId: string, versionId: string, name: string, billing: string, attemptLimit: number, onQuotaExhaustion: string,
  source: { base: string, repository: string, gitHub?: string, setup?: string, checks: string[],
    brief?: { description: string, statementOfWork: string, stack: string } },
  agent: { name: string, model?: string, developmentModel?: string, models?: Models, timeLimitMinutes: number,
    backup?: { name: string, model?: string, timeLimitMinutes: number },
    review?: { agent: string, model?: string, fallbackModel?: string, roundLimit?: number } }
}
export type AgentModels = { agent: string, models: { id: string, name: string }[], refreshedAt: string }
export const providerIds = ["claude-code", "codex"]
export const providersOf = (agent: Project["agent"]) =>
  providerIds.filter(id => id === agent.name || id === agent.review?.agent || id === agent.backup?.name)

export const stages = { ToDo: "To do", Classify: "Classify", InProgress: "In progress", Checks: "Checks", AiReview: "AI review",
  HumanReview: "Human review", Merge: "Merge", Done: "Done" }
export type Summary = {
  taskId: string, projectId: string, title: string, planKey?: string,
  kind: "Setup" | "Holdout" | "Code" | "Specification" | "TaskList" | "CreateTasks" | "FinalCheck",
  stage: keyof typeof stages, state: "Active" | "WaitingForHuman" | "WaitingForReset" | "Cancelled", createdAt: string,
  admitted: boolean, questionId?: string
}
export type Usage = {
  runId: string, model?: string, agent: string, costUsd: number | null,
  inputTokens: number | null, outputTokens: number | null
}
export type Review = Usage & {
  round: number, fallback: boolean, summary?: string, outcome: string, commitSha: string,
  comments?: { blocking: boolean, text: string }[]
}
export type Attempt = Usage & {
  selection?: { rating: string, model?: string, effort?: string, failedChecks: number, source?: string },
  reviewReasons?: string[],
  number: number, problems: string[], reviews: Review[], commitSha?: string, mergeOf?: string,
  runState?: string, evidencePath?: string, verdict?: string, verdictReason?: string
}
export type Question = { questionId: string, kind: string, answers: string[], prompt: string }
export type Task = Omit<Summary, "title"> & {
  planKey?: string, plan?: { listSha: string, risk?: string, dependsOn: string[], criteria: string[] },
  quota?: { agent: string, resetsAt?: string, resumeWith?: string },
  waitingFor?: string[], holdoutVersion?: string,
  classification?: { rating: string, source: string, reviewReasons: string[], classifier?: Usage & { outcome: string } },
  text: string, attempts: Attempt[], baseSha?: string, mergedInto?: string, commitSha?: string,
  question?: Question, baselineEvidence?: string, holdoutTaskId?: string, requireApproval: boolean
}

export const agentName = (id: string) => id === "claude-code" ? "Claude Code" : id === "codex" ? "Codex" : id
export const short = (sha?: string) => sha?.slice(0, 8)
export const words = (value?: string) => value?.replace(/([a-z])([A-Z])/g, "$1 $2")
export const date = (value: string) => new Date(value).toLocaleString(undefined,
  { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
export const message = (error: unknown) => error instanceof Error ? error.message : "Request failed."

export async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, cache: "no-store", ...(body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  }) })
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new Error(value?.error || value?.detail || words(value?.result) ||
    (response.status === 409 ? "This task changed. Check its current state." :
      response.status === 404 ? "This record is no longer available." : "Controller error " + response.status))
  return value
}

// Poll serially. A stale response must never replace a different task or a newer decision.
export function useRead<T>(path: string, interval = 0, refresh = 0): { data?: T, error?: string } {
  const [result, setResult] = useState<{ path: string, data?: T, error?: string }>({ path })
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let timer: number
    async function read() {
      try {
        const data = await request<T>(path, undefined, signal)
        if (!signal.aborted) setResult({ path, data })
      } catch (error) {
        if (!signal.aborted) setResult(old => ({ path, data: old.path === path ? old.data : undefined, error: message(error) }))
      }
      if (interval && !signal.aborted) timer = window.setTimeout(read, interval)
    }
    if (path) read()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [path, interval, refresh])
  return result.path === path ? result : {}
}
