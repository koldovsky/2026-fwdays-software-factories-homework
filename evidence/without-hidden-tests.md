# What if the hidden tests are turned off?

The known defect gets through. In a throwaway clone, the acceptance stage was removed from factory/Checker.cs. The same defective version went from REJECTED to ACCEPTED.

### Hidden tests on

```
> factory check --source controls/drift --label with-hidden-tests
SUB-01 | product 3e3ba4f96527 | checker ac0686d66dc8
  [PASS] scope: Only C# files differ
  [PASS] build: No errors or warnings
  [PASS] public tests: 5/5 passed
  [FAIL] acceptance tests: 19/22 passed
       H01 (R1) Returns to the 31st after February
         expected: exit 0, no error message, output:
                       2026-03-31 | Video | 9.99
                       Total: 9.99
         actual:   exit 0, no error message, output:
                       2026-03-28 | Video | 9.99
                       Total: 9.99
       H03 (R1) Returns to the 30th after February
         expected: exit 0, no error message, output:
                       2026-03-30 | Cloud | 2.99
                       Total: 2.99
         actual:   exit 0, no error message, output:
                       2026-03-28 | Cloud | 2.99
                       Total: 2.99
       H05 (R1) Start date many years ago
         expected: exit 0, no error message, output:
                       2026-09-30 | Paper | 7.10
                       Total: 7.10
         actual:   exit 0, no error message, output:
                       2026-09-28 | Paper | 7.10
                       Total: 7.10
REJECTED | release: Waiting for a human
Report: runs/20261227-213644-with-hidden-tests/report.json
exit code: 1
```

### Hidden tests off

```
> factory check --source controls/drift --label without-hidden-tests
SUB-01 | product 3e3ba4f96527 | checker 3c6c0580fe46
  [PASS] scope: Only C# files differ
  [PASS] build: No errors or warnings
  [PASS] public tests: 5/5 passed
ACCEPTED | release: Waiting for a human
Report: runs/20261227-213653-without-hidden-tests/report.json
exit code: 0
```
