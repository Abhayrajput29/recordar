import { describe, expect, it, vi } from 'vitest';
import {
  dateRangeForScope,
  formatMoney,
  renderProgressBar,
} from '../../src/modules/expenses/expenses.types';
import { ExpenseService } from '../../src/modules/expenses/expenses.service';

vi.mock('../../src/database/audit', () => ({
  writeAuditLog: vi.fn().mockResolvedValue(undefined),
}));

describe('Expense Tracker', () => {
  it('formats INR and other currencies accurately', () => {
    expect(formatMoney(450, 'INR')).toBe('₹450');
    expect(formatMoney(12500, 'INR')).toBe('₹12,500');
    expect(formatMoney(1250.5, 'INR')).toBe('₹1,250.50');
    expect(formatMoney(19.99, 'USD')).toBe('$19.99');
  });

  it('computes timezone-accurate Asia/Kolkata date ranges', () => {
    const now = new Date('2026-12-27T00:30:00+05:30'); // 19:00Z prev day
    const today = dateRangeForScope('today', 'Asia/Kolkata', now);
    expect(today.start?.toISOString()).toBe('2026-12-26T18:30:00.000Z');
    expect(today.end?.toISOString()).toBe('2026-12-27T18:30:00.000Z');

    const month = dateRangeForScope('month', 'Asia/Kolkata', now);
    expect(month.start?.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(month.end?.toISOString()).toBe('2026-12-31T18:30:00.000Z');

    const all = dateRangeForScope('all', 'Asia/Kolkata', now);
    expect(all.start).toBeNull();
    expect(all.end).toBeNull();
  });

  it('renders bounded progress bars', () => {
    expect(renderProgressBar(0, 8)).toBe('░░░░░░░░');
    expect(renderProgressBar(0.5, 8)).toBe('████░░░░');
    expect(renderProgressBar(1.4, 8)).toBe('████████');
  });

  it('emits 80% warning and 100% exceeded budget alerts when logging expenses', async () => {
    const repo = {
      create: vi.fn().mockImplementation(async (input) => ({
        id: 'exp-1',
        user_id: input.userId,
        amount: input.amount,
        currency: input.currency,
        entry_type: input.entryType,
        category: input.category,
        description: input.description,
        merchant: input.merchant,
        payment_method: input.paymentMethod,
        spent_at: input.spentAt,
        source_message_id: input.sourceMessageId,
        created_at: new Date(),
        updated_at: new Date(),
      })),
      getBudgets: vi.fn().mockResolvedValue([
        { id: 'b1', user_id: 'u1', category: 'total', monthly_limit: 10000, currency: 'INR', created_at: new Date(), updated_at: new Date() },
        { id: 'b2', user_id: 'u1', category: 'food', monthly_limit: 2000, currency: 'INR', created_at: new Date(), updated_at: new Date() },
      ]),
      getSpentTotalInRange: vi.fn().mockImplementation(async ({ category }) => {
        if (category === 'food') return 2200; // 110%
        return 8500; // 85%
      }),
    };

    const service = new ExpenseService(repo as never);
    const result = await service.logEntry({
      userId: 'u1',
      timezone: 'Asia/Kolkata',
      amount: 450,
      category: 'food',
      description: 'Lunch',
      paymentMethod: 'upi',
    });

    expect(result.alerts).toHaveLength(2);
    expect(result.alerts.find((a) => a.category === 'total')?.level).toBe('warning');
    expect(result.alerts.find((a) => a.category === 'food')?.level).toBe('exceeded');

    const reply = service.formatLoggedReply(result);
    expect(reply).toContain('₹450');
    expect(reply).toContain('UPI');
    expect(reply).toContain('85%');
    expect(reply).toContain('Over food budget');
    expect(reply).toContain('110%');
  });

  it('formats monthly summary with category percentages and budget status', async () => {
    const repo = {
      getSummaryInRange: vi.fn().mockResolvedValue([
        { category: 'food', entry_type: 'expense', total: 3000, count: 6 },
        { category: 'transport', entry_type: 'expense', total: 1000, count: 4 },
        { category: 'freelance', entry_type: 'income', total: 10000, count: 1 },
      ]),
      getBudgets: vi.fn().mockResolvedValue([
        { id: 'b1', user_id: 'u1', category: 'total', monthly_limit: 5000, currency: 'INR', created_at: new Date(), updated_at: new Date() },
      ]),
    };

    const service = new ExpenseService(repo as never);
    const summary = await service.formatSummaryReply({
      userId: 'u1',
      timezone: 'Asia/Kolkata',
      scope: 'month',
    });

    expect(summary).toContain('₹4,000');
    expect(summary).toContain('₹10,000');
    expect(summary).toContain('Net: *₹6,000*');
    expect(summary).toContain('food*: ₹3,000 (75%)');
    expect(summary).toContain('80%');
  });

  it('deletes latest expense for "last" and searches for named expenses', async () => {
    const deleteLatest = vi.fn().mockResolvedValue({
      id: 'exp-last',
      amount: 80,
      currency: 'INR',
      description: 'Chai',
    });
    const deleteByQuery = vi.fn().mockResolvedValue({
      id: 'exp-lunch',
      amount: 450,
      currency: 'INR',
      description: 'Lunch',
    });

    const service = new ExpenseService({ deleteLatest, deleteByQuery } as never);
    const a = await service.deleteExpense({ userId: 'u1', searchQuery: 'last' });
    expect(deleteLatest).toHaveBeenCalledWith('u1');
    expect(a?.description).toBe('Chai');

    const b = await service.deleteExpense({ userId: 'u1', searchQuery: 'lunch' });
    expect(deleteByQuery).toHaveBeenCalledWith('u1', 'lunch');
    expect(b?.description).toBe('Lunch');
  });
});
