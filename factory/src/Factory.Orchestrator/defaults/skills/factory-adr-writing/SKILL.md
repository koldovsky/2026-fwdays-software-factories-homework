---
name: factory-adr-writing
description: When a request needs an architecture decision record (ADR) before its spec, and the factory's ADR template. Use before you write a spec, to decide if an ADR comes first.
---
# ADR writing

An ADR records one architecture decision: the question, the options, the choice and its cost. The factory asks the human to decide the ADR before the spec, so a spec never decides an architecture question silently. After the human accepts the ADR, the factory commits it to the repository, and you write the spec within it.

## Does the request need an ADR?

Read the request and the code it touches first. An ADR is needed when the work would decide one of these, and no accepted ADR decides it already:

- **A new dependency**: a package, service or tool that the project does not use now. Replacing one dependency with another counts too.
- **A new boundary**: a new project, package, module or layer, or code that moves between them.
- **A format**: a data, wire, file, configuration or persistence format that others read or write.
- **A public API shape**: a new extension point, a new public type family, or a breaking change to the public API.
- **A pattern change**: a change to how the repository does something everywhere, such as registration, error handling, logging, async use or target frameworks.

No ADR is needed for:

- A bug fix that keeps the design.
- A new version of a dependency that the project uses already, including a security update. The spec handles it, and the factory's audit check covers new vulnerable packages.
- A change inside one module that follows the patterns the module has.
- Tests, documentation or build changes that decide nothing above.

When you are not sure, the question is: would a reviewer ask "why this way and not the other way?", and would the answer stay true for later work? If yes, write the ADR.

## Read the existing ADRs

The prompt lists the repository's ADRs, if any, under "Architecture decisions". Read the ones that touch the request.

- An accepted ADR answers the question: write no ADR. Follow it, and name it in the spec's "Related work".
- The request goes against an accepted ADR: write a new ADR that supersedes it. Put `Supersedes NNNN` under "Related ADRs". The factory marks the old ADR as superseded when the human accepts the new one.
- A proposed or rejected ADR is not a decision. You can use its text as input.

## The template

Your final message is the ADR, and nothing else. Use exactly this structure: one title that starts with `ADR:`, then these level-2 sections, in this order. Write "None" in a section that has nothing.

```
# ADR: <the decision, as a short phrase>

## Context
<The question, and why it must be decided now. The request, the code it touches (file and type names), and the forces: compatibility, consumers, size, licenses, performance, what the repository does elsewhere. 3 to 10 sentences.>

## Options considered

### <name of option 1>
<What it is. Good: ... Bad: ...>

### <name of option 2>
<What it is. Good: ... Bad: ...>

## Decision
Chosen: <the exact name of one option>
<Why this option, against the forces in the context. 2 to 6 sentences.>

## Consequences
- <what becomes easier, what becomes harder, what the work must do, and what later work must keep>

## Related ADRs
- <Supersedes NNNN, or Relates to NNNN; or "None">

## Open questions
- <a choice that only the human can make; or "None">
```

Rules:

- **At least two real options.** Each one is something a competent engineer could pick. Keeping what the code does now is often one of them. Do not add a weak option only to reject it.
- **Facts from the repository.** Name files, projects and packages. Say how the repository does the same thing elsewhere. For a dependency, give its license, its target frameworks, and what it adds to the consumers of the package.
- **The "Chosen:" line** has the exact name of one option heading. The validator checks it.
- **Decide.** Choose an option and give the reason. Use "Open questions" only for a choice that depends on something you cannot know, such as the maintainers' plans. The human answers it by rejecting the ADR with a reason, and you get the reason.
- **Names follow the repository.** When the decision fixes a public name (a package, a type, a constant, a metric), check the repository's `.editorconfig` naming rules and how it names the same kind of thing already. The spec and the tests take the name from the ADR, and nothing later can change it.
- **No number, status or date.** The factory gives the ADR its number, sets it to Accepted, and adds the date and the run when the human accepts it.
- **Short.** One or two pages. An ADR is read many times later.
- No secrets, tokens or passwords.

## After the ADR

The human accepts the ADR or rejects it with a reason. When they reject it, write a new ADR that answers the reason. If the reason says that no ADR is needed, write the spec instead. When they accept it, you run again: write the spec, within the decision, and do not write another ADR. Every later agent gets the ADR, and the checks fail if any step changes it.
