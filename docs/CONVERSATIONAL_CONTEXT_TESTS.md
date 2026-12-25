# Conversational Context Tests

Recordar maintains conversational continuity using PostgreSQL `messages`, `reminders`, and `pending_actions` (survives restarts & worker crashes).

## Covered Multi-Turn Patterns (`data/*/contextual_conversations.jsonl`)

1. **Missing Time Follow-up**: *"Kal assignment submit karna"* → *"Kis time yaad dilau?"* → *"Subah 9 baje"* → schedules reminder.
2. **Missing Task Follow-up**: *"Kal 8 baje yaad dila dena"* → *"Kis baat ki yaad dilau?"* → *"Fees pay karni hai"* → schedules reminder.
3. **Correction**: *"Kal 8 baje gym"* → *"Nahi yaar 8 nahi 9 baje kar de"* → updates existing reminder instead of creating a duplicate.
4. **Reference Resolution**: *"Wahi assignment wala kal nahi parso shift kar de"*, *"Cancel the reminder I just created"*, *"Same time"*.
5. **Clarification Expiry**: Open `pending_actions` rows expire after TTL (60 minutes by default) so stale conversations never hijack unrelated new messages.
6. **Ambiguous Bulk vs Single Deletion**: `"Delete all reminders"` / `"All"` maps to `CLEAR_REMINDERS`, whereas vague single deletes ask which reminder.
7. **Persistent Alarm Ack**: While a `repeat_until_reply` reminder is actively nagging (`nag_attempts > 0`), replies matching `ack_keyword` or wake-up phrases (`good morning`, `gm`, `uth gaya`, `done`, `stop`, `band karo`) immediately cancel the queued BullMQ job and mark it completed.
