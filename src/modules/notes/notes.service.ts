import { NoteRecord } from '../../shared/types';
import { NotesRepository } from './notes.repository';
import { writeAuditLog } from '../../database/audit';

export class NotesService {
  constructor(private readonly notesRepo: NotesRepository) {}

  async saveNote(params: {
    userId: string;
    title: string;
    content: string;
    category?: string;
    tags?: string[];
    sourceMessageId?: string | null;
  }): Promise<NoteRecord> {
    const note = await this.notesRepo.create(params);
    await writeAuditLog({
      userId: params.userId,
      action: 'note.create',
      resourceType: 'note',
      resourceId: note.id,
    });
    return note;
  }

  async searchNotes(userId: string, queryText: string): Promise<NoteRecord[]> {
    return this.notesRepo.search(userId, queryText, 10);
  }

  async listNotes(userId: string): Promise<NoteRecord[]> {
    return this.notesRepo.listByUser(userId, 20);
  }

  async updateNote(
    noteId: string,
    userId: string,
    updates: { title?: string; content?: string; category?: string; tags?: string[] }
  ): Promise<NoteRecord | null> {
    return this.notesRepo.update(noteId, userId, updates);
  }

  async deleteNote(noteId: string, userId: string): Promise<boolean> {
    const deleted = await this.notesRepo.deleteById(noteId, userId);
    if (deleted) {
      await writeAuditLog({
        userId,
        action: 'note.delete',
        resourceType: 'note',
        resourceId: noteId,
      });
    }
    return deleted;
  }

  async clearAllNotes(userId: string): Promise<number> {
    const count = await this.notesRepo.clearAllByUser(userId);
    await writeAuditLog({
      userId,
      action: 'note.clear_all',
      resourceType: 'note',
      metadata: { deletedCount: count },
    });
    return count;
  }
}
