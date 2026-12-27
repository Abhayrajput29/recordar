import { query } from '../../database/client';
import {
  BudgetCategory,
  CategorySummaryRow,
  EntryType,
  ExpenseBudgetRecord,
  ExpenseCategory,
  ExpenseRecord,
  PaymentMethod,
} from './expenses.types';

function mapExpense(row: Record<string, unknown>): ExpenseRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    amount: Number(row.amount),
    currency: String(row.currency ?? 'INR'),
    entry_type: (row.entry_type as EntryType) ?? 'expense',
    category: (row.category as ExpenseCategory) ?? 'other',
    description: String(row.description),
    merchant: row.merchant ? String(row.merchant) : null,
    payment_method: row.payment_method ? (row.payment_method as PaymentMethod) : null,
    spent_at: new Date(row.spent_at as string | Date),
    source_message_id: row.source_message_id ? String(row.source_message_id) : null,
    created_at: new Date(row.created_at as string | Date),
    updated_at: new Date(row.updated_at as string | Date),
  };
}

function mapBudget(row: Record<string, unknown>): ExpenseBudgetRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    category: (row.category as BudgetCategory) ?? 'total',
    monthly_limit: Number(row.monthly_limit),
    currency: String(row.currency ?? 'INR'),
    created_at: new Date(row.created_at as string | Date),
    updated_at: new Date(row.updated_at as string | Date),
  };
}

export class ExpenseRepository {
  async create(input: {
    userId: string;
    amount: number;
    currency?: string;
    entryType?: EntryType;
    category: ExpenseCategory;
    description: string;
    merchant?: string | null;
    paymentMethod?: PaymentMethod | null;
    spentAt?: Date;
    sourceMessageId?: string | null;
  }): Promise<ExpenseRecord> {
    const res = await query<Record<string, unknown>>(
      `INSERT INTO public.expenses (
        user_id, amount, currency, entry_type, category,
        description, merchant, payment_method, spent_at, source_message_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *`,
      [
        input.userId,
        input.amount,
        (input.currency ?? 'INR').toUpperCase().slice(0, 3),
        input.entryType ?? 'expense',
        input.category,
        input.description.trim().slice(0, 200),
        input.merchant ? input.merchant.trim().slice(0, 120) : null,
        input.paymentMethod ?? null,
        input.spentAt ?? new Date(),
        input.sourceMessageId ?? null,
      ]
    );
    return mapExpense(res.rows[0]);
  }

  async listInRange(params: {
    userId: string;
    start?: Date | null;
    end?: Date | null;
    category?: ExpenseCategory | null;
    limit?: number;
  }): Promise<ExpenseRecord[]> {
    const conditions: string[] = ['user_id = $1'];
    const values: unknown[] = [params.userId];
    let idx = 2;

    if (params.start) {
      conditions.push(`spent_at >= $${idx++}`);
      values.push(params.start);
    }
    if (params.end) {
      conditions.push(`spent_at < $${idx++}`);
      values.push(params.end);
    }
    if (params.category) {
      conditions.push(`category = $${idx++}`);
      values.push(params.category);
    }

    const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);
    values.push(limit);

    const res = await query<Record<string, unknown>>(
      `SELECT * FROM public.expenses
       WHERE ${conditions.join(' AND ')}
       ORDER BY spent_at DESC, created_at DESC
       LIMIT $${idx}`,
      values
    );
    return res.rows.map(mapExpense);
  }

  async getSummaryInRange(params: {
    userId: string;
    start?: Date | null;
    end?: Date | null;
    category?: ExpenseCategory | null;
  }): Promise<CategorySummaryRow[]> {
    const conditions: string[] = ['user_id = $1'];
    const values: unknown[] = [params.userId];
    let idx = 2;

    if (params.start) {
      conditions.push(`spent_at >= $${idx++}`);
      values.push(params.start);
    }
    if (params.end) {
      conditions.push(`spent_at < $${idx++}`);
      values.push(params.end);
    }
    if (params.category) {
      conditions.push(`category = $${idx++}`);
      values.push(params.category);
    }

    const res = await query<Record<string, unknown>>(
      `SELECT category, entry_type, SUM(amount)::numeric AS total, COUNT(*)::int AS count
       FROM public.expenses
       WHERE ${conditions.join(' AND ')}
       GROUP BY category, entry_type
       ORDER BY total DESC`,
      values
    );

    return res.rows.map((r) => ({
      category: r.category as ExpenseCategory,
      entry_type: r.entry_type as EntryType,
      total: Number(r.total),
      count: Number(r.count),
    }));
  }

  async getSpentTotalInRange(params: {
    userId: string;
    start: Date;
    end: Date;
    category?: ExpenseCategory | null;
  }): Promise<number> {
    const conditions: string[] = [
      'user_id = $1',
      "entry_type = 'expense'",
      'spent_at >= $2',
      'spent_at < $3',
    ];
    const values: unknown[] = [params.userId, params.start, params.end];
    if (params.category) {
      conditions.push('category = $4');
      values.push(params.category);
    }

    const res = await query<{ total: string | number }>(
      `SELECT COALESCE(SUM(amount), 0)::numeric AS total
       FROM public.expenses
       WHERE ${conditions.join(' AND ')}`,
      values
    );
    return Number(res.rows[0]?.total ?? 0);
  }

  async deleteLatest(userId: string): Promise<ExpenseRecord | null> {
    const res = await query<Record<string, unknown>>(
      `DELETE FROM public.expenses
       WHERE id = (
         SELECT id FROM public.expenses
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 1
       )
       RETURNING *`,
      [userId]
    );
    return res.rows[0] ? mapExpense(res.rows[0]) : null;
  }

  async deleteByQuery(userId: string, search: string): Promise<ExpenseRecord | null> {
    const cleaned = search.trim();
    if (!cleaned) return null;

    const pattern = `%${cleaned}%`;
    const res = await query<Record<string, unknown>>(
      `DELETE FROM public.expenses
       WHERE id = (
         SELECT id FROM public.expenses
         WHERE user_id = $1
           AND (
             description ILIKE $2
             OR COALESCE(merchant, '') ILIKE $2
             OR category ILIKE $2
           )
         ORDER BY spent_at DESC, created_at DESC
         LIMIT 1
       )
       RETURNING *`,
      [userId, pattern]
    );
    return res.rows[0] ? mapExpense(res.rows[0]) : null;
  }

  async upsertBudget(input: {
    userId: string;
    category: BudgetCategory;
    monthlyLimit: number;
    currency?: string;
  }): Promise<ExpenseBudgetRecord> {
    const res = await query<Record<string, unknown>>(
      `INSERT INTO public.expense_budgets (user_id, category, monthly_limit, currency)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, category)
       DO UPDATE SET
         monthly_limit = EXCLUDED.monthly_limit,
         currency = EXCLUDED.currency,
         updated_at = NOW()
       RETURNING *`,
      [
        input.userId,
        input.category,
        input.monthlyLimit,
        (input.currency ?? 'INR').toUpperCase().slice(0, 3),
      ]
    );
    return mapBudget(res.rows[0]);
  }

  async getBudgets(userId: string): Promise<ExpenseBudgetRecord[]> {
    const res = await query<Record<string, unknown>>(
      `SELECT * FROM public.expense_budgets
       WHERE user_id = $1
       ORDER BY CASE WHEN category = 'total' THEN 0 ELSE 1 END, category ASC`,
      [userId]
    );
    return res.rows.map(mapBudget);
  }
}
