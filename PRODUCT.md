# Factory Control Room

## Platform
Web, served by the local ASP.NET Core controller. The first operator runs it directly on Windows. The factory also supports Linux.

## Users and purpose
One project owner registers trusted Git projects, submits tasks and decides whether to approve a specific result. The factory continues to work while the browser is closed. The owner returns to find pending decisions, inspect evidence and stop or resume work.

## Operating context and constraints
The [plan](docs/plan.md#steps) sets the scope. Runs may cost money and commands run as the local user. Separate public work from private draft inspection. Keep review tied to the checked commit. Distinguish a local integration from delivery. Show incomplete costs honestly.

## Reference and accessibility
Use the [Factory Control Room](docs/course.md#4-choose-a-reference-deliberately) monitor and decision workspace as references. Use keyboard-accessible controls, visible focus, readable diffs and text for every status. Support narrow browser windows and reduced motion.
