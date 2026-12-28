---
name: dotnet
description: How to find, restore, format, build and test .NET projects in the factory sandbox, with the same commands as the factory's deterministic checks.
---
# .NET stack pack

The sandbox has the .NET 10 SDK, and the .NET runtimes 8.0, 9.0 and 10.0, so tests can run on each of these target frameworks.

## Find the projects

- List the projects: `git ls-files '*.csproj' '*.fsproj' '*.vbproj'`.
- The project of a file is the nearest folder above the file that holds a project file.
- A test project references a test framework package: `xunit`, `NUnit` or `MSTest`, and usually `Microsoft.NET.Test.Sdk`. Read the project file and `Directory.Build.props` to find which one. Do not guess.
- Work on single projects, not on the whole solution. A large solution can take a long time to build, and some of its projects may not build in the sandbox.

## The test policy

The factory measures tests in one way, and its first check, **conformance**, holds every test project to it:

- In VSTest mode (the default): the test framework is xUnit (`xunit` or `xunit.v3`), and the project references `Microsoft.NET.Test.Sdk`, `xunit.runner.visualstudio` and `coverlet.collector`.
- When `global.json` has `"test": { "runner": "Microsoft.Testing.Platform" }`: the framework is `xunit.v3`, and the project references `coverlet.MTP`.

A reference inherited from `Directory.Build.props` counts. When you add a test project, give it these packages the way the other test projects get them. Never remove one of them.

## The checks, in the order the orchestrator runs them

Run them on each project that you changed, and on each project that references it. Run them from `/workspace`.

0. **Conformance:** the test policy above. It reads only the project files, so it needs no command.
1. **Restore:** `dotnet restore <project>`
2. **Format and analyzers:** `dotnet format <project> --verify-no-changes --no-restore --include <changed files>`
   - To fix the format: run the same command without `--verify-no-changes`.
   - The check counts findings only on the lines that you changed. Do not reformat other lines.
3. **Secret scan:** gitleaks reads your commits. Do not put secrets, tokens or keys in any file.
4. **Build:** `dotnet build <project> --no-restore`
   - Many repositories set `TreatWarningsAsErrors`. Then a new warning breaks the build. Fix the warning; do not suppress it.
5. **Test:** `dotnet test <test project> --no-build`
   - To run only some tests: `--filter "FullyQualifiedName~<class or method name>"`.
   - A test project with several target frameworks runs its tests once for each framework.

## Rules for .NET code

- Follow the `.editorconfig` and the code style of the files around your change.
- Keep `Nullable` correct: no `!` to hide a possible null without a reason.
- Pass a `CancellationToken` on to every call that takes one.
- For a public API change, update its documentation comments. If the repository has an API approval file, the change must match it.
