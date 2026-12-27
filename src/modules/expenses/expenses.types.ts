import { DateTime } from 'luxon';

export const EXPENSE_CATEGORIES = [
  'food',
  'groceries',
  'transport',
  'shopping',
  'bills',
  'health',
  'education',
  'entertainment',
  'travel',
  'rent',
  'salary',
  'freelance',
  'other',
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const BUDGET_CATEGORIES = [
  'total',
  'food',
  'groceries',
  'transport',
  'shopping',
  'bills',
  'health',
  'education',
  'entertainment',
  'travel',
  'rent',
  'other',
] as const;

export type BudgetCategory = (typeof BUDGET_CATEGORIES)[number];

export const PAYMENT_METHODS = [
  'upi',
  'cash',
  'card',
  'netbanking',
  'wallet',
  'other',
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const EXPENSE_SCOPES = [
  'today',
  'yesterday',
  'week',
  'month',
  'last_month',
  'all',
] as const;

export type ExpenseScope = (typeof EXPENSE_SCOPES)[number];

export type EntryType = 'expense' | 'income';

export interface ExpenseRecord {
  id: string;
  user_id: string;
  amount: number;
  currency: string;
  entry_type: EntryType;
  category: ExpenseCategory;
  description: string;
  merchant: string | null;
  payment_method: PaymentMethod | null;
  spent_at: Date;
  source_message_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface ExpenseBudgetRecord {
  id: string;
  user_id: string;
  category: BudgetCategory;
  monthly_limit: number;
  currency: string;
  created_at: Date;
  updated_at: Date;
}

export interface CategorySummaryRow {
  category: ExpenseCategory;
  entry_type: EntryType;
  total: number;
  count: number;
}

export function expenseCategoryEmoji(category: ExpenseCategory | BudgetCategory): string {
  switch (category) {
    case 'food':
      return '🍽️';
    case 'groceries':
      return '🛒';
    case 'transport':
      return '🚕';
    case 'shopping':
      return '🛍️';
    case 'bills':
      return '💡';
    case 'health':
      return '💊';
    case 'education':
      return '📚';
    case 'entertainment':
      return '🎬';
    case 'travel':
      return '✈️';
    case 'rent':
      return '🏠';
    case 'salary':
      return '💰';
    case 'freelance':
      return '💻';
    case 'total':
      return '📊';
    default:
      return '💸';
  }
}

export function formatMoney(amount: number, currency = 'INR'): string {
  const code = currency.toUpperCase();
  const isWhole = Math.abs(amount - Math.round(amount)) < 0.005;
  const locale = code === 'INR' ? 'en-IN' : 'en-US';
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);

  if (code === 'INR') return `₹${formatted}`;
  if (code === 'USD') return `$${formatted}`;
  if (code === 'EUR') return `€${formatted}`;
  if (code === 'GBP') return `£${formatted}`;
  return `${code} ${formatted}`;
}

export function scopeLabel(scope: ExpenseScope): string {
  switch (scope) {
    case 'today':
      return 'Today';
    case 'yesterday':
      return 'Yesterday';
    case 'week':
      return 'This Week';
    case 'month':
      return 'This Month';
    case 'last_month':
      return 'Last Month';
    case 'all':
      return 'All Time';
  }
}

/**
 * Computes timezone-accurate [start, end) bounds for reporting scopes.
 * Returns nulls for 'all'.
 */
export function dateRangeForScope(
  scope: ExpenseScope,
  timezone: string,
  now: Date = new Date()
): { start: Date | null; end: Date | null } {
  const z = DateTime.fromJSDate(now).setZone(timezone);
  switch (scope) {
    case 'today':
      return {
        start: z.startOf('day').toJSDate(),
        end: z.plus({ days: 1 }).startOf('day').toJSDate(),
      };
    case 'yesterday': {
      const y = z.minus({ days: 1 });
      return {
        start: y.startOf('day').toJSDate(),
        end: z.startOf('day').toJSDate(),
      };
    }
    case 'week': {
      // Monday-start week (standard in India)
      const start = z.startOf('week').toJSDate();
      const end = z.plus({ weeks: 1 }).startOf('week').toJSDate();
      return { start, end };
    }
    case 'month':
      return {
        start: z.startOf('month').toJSDate(),
        end: z.plus({ months: 1 }).startOf('month').toJSDate(),
      };
    case 'last_month': {
      const lm = z.minus({ months: 1 });
      return {
        start: lm.startOf('month').toJSDate(),
        end: z.startOf('month').toJSDate(),
      };
    }
    case 'all':
      return { start: null, end: null };
  }
}

export function renderProgressBar(ratio: number, width = 8): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = Math.round(clamped * width);
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
}
