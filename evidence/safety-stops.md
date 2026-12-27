# Safety stops

Each case ran in a throwaway clone. Exit code 2 means no verdict, 1 means rejected.

### A STOP file exists

```
> factory check
NOT_EARNED: STOP file found.
exit code: 2
```

### The task card changed after approval

```
> factory check
NOT_EARNED: The task card changed after approval. A human must approve it again.
exit code: 2
```

### A hidden test was edited

```
> factory check
NOT_EARNED: Protected files have uncommitted changes:
M tests/acceptance/cases.json
exit code: 2
```

### The product project file changed

```
> factory check --source ../badproj --label badproj
SUB-01 | product 0f4f5aa57b56 | checker ac0686d66dc8
  [FAIL] scope: Not allowed: Subs.csproj
REJECTED | release: Waiting for a human
Report: runs/20261227-213645-badproj/report.json
exit code: 1
```

### The only test for rule R4 was removed and committed

```
> factory check
NOT_EARNED: Rules without an acceptance test: R4.
exit code: 2
```
