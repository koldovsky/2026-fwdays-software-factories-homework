# 0020: Changes between years: the sign, exact halves and a table without places

- **Date:** 2026-12-26
- **Decided by:** the human for point 1, with the words "Keep the sign"; the Architect-agent for the other points, for US-008
- **Status:** point 1 is a decision of the human. The other points are technical decisions, open to the human's review

## Context

US-008 shows how the average duration of an alert changed from the year before. The story says: 'A change has a sign: "+7 min (+10.0%)" or "-50 min (-41.7%)". No change is "0 min (0.0%)".' It does not say how to show a real change that is so small that it rounds to 0. The Architect-agent asked the human, with the example of 1 h 10 min 0 s and then 1 h 10 min 20 s, and two options:

- A: every real change keeps its sign, also in front of a 0: "+0 min (+0.5%)", and for 20 seconds less "-0 min (-0.5%)". "0 min (0.0%)" appears only when the two averages are exactly equal.
- B: a number that rounds to 0 has no sign: "0 min (+0.5%)" and "0 min (-0.5%)".

## Decision

1. **Every real change keeps its sign (A).** The question said that the answer would also apply to the differences in US-009, which has the same sentence.
2. **Exact halves.** A change is calculated from the sums and the numbers of the alerts, with one division at the end. The difference of two divided averages can miss an exact half by a tiny fraction and then round the wrong way.
3. **An average of 0 in the year before** has no percentage when this year's average is more than 0: only the minutes are shown. US-008 does not cover this case. US-009 says the same for its averages. It needs a year in which every alert ended in the second it began. If both averages are 0, there is no change, and the story's form "0 min (0.0%)" applies.
4. **The table without places.** The table of [decision 0016](0016-complete-days-and-rankings.md) becomes a component of its own, and a ranking adds the column "Place" to it. The years are in the order of time, so a place would be misleading, and the story names none.

## Alternatives not chosen

| Alternative | Why not |
| --- | --- |
| Give the ranking an option to hide its places | A list that is not a ranking would still be one by name |
| Round the averages first | The story says that the change is calculated before rounding |

## Consequences

- The change can differ by a minute from the difference of the two averages shown, because both are rounded on their own. In the real history on 26 December 2026, 2022 shows 1 h 8 min and 2023 shows 1 h 20 min, with a change of +13 min.
- US-009 can use the marks of the years, the signed change and the table.
