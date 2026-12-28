# Ticket Matcher Specification

## Purpose

The ticket matcher finds a similar, already resolved support ticket for a new customer message.
It compares the words of the message with the words of each ticket title, after expanding short codes with a glossary.
It returns the id of the best match, or null when nothing is similar enough.

## Contract

The program reads ONE JSON object from stdin:

```json
{"message": "...", "glossary": {"BIL": "billing app"}, "tickets": [{"id": "T-1", "title": "...", "status": "resolved"}]}
```

It prints ONE JSON object to stdout:

```json
{"ticket_id": "T-1"}
```

or, when there is no match:

```json
{"ticket_id": null}
```

## Requirements

### Requirement: R1 Only resolved tickets

Only tickets whose status is exactly "resolved" can be returned. Tickets with any other status are ignored, even if they match better.

#### Scenario: R1.1 Unresolved ticket is skipped

- GIVEN message "cannot upload photo", an empty glossary, and tickets
  T-1 (status "open", title "Upload photo cannot work") and T-2 (status "resolved", title "Photo upload error")
- WHEN the program runs
- THEN it prints {"ticket_id": "T-2"}, because T-1 is not resolved even though it shares more words

### Requirement: R2 Normalize the text

Both the message and every ticket title are normalized in this order:

1. Lowercase the text.
2. Split it into words on anything that is not a letter or a digit.
3. Replace each word that is a glossary key (compared case-insensitively) with the words of the glossary value.
4. Drop these stop words: the a an is are in on of to for and not my it with.

#### Scenario: R2.1 Glossary key is expanded

- GIVEN message "BIL login fails", glossary {"BIL": "billing app"}, and one ticket
  T-1 (status "resolved", title "Billing app login error")
- WHEN the program runs
- THEN it prints {"ticket_id": "T-1"}, because "BIL" becomes "billing app" and the shared words are "billing", "app" and "login" (score 3)

#### Scenario: R2.2 Stop words do not count

- GIVEN message "my printer is not working", an empty glossary, and one ticket
  T-1 (status "resolved", title "The printer is not on")
- WHEN the program runs
- THEN it prints {"ticket_id": null}, because after dropping stop words the only shared word is "printer" (score 1)

### Requirement: R3 Score and threshold

The score of a ticket is the number of DISTINCT words shared by the normalized message and the normalized title. The program returns the ticket with the highest score if that score is at least 2, otherwise null.

#### Scenario: R3.1 Highest score wins

- GIVEN message "password reset email missing", an empty glossary, and tickets
  T-1 (status "resolved", title "Password reset help") and T-2 (status "resolved", title "Reset password email")
- WHEN the program runs
- THEN it prints {"ticket_id": "T-2"}, because T-2 scores 3 ("password", "reset", "email") and T-1 scores 2

#### Scenario: R3.2 Repeated words count once, so no match

- GIVEN message "crash crash on startup", an empty glossary, and one ticket
  T-1 (status "resolved", title "Crash report")
- WHEN the program runs
- THEN it prints {"ticket_id": null}, because the only shared word is "crash", which counts once (score 1, below the threshold of 2)

### Requirement: R4 Tie goes to the first ticket

When several tickets have the same highest score (at least 2), the one that comes first in the "tickets" list is returned.

#### Scenario: R4.1 Tie

- GIVEN message "wifi keeps dropping", an empty glossary, and tickets in this order
  T-9 (status "resolved", title "Wifi dropping often") and T-2 (status "resolved", title "Dropping wifi again")
- WHEN the program runs
- THEN it prints {"ticket_id": "T-9"}, because both score 2 and T-9 is first in the list

## Out of scope

- Fuzzy matching, typo correction, stemming (for example "fails" and "failed" are different words).
- Languages other than English.
- Connecting to any real ticket system or network service.
- Ranking by ticket age, priority, or any field other than status and title.
- Validating the input JSON beyond the shape shown in the contract.
