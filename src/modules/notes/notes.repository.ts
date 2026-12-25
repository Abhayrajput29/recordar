import { query } from '../../database/client';
import { NoteRecord } from '../../shared/types';

export interface CreateNoteInput {
  userId: string;
  title: string;
  content: string;
  category?: string;
  tags?: string[];
  sourceMessageId?: string | null;
}

export class NotesRepository {
  async create(input: CreateNoteInput): Promise<NoteRecord> {
    const res = await query<NoteRecord>(
      `INSERT INTO notes (user_id, title, content, category, tags, source_message_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        input.userId,
        input.title,
        input.content,
        input.category ?? 'general',
        input.tags ?? [],
        input.sourceMessageId ?? null,
      ]
    );
    return res.rows[0];
  }

  async listByUser(userId: string, limit = 20): Promise<NoteRecord[]> {
    const res = await query<NoteRecord>(
      `SELECT * FROM notes
       WHERE user_id = $1
       ORDER BY updated_at DESC
       LIMIT $2`,
      [userId, limit]
    );
    return res.rows;
  }

  /**
   * Hybrid PostgreSQL search: full-text ranking + ILIKE fallback for multilingual/partial queries.
   */
  async search(userId: string, searchQuery: string, limit = 10): Promise<NoteRecord[]> {
    const cleaned = searchQuery.trim();
    if (!cleaned) {
      return this.listByUser(userId, limit);
    }

    const res = await query<NoteRecord>(
      `SELECT *,
         ts_rank(search_vector, plainto_tsquery('simple', $2)) AS rank
       FROM notes
       WHERE user_id = $1
         AND (
           search_vector @@ plainto_tsquery('simple', $2)
           OR title ILIKE $3
           OR content ILIKE $3
           OR category ILIKE $3
           OR $4 = ANY(tags)
         )
       ORDER BY rank DESC, updated_at DESC
       LIMIT $5`,
      [userId, cleaned, `%${cleaned}%`, cleaned.toLowerCase(), limit]
    );
    return res.rows;
  }

  async update(
    noteId: string,
    userId: string,
    updates: { title?: string; content?: string; category?: string; tags?: string[] }
  ): Promise<NoteRecord | null> {
    const sets: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (updates.title !== undefined) {
      sets.push(`title = $${idx++}`);
      values.push(updates.title);
    }
    if (updates.content !== undefined) {
      sets.push(`content = $${idx++}`);
      values.push(updates.content);
    }
    if (updates.category !== undefined) {
      sets.push(`category = $${idx++}`);
      values.push(updates.category);
    }
    if (updates.tags !== undefined) {
      sets.push(`tags = $${idx++}`);
      values.push(updates.tags);
    }
    if (sets.length === 0) {
      return null;
    }

    values.push(noteId, userId);
    const res = await query<NoteRecord>(
      `UPDATE notes
       SET ${sets.join(', ')}, updated_at = NOW()
       WHERE id = $${idx++} AND user_id = $${idx}
       RETURNING *`,
      values
    );
    return res.rows[0] ?? null;
  }

  async deleteById(noteId: string, userId: string): Promise<boolean> {
    const res = await query(
      `DELETE FROM notes WHERE id = $1 AND user_id = $2`,
      [noteId, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async clearAllByUser(userId: string): Promise<number> {
    const res = await query(`DELETE FROM notes WHERE user_id = $1`, [userId]);
    return res.rowCount ?? 0;
  }
}
