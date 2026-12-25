import { query } from '../../database/client';
import { loadConfig } from '../../config/env';
import { SupportedLanguage, UserRecord } from '../../shared/types';

export class UserRepository {
  async findByWhatsappId(whatsappUserId: string): Promise<UserRecord | null> {
    const res = await query<UserRecord>(
      `SELECT * FROM users WHERE whatsapp_user_id = $1`,
      [whatsappUserId]
    );
    return res.rows[0] ?? null;
  }

  async findById(userId: string): Promise<UserRecord | null> {
    const res = await query<UserRecord>(`SELECT * FROM users WHERE id = $1`, [userId]);
    return res.rows[0] ?? null;
  }

  async findOrCreateByWhatsappId(
    whatsappUserId: string,
    displayName?: string | null
  ): Promise<UserRecord> {
    const config = loadConfig();
    const res = await query<UserRecord>(
      `INSERT INTO users (whatsapp_user_id, display_name, timezone, preferred_language, last_inbound_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (whatsapp_user_id) DO UPDATE
       SET
         display_name = COALESCE(EXCLUDED.display_name, users.display_name),
         last_inbound_at = NOW(),
         updated_at = NOW()
       RETURNING *`,
      [
        whatsappUserId,
        displayName ?? null,
        config.DEFAULT_TIMEZONE,
        config.DEFAULT_LANGUAGE,
      ]
    );

    const user = res.rows[0];

    // Ensure preferences row exists
    await query(
      `INSERT INTO user_preferences (user_id, timezone, preferred_language)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO NOTHING`,
      [user.id, user.timezone, user.preferred_language]
    );

    return user;
  }

  async updateLocale(
    userId: string,
    params: { timezone?: string; preferredLanguage?: SupportedLanguage }
  ): Promise<UserRecord | null> {
    const fields: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (params.timezone) {
      fields.push(`timezone = $${idx++}`);
      values.push(params.timezone);
    }
    if (params.preferredLanguage) {
      fields.push(`preferred_language = $${idx++}`);
      values.push(params.preferredLanguage);
    }

    if (fields.length === 0) {
      return this.findById(userId);
    }

    values.push(userId);
    const res = await query<UserRecord>(
      `UPDATE users SET ${fields.join(', ')}, updated_at = NOW()
       WHERE id = $${idx} RETURNING *`,
      values
    );
    return res.rows[0] ?? null;
  }

  async touchLastInbound(userId: string, at: Date = new Date()): Promise<void> {
    await query(
      `UPDATE users SET last_inbound_at = $2, updated_at = NOW() WHERE id = $1`,
      [userId, at]
    );
  }
}
