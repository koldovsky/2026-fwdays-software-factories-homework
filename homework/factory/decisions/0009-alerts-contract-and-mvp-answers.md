# 0009: Alerts API contract and answers about the MVP

- **Date:** 2026-12-25
- **Decided by:** the human
- **Recorded by:** PO-agent

## Context

The human gave `Alerts_Statistic_MVP-1.docx` as the product intent. It left gaps in the data contract and in how the answers are calculated, so the PO-agent asked ten questions.

## Contract of the alerts API

Source: `https://kyiv.digital/open-api/air-alert/history`

| Point | What the human provided |
| --- | --- |
| Request | A request to this address returns the whole collection. There are no pages |
| Format | XML or JSON, depending on the request headers. Only the XML form was shown |
| `state` | 0: no alert. 1: alert started |
| `causes` | 0 to 4 of `missile`, `drone`, `ballistic`, `massive-drone`. "causes empty when the alert ends, as I see". A record with more than four causes still loads: see [decision 0014](0014-number-of-causes-in-a-record.md) |
| `created_at` | Start or end of the alert, depending on `state`, in Kyiv time ("Yes, Kyiv time") |

The human's sample, cut off after two records:

```xml
<root>
  <items>
    <item>
      <state>0</state>
      <causes/>
      <created_at>2026-12-23 17:49:00</created_at>
    </item>
    <item>
      <state>1</state>
      <causes>
        <item>drone</item>
      </causes>
      <created_at>2026-12-23 16:04:00</created_at>
    </item>
```

Not provided: the JSON form, the header that selects the format, and whether the records are always sorted. In the sample, the newest record comes first.

## Decisions

The numbers are those of the PO-agent's questions. "Recommended" and the letters stand for the text given here.

| No. | Topic | Decision | The human's words |
| --- | --- | --- | --- |
| 2 | Records that do not alternate | An alert runs from its first start record to the next end record. Causes from all its records are combined. An extra end record is ignored | "A" |
| 3 | Alerts that cross midnight | Total time per day is split at midnight, and both days are days with an alert. Where a single alert is measured (longest, average duration), it keeps its full duration and belongs to the day it started. Days are always in Kyiv time | "A" |
| 4 | Unfinished days and periods | Only complete days count, from the day after the first record to yesterday. Alerts that started within those days count once they have ended. Alert-free periods count only between two alerts. The user can pick only those complete days | "A, does not allow to select todays day" |
| 5 | Runner-ups | For questions 1 to 5 of the document, the runner-ups are the next best results in the whole history. For question 2 they are on three different days, each with its longest alert. There are always three results, and of equal results the later one comes first. If fewer than three exist, those are shown | First: "runner-ups are chosen in the same day as "winner", the next better/worth results dependent on task. Need more details and examples from you, not sure what did you meant". After the PO-agent's examples: "all answers as recommended. Working on the us approval" |
| 6 | Averages | Days without alerts count as 0 minutes in the average for a day of the week. Years are calendar years, and incomplete first and current years are marked. The change from the previous year is shown in minutes and percent | "recommended" |
| 7 | Comparing a date | The total alert time on that date is compared with the average total per day in each year | "B" |
| 8 | Statistics for a date | Number of alerts, total alert time, average and longest duration, and a list of alerts with start, end, duration and causes. An alert without causes shows "not specified". A day without alerts says so | "recommended" |
| 9 | Language and formats | English. Dates like "24 February 2024", 24-hour time, durations like "5 h 12 min" rounded to the nearest minute, percentages with one decimal | "recommneded" |
| 10 | Loading | The data is loaded once when the app opens, with a progress indicator. If that fails, the app shows an error with a "Retry" button and no answers. Reloading the page gets new data | "A" |

For question 7 the PO-agent had recommended another option, comparing the average duration of an alert. The human chose the total alert time.

## Consequences

- US-002 and US-007 to US-010 were written first. US-003 to US-006, for questions 1 to 5 of the document, followed after the answer about runner-ups.
- The contract does not cover the hour that is repeated when the clocks go back in October. `created_at` does not say which of the two hours it means. [Decision 0011](0011-unusual-records-in-the-history.md) settles this, and what happens with causes that are not in the contract.
- An answer that changes a decision here also changes the stories built on it, and they need a new approval.
