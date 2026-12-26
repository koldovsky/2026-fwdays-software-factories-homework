// Checks the approval and prepares the folder that the builder gets.
// Usage: node factory/task.ts <TICKET-ID> --approved <hash> --locate
//        node factory/task.ts <TICKET-ID> --approved <hash> --builder <claude|fixture name> --source <folder> --out <folder>
// The first call only says which repository and commit the second call needs.
import { appendFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { findFixture, fixtureCode } from "./fixtures.ts";
import { runGate } from "./gate.ts";
import { git } from "./run.ts";
import { ticketTarget } from "./targets.ts";

function approvedTicket(repo: string, id: string, approved: string) {
  const { hash, problems } = runGate(repo, id, approved);
  if (problems.length > 0) throw new Error(`REFUSED ${id}\n- ${problems.join("\n- ")}`);
  const ticket = JSON.parse(readFileSync(join(repo, "tickets", id, "ticket.json"), "utf8"));
  return { hash, ticket, ...ticketTarget(ticket) };
}

export function locateTask(repo: string, id: string, approved: string): Record<string, unknown> {
  const { ticket, name, target } = approvedTicket(repo, id, approved);
  const base = target.repository ? ticket.baseCommit : git(repo, "rev-parse", "HEAD");
  return { target: name, repository: target.repository ?? "", node: target.node, base };
}

export function prepareTask(repo: string, id: string, approved: string, builder: string, out: string, source = repo): Record<string, unknown> {
  const { hash, ticket, name, target, allowed } = approvedTicket(repo, id, approved);
  const spec = `tickets/${id}/spec.md`;
  if (target.repository) {
    if (git(source, "rev-parse", "HEAD") !== ticket.baseCommit) throw new Error(`REFUSED ${id}\n- the source is not at the base commit of the ticket`);
  } else {
    const changed = git(repo, "diff", "--name-only", ticket.baseCommit, "HEAD", "--", "product");
    if (changed) throw new Error(`REFUSED ${id}\n- product/ changed after the base commit of the ticket: ${changed}`);
  }

  // The folder has the same layout as the repository, but only the files that the builder may see.
  const list = (paths: string[]) => paths.map((path) => `\`${path}\``).join(", ");
  for (const path of target.source) cpSync(join(source, path), join(out, "work", path), { recursive: true });
  mkdirSync(join(out, "work/tickets", id), { recursive: true });
  cpSync(join(repo, spec), join(out, "work", spec));
  const prompt = readFileSync(join(import.meta.dirname, "prompts/build.md"), "utf8");
  writeFileSync(join(out, "prompt.md"), prompt.replaceAll("{{spec}}", spec).replaceAll("{{notes}}", target.notes)
    .replaceAll("{{code}}", list(target.source)).replaceAll("{{allowed}}", list(allowed)));
  if (builder !== "claude") {
    const fixture = findFixture(builder);
    if ((fixture.target ?? "product") !== name) throw new Error(`the fixture ${builder} is not for the target ${name}`);
    const file = fixture.file ?? "product/src/server.ts";
    const original = fixture.file ? readFileSync(join(source, file), "utf8") : undefined;
    // Request Inbox has a good fixture for attempt 2. Another repository has none, so attempt 2 repeats the defect.
    for (const [attempt, code] of [[1, fixtureCode(builder, original)], [2, fixtureCode(fixture.file ? builder : "good", original)]] as const) {
      mkdirSync(dirname(join(out, `fixture/${attempt}`, file)), { recursive: true });
      writeFileSync(join(out, `fixture/${attempt}`, file), code);
    }
  }
  const { attempts, minutesPerAttempt, usdPerAttempt } = ticket.limits;
  const edit = allowed.map((path) => `Edit(./${path.endsWith("/") ? `${path}**` : path})`).join(",");
  return { hash, attempts, minutes: minutesPerAttempt, usd: usdPerAttempt, edit };
}

if (import.meta.main) {
  const text = { type: "string", default: "" } as const;
  const { positionals: [id = ""], values } = parseArgs({
    allowPositionals: true,
    options: {
      approved: text, builder: { type: "string", default: "claude" }, out: { type: "string", default: ".local/task" },
      source: { type: "string", default: "." }, locate: { type: "boolean" },
    },
  });
  try {
    const task = values.locate
      ? locateTask(process.cwd(), id, values.approved)
      : prepareTask(process.cwd(), id, values.approved, values.builder, values.out, values.source);
    const lines = Object.entries(task).map(([key, value]) => `${key}=${value}\n`).join("");
    process.stdout.write(`APPROVED ${id}\n${lines}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
  } catch (error) {
    console.log((error as Error).message);
    process.exitCode = 1;
  }
}
