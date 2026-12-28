# KBD-01 · TypeScript live task

The third language of the [etalon](plan.md#the-etalon), chosen by the owner on 28 December 2026. It uses the same [conversion rules](KBD-01.md) and seven examples as [C#](KBD-01-CSharp.md) and [Python](KBD-01-Python.md). Only the implementation instructions and project commands differ.

| Item | Run settings |
| --- | --- |
| Starting point | The [empty package](../scripts/kbd-01/typescript): settings, a lock file and one metadata test. No conversion code or behavior tests |
| Scope | Synthetic inputs in one local task clone. No remote, push, merge to the source or release |
| Judges | The project commands, then private tests that another agent drafts from the request and the owner approves |
| Command | `pwsh -NoProfile -File ./scripts/Invoke-Kbd01.ps1 -Language typescript -Live -Review` |

## Project checks

```powershell
npm ci             # setup
npm run typecheck
npm test
```

## Result on Windows · 28 December 2026

The local controller took this task from the empty package to **Done**. Claude Code 2.1.327 (`claude-haiku-5-5`) drafted the private tests and wrote the code. Codex CLI 0.180.0-alpha.5.1, on its default model, reviewed it. Node was 24.14.0. No push or merge into the source took place.

| Record | Value |
| --- | --- |
| Project | `01a2ba1a-13b2-788a-b2f4-60eb20cd9b0b` |
| Private test draft | `01a2ba1a-13da-783a-8810-75953ef574f6`, second draft, 13 scripts, suite `646DA973845159FEDAFDDC7354AE36FCA0B07BF668F1A959A8C9FB2DED6B8ADC` |
| Task | `01a2ba1f-e503-708c-875b-29ad1df19c89` |
| Base | `a2e7679048d273add3dff36ded56e29c2ddf1f08` |
| First candidate | `bb1646747f00efd2a289fc39643dfa3b96c8f5b8`, passed checks and private tests, review asked for changes |
| Accepted candidate | `c91bc4714a8a7286e9dd57d7ffb1f2da687e2686`, passed checks, private tests and review |
| Factory verdict | `HoldoutsPassed`. Evidence SHA-256 `D9003F540B84875666739B209B1346A2AFC42623EC5130DFE2F333DBCDE53745` |
| Factory time | 697 seconds, without 178 seconds of waiting for answers |
| Claude usage, four runs | 1,179,340 input tokens including cache, 116,250 output tokens, estimated USD 0.0837. Actual subscription charges were not measured |
| Codex usage, two reviews | 110,852 input tokens, 557 output tokens. No estimate |

**The first draft of the private tests was wrong in two places.** One check expected the single word `Hello` to stay unchanged. Another expected a lone `/` to convert, although the Russian layout also types it. A correct converter would have failed both. The draft was rejected with those two points and the second draft was approved.

**The review found what 13 private scripts did not.** The first candidate passed a leading byte order mark in the input through to the output, and its own test required that. Codex blocked it because the request says the output has no BOM. The request also says to preserve the prefix, so the contract does not clearly settle this case. No public example covers it.

**Approvals.** The session that ran the task answered both questions on the owner's instruction to complete the build: it approved the second draft after reading every script, and the merge after reading the result. The merge needed approval because the request mentions dependencies. The commit changes no project file or dependency.

**Separate inspection.** A fresh clone of the accepted commit passed the type check and all 23 tests. Its CLI matched all 24 distinct pairs in the [public contract](KBD-01.md) byte for byte, with exit code 0 and empty stderr.

**Replay without a model.** There is no recorded replay for TypeScript yet. From the factory repository on the original machine, run the saved checkout.

```powershell
Push-Location ../KBD-01-TypeScript/candidate
try {
    git rev-parse HEAD  # compare with the accepted candidate above
    npm ci
    npm run typecheck
    npm test
} finally {
    Pop-Location
}
```

## Task sent to the factory

KBD-01 · Convert the last word between US English and Russian keyboard layouts

Implement a reusable TypeScript library in src and a thin Windows console entry point in src/cli.ts, invoked from the project root as node src/cli.ts. The package uses ES modules and Node 24 runs the TypeScript files directly: there is no build step, relative imports end in .ts and only erasable syntax is allowed. Add thorough automated library and end-to-end CLI tests under tests using node:test, including exact UTF-8 bytes. Keep all conversion logic in the library. Use only the Node.js standard library and the existing development dependencies. No desktop UI, hotkeys or changes to system keyboard settings.

Read UTF-8 stdin to EOF as one string. Convert only the last uninterrupted sequence of non-whitespace characters, including punctuation. Preserve the prefix, trailing whitespace, tabs and line endings exactly. Write only the resulting UTF-8 bytes to stdout with no BOM, prompts or extra newline. Empty or whitespace-only input stays unchanged. Never search backwards for another word when the last word contains no mapped characters.

Map each character independently from its original value to the same physical key with the same Shift state on the other standard Windows layout (US QWERTY and Russian ЙЦУКЕН). Include uppercase, lowercase, ё, punctuation and shifted symbols. Swap both directions even within one word. Leave unmapped characters unchanged. For punctuation with two possible mappings infer its source layout from the nearest English or Russian letter in the original last word. On a tie use the preceding letter. With no such letter preserve the ambiguous mark. A symbol with only one mapping still converts alone.

Examples (JSON string notation):
"Ghbdtn" -> "Привет"
"Hello Ghbdtn" -> "Hello Привет"
"Привет Руддщ" -> "Привет Hello"
"Hello\tGhbdtn/  \r\n" -> "Hello\tПривет.  \r\n"
"Gривет" -> "Пhbdtn"
"a.ф" -> "фюa"
"#" -> "№"

Work only in this clone, using synthetic data. Do not fetch code, change global settings, publish, push, or access other repositories. Keep the existing setup, typecheck and test commands working. Run npm run typecheck and npm test. Commit the implementation and tests on the current branch and leave a clean working tree.
