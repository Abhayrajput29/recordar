import { ReminderRecord, SupportedLanguage, UserPreferencesRecord } from '../../shared/types';
import { ReminderRepository } from '../reminders/reminder.repository';
import { formatFriendlyDateTime } from '../reminders/date-formatter';

export class ProactiveService {
  constructor(private readonly reminderRepo: ReminderRepository) {}

  findDuplicateReminder(
    existing: ReminderRecord[],
    newTitle: string
  ): ReminderRecord | null {
    const normalized = newTitle.toLowerCase().trim();
    if (!normalized) return null;

    for (const r of existing) {
      const ex = r.title.toLowerCase().trim();
      if (ex === normalized || ex.includes(normalized) || normalized.includes(ex)) {
        return r;
      }
    }
    return null;
  }

  buildConflictNote(
    conflicts: ReminderRecord[],
    newTitle: string,
    timezone: string,
    language: SupportedLanguage,
    prefs: Partial<UserPreferencesRecord>
  ): string | null {
    if (!prefs.proactive_suggestions_enabled || conflicts.length === 0) {
      return null;
    }

    const dup = this.findDuplicateReminder(conflicts, newTitle);
    if (dup) {
      const when = formatFriendlyDateTime(new Date(dup.due_at), timezone, language);
      return language === 'hi'
        ? `नोट: "${dup.title}" के लिए पहले से एक रिमाइंडर (${when}) है।`
        : language === 'hinglish'
        ? `Note: "${dup.title}" ke liye already ek reminder (${when}) set hai.`
        : `Note: You already have a similar reminder "${dup.title}" (${when}).`;
    }

    const other = conflicts[0];
    const when = formatFriendlyDateTime(new Date(other.due_at), timezone, language);
    return language === 'hi'
      ? `ध्यान दें: इसी समय के आसपास "${other.title}" (${when}) भी है।`
      : language === 'hinglish'
      ? `Heads up: Is time ke aas-paas "${other.title}" (${when}) bhi scheduled hai.`
      : `Heads up: You also have "${other.title}" around then (${when}).`;
  }

  async buildDailySummary(
    userId: string,
    timezone: string,
    language: SupportedLanguage
  ): Promise<string | null> {
    const today = await this.reminderRepo.listByScope(userId, timezone, 'today', 15);
    const overdue = await this.reminderRepo.listByScope(userId, timezone, 'overdue', 5);

    if (today.length === 0 && overdue.length === 0) {
      return null;
    }

    const lines: string[] = [];
    if (language === 'hi') {
      lines.push('आपका आज का रिमाइंडर सारांश:');
    } else if (language === 'hinglish') {
      lines.push('Aaj ke reminders ka quick summary:');
    } else {
      lines.push("Here's your daily reminder summary:");
    }

    today.forEach((r, idx) => {
      const when = formatFriendlyDateTime(new Date(r.due_at), timezone, language);
      lines.push(`${idx + 1}. ${r.title} — ${when}`);
    });

    if (overdue.length > 0) {
      lines.push('');
      lines.push(
        language === 'hi'
          ? `अधूरे/ओवरड्यू (${overdue.length}):`
          : language === 'hinglish'
          ? `Pending/Overdue (${overdue.length}):`
          : `Overdue (${overdue.length}):`
      );
      overdue.forEach((r) => {
        lines.push(`• ${r.title}`);
      });
    }

    return lines.join('\n');
  }

  async buildWeeklySummary(
    userId: string,
    timezone: string,
    language: SupportedLanguage
  ): Promise<string | null> {
    const upcoming = await this.reminderRepo.listByScope(userId, timezone, 'upcoming', 20);
    if (upcoming.length === 0) {
      return null;
    }

    const header =
      language === 'hi'
        ? 'आने वाले सप्ताह के रिमाइंडर्स:'
        : language === 'hinglish'
        ? 'Is week ke upcoming reminders:'
        : 'Your upcoming reminders for the week:';

    const lines = upcoming.slice(0, 10).map((r, i) => {
      const when = formatFriendlyDateTime(new Date(r.due_at), timezone, language);
      return `${i + 1}. ${r.title} — ${when}`;
    });

    return `${header}\n${lines.join('\n')}`;
  }
}
