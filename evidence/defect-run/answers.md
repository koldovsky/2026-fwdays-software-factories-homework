## Earlier round 1

Questions:
1. Should stripping also apply when an existing name is edited (write), or only on create?
2. A name of only spaces would become empty and name is required; should it be rejected with an error?
3. Should stripping happen before the uniqueness check, so ' Email ' becomes a duplicate of the shipped Email (utm_medium_email) and gets the counter 'Email [2]'?
4. Should utm.campaign, utm.tag and utm.stage also strip, or only medium and source?

Answers:
stripping should also apply when an existing name is edited. a name of only spaces should be rejected. stripping should happen before the uniqueness check. strip only medium and source.

