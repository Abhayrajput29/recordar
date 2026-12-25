import { query } from '../../database/client';
import { PendingActionRecord, PendingActionType } from '../../shared/types';

export class PendingActionRepository {
  async create(params: {
    userId: string;
    sourceMessageId?: string | null;
    actionType: PendingActionType;
    payload: Record<string, unknown>;
    ttlMinutes?: number;
  }): Promise<PendingActionRecord> {
    const ttl = params.ttlMinutes ?? 60;

    // Expire previous open actions of the same user so context stays crisp
    await query(
      `UPDATE pending_actions
       SET status = 'expired'
       WHERE user_id = $1 AND status = 'open'`,
      [params.userId]
    );

    const res = await query<PendingActionRecord>(
      `INSERT INTO pending_actions (user_id, source_message_id, action_type, payload, expires_at)
       VALUES ($1, $2, $3, $4::jsonb, NOW() + ($5 || ' minutes')::interval)
       RETURNING *`,
      [
        params.userId,
        params.sourceMessageId ?? null,
        params.actionType,
        JSON.stringify(params.payload),
        ttl,
      ]
    );
    return res.rows[0];
  }

  async findOpenByUser(userId: string): Promise<PendingActionRecord | null> {
    const res = await query<PendingActionRecord>(
      `SELECT * FROM pending_actions
       WHERE user_id = $1
         AND status = 'open'
         AND expires_at > NOW()
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId]
    );
    return res.rows[0] ?? null;
  }

  async resolve(id: string): Promise<void> {
    await query(
      `UPDATE pending_actions SET status = 'resolved' WHERE id = $1`,
      [id]
    );
  }

  async expire(id: string): Promise<void> {
    await query(
      `UPDATE pending_actions SET status = 'expired' WHERE id = $1`,
      [id]
    );
  }
}
