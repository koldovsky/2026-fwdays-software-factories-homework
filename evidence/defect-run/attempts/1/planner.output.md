The review asks me to stop trimming Source names and keep them exactly as typed, but the approved specification requires Source names to be trimmed, so I have not written a plan. Five requirements in the specification cover Sources: R-2 and R-4 trim the name on create and on write, R-6 and the Source half of R-7 reject a name that is only spaces, and R-9 trims before the duplicate-name counter. Its Scope section also names `utm.source` explicitly. Following the review means breaking all five, and the specification needs to change before a plan can. If Sources are dropped from it, the plan becomes: remove the `create` and `write` changes in `addons/utm/models/utm_source.py` and keep the Medium changes.

```yaml
spec_conflict: [R-2, R-4, R-6, R-7, R-9]
```