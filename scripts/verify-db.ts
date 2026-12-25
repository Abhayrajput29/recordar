import 'dotenv/config';
import { query, closeDatabase } from '../src/database/client';
import { UserRepository } from '../src/modules/users/user.repository';
import { ReminderRepository } from '../src/modules/reminders/reminder.repository';
import { NotesRepository } from '../src/modules/notes/notes.repository';
import { MessageRepository } from '../src/modules/messaging/message.repository';
import { NotificationLogRepository } from '../src/modules/notifications/notification-log.repository';

async function verifyDatabase(): Promise<void> {
  const results: Array<{ check: string; status: 'PASS' | 'FAIL'; detail?: string }> = [];
  const check = (name: string, ok: boolean, detail?: string) => {
    results.push({ check: name, status: ok ? 'PASS' : 'FAIL', detail });
    if (!ok) throw new Error(`DB verification failed: ${name} (${detail ?? ''})`);
  };

  // 1. Verify all 9 expected tables exist
  const expectedTables = [
    'users',
    'user_preferences',
    'messages',
    'reminders',
    'notes',
    'notification_logs',
    'pending_actions',
    'whatsapp_templates',
    'audit_logs',
  ];
  const tblRes = await query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
  );
  const existing = new Set(tblRes.rows.map((r) => r.tablename));
  for (const t of expectedTables) {
    check(`table_exists:${t}`, existing.has(t));
  }

  // 2. Verify RLS enabled & deny_public_all policy present on all 9 tables
  const rlsRes = await query<{ relname: string; relrowsecurity: boolean }>(
    `SELECT c.relname, c.relrowsecurity
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`,
    [expectedTables]
  );
  const rlsMap = new Map(rlsRes.rows.map((r) => [r.relname, r.relrowsecurity]));
  const polRes = await query<{ tablename: string; policyname: string }>(
    `SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public'`
  );
  const polSet = new Set(polRes.rows.map((r) => `${r.tablename}:${r.policyname}`));

  for (const t of expectedTables) {
    check(`rls_enabled:${t}`, rlsMap.get(t) === true);
    check(`rls_policy:${t}`, polSet.has(`${t}:deny_public_all`));
  }

  // 3. Cross-user isolation, Reminder CRUD, Notes FTS, Dedupe, Retry Reclamation
  const userRepo = new UserRepository();
  const remRepo = new ReminderRepository();
  const noteRepo = new NotesRepository();
  const msgRepo = new MessageRepository();
  const logRepo = new NotificationLogRepository();

  const u1 = await userRepo.findOrCreateByWhatsappId('910000000001', 'Verify User A');
  const u2 = await userRepo.findOrCreateByWhatsappId('910000000002', 'Verify User B');

  const remA = await remRepo.create({
    userId: u1.id,
    title: 'Submit assignment',
    dueAt: new Date(Date.now() + 3600_000),
    timezone: 'Asia/Kolkata',
  });
  check('reminder_create', Boolean(remA.id));
  check('cross_user_reminder_read_blocked', (await remRepo.findByIdForUser(remA.id, u2.id)) === null);
  check(
    'cross_user_reminder_update_blocked',
    (await remRepo.update(remA.id, u2.id, { title: 'Hacked' })) === null
  );

  const noteA = await noteRepo.create({
    userId: u1.id,
    title: 'Project Name',
    content: 'My project is called CodeBloom',
    category: 'college',
    tags: ['project'],
  });
  const searchA = await noteRepo.search(u1.id, 'CodeBloom');
  const searchB = await noteRepo.search(u2.id, 'CodeBloom');
  check('note_fts_owner_found', searchA.length === 1 && searchA[0].id === noteA.id);
  check('cross_user_note_search_blocked', searchB.length === 0);

  // Message deduplication
  const m1 = await msgRepo.insertIdempotent({
    userId: u1.id,
    whatsappMessageId: 'wamid.verify.dup1',
    direction: 'inbound',
    messageType: 'text',
    originalContent: 'hello',
    processingStatus: 'processing',
  });
  const m2 = await msgRepo.insertIdempotent({
    userId: u1.id,
    whatsappMessageId: 'wamid.verify.dup1',
    direction: 'inbound',
    messageType: 'text',
    originalContent: 'hello',
  });
  check('message_deduplication', m1.inserted === true && m2.inserted === false);

  // Stuck processing query
  await msgRepo.updateProcessingStatus(m1.record.id, 'processing');
  await query(
    `UPDATE messages SET processing_started_at = NOW() - INTERVAL '10 minutes' WHERE id = $1`,
    [m1.record.id]
  );
  const stuck = await msgRepo.findStuckProcessingMessages(5, 3);
  check('stuck_processing_detection', stuck.some((r) => r.id === m1.record.id));

  // Notification retry reclamation
  const key = `verify-key-${Date.now()}`;
  const slot1 = await logRepo.claimIdempotencySlot({
    userId: u1.id,
    reminderId: remA.id,
    kind: 'due',
    idempotencyKey: key,
    deliveryMode: 'freeform',
  });
  check('notif_initial_claim', slot1.claimed === true);
  await logRepo.markFailed(slot1.log!.id, 'Simulated timeout');
  const slot2 = await logRepo.claimIdempotencySlot({
    userId: u1.id,
    reminderId: remA.id,
    kind: 'due',
    idempotencyKey: key,
    deliveryMode: 'freeform',
  });
  check('notif_retry_reclaim_after_fail', slot2.claimed === true);
  await logRepo.markSent(slot2.log!.id, 'wamid.verify.sent1', 'freeform');
  const slot3 = await logRepo.claimIdempotencySlot({
    userId: u1.id,
    reminderId: remA.id,
    kind: 'due',
    idempotencyKey: key,
    deliveryMode: 'freeform',
  });
  check('notif_duplicate_blocked_after_sent', slot3.claimed === false);

  // Cleanup test users (cascades to all test rows)
  await query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[u1.id, u2.id]]);

  console.log(JSON.stringify({ totalChecks: results.length, passed: results.filter((r) => r.status === 'PASS').length, results }, null, 2));
}

verifyDatabase()
  .then(() => closeDatabase())
  .catch(async (err) => {
    console.error(err);
    await closeDatabase();
    process.exit(1);
  });
