# Factory self-assessment: K4-01, average cost of USDT

Class of change: one pure calculation function (`k4/target/calculate.mjs`).

Scores: 0 = no mechanism, 1 = works partly, 2 = seen rejecting a control error, н/з = not applicable.

## 1. Intent
- 1.1 | 2 | k4/approval.json stores the SHA of the approved files. A changed task is refused: k4/evidence/approval-refusal.txt, test in k4/factory.test.mjs
- 1.2 | 1 | k4/control/cases.json covers the rules. Removing a check to prove a refusal was not tried.
- 1.3 | 0 |

## 2. Context
- 2.1 | 1 | k4/task-card.md and k4/target/task.md are in the repository. A run from a fresh clone worked (shown in the video). Removing a decision file to see a refusal was not tried.
- 2.2 | 1 | The building agent was given only k4/target (three files). It was limited by instruction, not by the operating system.
- 2.3 | 1 | k4/factory.mjs keeps reports and counts attempts from them. Interrupting and resuming was not tried.
- 2.4 | 1 | The building agent did not get the author's chat. The judge is a script, there is no model reviewer.

## 3. Control
- 3.1 | 2 | The agent's "done" does not set the status, k4/factory.mjs does. k4/evidence/2-same-code-v2-rejected.json
- 3.2 | 2 | A failed public example stops before the hidden group. k4/factory.test.mjs, broken-first-price in k4/evidence/demo.txt
- 3.3 | 1 | 2-attempt limit, STOP and the 3 s timeout are tested in k4/factory.test.mjs and k4/evidence/tests.txt. No money budget.

## 4. Verification
- 4.1 | 2 | Exact values are compared, no model grading. broken-simple-average is rejected in k4/evidence/demo.txt
- 4.2 | 1 | Hidden examples were kept out of the agent's folder. Nothing technically stops it from reading or changing them.
- 4.3 | 0 |
- 4.4 | 0 |
- 4.5 | 2 | A plain average of prices passes the public test and is rejected by hidden examples. k4/factory.test.mjs
- 4.6 | 1 | The agent can run k4/target/public.test.mjs without seeing hidden answers.
- 4.7 | 0 |

## 5. Trust
- 5.1 | 1 | Only invented data and no keys. "No network" is an instruction, not a block.
- 5.2 | 1 | Code under check is refused access to the hidden examples (ERR_ACCESS_DENIED, k4/factory.test.mjs). The building agent is not blocked, and there is no egress limit.
- 5.3 | 1 | Every verdict says WAIT_FOR_HUMAN. There is no release permission bound to a SHA.
- 5.4 | 0 |

## 6. Transparency
- 6.1 | 1 | k4/evidence/3-agent-v2-accepted.json has ID, time, maker, SHA and verdict. No role per stage.
- 6.2 | 1 | Reports carry task K4-01, contract and examples SHA. They do not link a diff or a review.
- 6.3 | 0 |
- 6.4 | 1 | Acceptance, rejections and check times are in k4/evidence. No rollbacks recorded.

## 7. Autonomy
- 7.1 | 0 |
- 7.2 | 0 |
- 7.3 | 0 |

## 8. People
- 8.1 | н/з | One student and one task at a time, so there is no review queue to limit.
- 8.2 | 0 |
- 8.3 | 1 | k4/task-card.md names limits and who approves and accepts. Not every limit has a mechanism.

## 9. Evolution
- 9.1 | 1 | The attempt-limit fix got a regression test, and the demo reruns fixed versions. Checker changes have no separate approval step.
- 9.2 | 2 | An unchecked trade type found in agent code became rules 8 and 9 and tests. k4/evidence/2-same-code-v2-rejected.json
- 9.3 | 0 |
- 9.4 | 0 |

**Decision.** Trusted now: the calculation passes the listed examples. Needs a human: approving rules, accepting a change, any use for a real tax declaration. Next experiment: block the building agent from the hidden examples technically, not only by instruction.
