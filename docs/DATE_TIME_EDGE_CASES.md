# Date & Time Edge Cases Policy

**Default Timezone:** `Asia/Kolkata` (`+05:30`) — never assumes host machine timezone.

## Authoritative Resolution Policy

| Expression | Policy |
| --- | --- |
| `aaj` / today | Current local date in user's timezone |
| `kal` / tomorrow | Next calendar day (except late-night 00:00–04:59 rule below) |
| `parso` | +2 days |
| `narso` | +3 days |
| `is Sunday` / `this Friday` | Upcoming occurrence within current week (next occurrence if today already passed) |
| `next Monday` / `next Friday` | Next week's occurrence (clarify if ambiguous near week boundary) |
| `sawa X` | `X:15` |
| `saade X` | `X:30` |
| `paune X` | `(X - 1):45` |
| `morning` / `subah` / `evening` / `shaam` without hour | Use configured user preference hour if set; otherwise **clarify** |
| Bare hour (`at 8`, `kal 7 baje`) | **Clarify AM/PM** |
| Late-night `kal subah` (00:00–04:59 IST) | **Clarify** whether user means this coming morning (today's date) or tomorrow's date |
| Invalid date/time (`31 Feb`, `25:90`) | Reject / `CLARIFICATION_REQUIRED` |
| Past one-time timestamp (>2 min ago) | Blocked by runtime guard; ask confirmation |
| Contradictory date (`Tomorrow, Friday` when not Friday) | `CLARIFICATION_REQUIRED` |

## Covered Calendar Boundaries

Tested deterministically in `tests/unit/date-boundaries.test.ts` and `data/evaluation/date_time_edge_cases.jsonl`:
- Month boundary (`2026-11-30 → 2026-12-01`)
- Year boundary (`2026-12-31 → 2027-01-01`)
- Leap year (`2028-02-28 → 2028-02-29` and `2024-02-29 → 2028-02-29` yearly recurrence)
- DST spring-forward preservation (`America/New_York`, 9:00 AM wall-clock kept)
- Invalid timezone graceful fallback
