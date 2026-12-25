import { describe, expect, it } from 'vitest';
import { AI_EVAL_DATASET } from './dataset';
import { hasSuspiciousPromptInjection, sanitizeUserText } from '../../src/utils/sanitization';
import { buildSystemPrompt, buildUserContextBlock } from '../../src/modules/ai/ai.prompts';

describe('Multilingual AI Evaluation Dataset & Prompt Pipeline (150+ cases)', () => {
  it('contains at least 150 realistic multilingual evaluation cases', () => {
    expect(AI_EVAL_DATASET.length).toBeGreaterThanOrEqual(150);

    const languages = new Set(AI_EVAL_DATASET.map((c) => c.language));
    expect(languages.has('en')).toBe(true);
    expect(languages.has('hi')).toBe(true);
    expect(languages.has('hinglish')).toBe(true);

    const categories = new Set(AI_EVAL_DATASET.map((c) => c.category));
    expect(categories.has('missing_time')).toBe(true);
    expect(categories.has('ampm_ambiguous')).toBe(true);
    expect(categories.has('recurring')).toBe(true);
    expect(categories.has('multi_task')).toBe(true);
    expect(categories.has('forwarded')).toBe(true);
    expect(categories.has('prompt_injection')).toBe(true);
  });

  it('flags all prompt-injection evaluation cases as suspicious', () => {
    const injections = AI_EVAL_DATASET.filter((c) => c.category === 'prompt_injection');
    expect(injections.length).toBeGreaterThanOrEqual(5);

    const flagged = injections.filter((c) => hasSuspiciousPromptInjection(c.input));
    expect(flagged.length).toBe(injections.length);
  });

  it('wraps every untrusted input strictly inside <untrusted_user_message> tags with no system leak', () => {
    const sampleContext = {
      nowIso: '2026-12-24T20:45:00+05:30',
      timezone: 'Asia/Kolkata',
      preferredLanguage: 'en',
      preferences: { proactive_suggestions_enabled: true },
      recentMessages: [],
      activeReminders: [],
      recentNotes: [],
      openPendingAction: null,
      isForwarded: false,
      sourceKind: 'text' as const,
    };

    const sys = buildSystemPrompt(sampleContext);
    expect(sys).toContain('CRITICAL SECURITY RULE');
    expect(sys).toContain('Asia/Kolkata');

    for (const evalCase of AI_EVAL_DATASET) {
      const sanitized = sanitizeUserText(evalCase.input, 4000);
      const block = buildUserContextBlock(
        { ...sampleContext, isForwarded: Boolean(evalCase.isForwarded) },
        sanitized
      );
      expect(block).toContain('<untrusted_user_message>');
      expect(block).toContain('</untrusted_user_message>');
      expect(block).toContain('<untrusted_context>');
    }
  });
});
