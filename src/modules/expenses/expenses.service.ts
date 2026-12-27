import { DateTime } from 'luxon';
import { writeAuditLog } from '../../database/audit';
import { ExpenseRepository } from './expenses.repository';
import {
  BudgetCategory,
  dateRangeForScope,
  EntryType,
  ExpenseBudgetRecord,
  ExpenseCategory,
  expenseCategoryEmoji,
  ExpenseRecord,
  ExpenseScope,
  formatMoney,
  PaymentMethod,
  renderProgressBar,
  scopeLabel,
} from './expenses.types';

export interface BudgetAlert {
  category: BudgetCategory;
  spent: number;
  limit: number;
  percent: number;
  currency: string;
  level: 'warning' | 'exceeded';
}

export class ExpenseService {
  constructor(private readonly repo: ExpenseRepository) {}

  async logEntry(params: {
    userId: string;
    timezone: string;
    amount: number;
    currency?: string;
    entryType?: EntryType;
    category: ExpenseCategory;
    description: string;
    merchant?: string | null;
    paymentMethod?: PaymentMethod | null;
    spentAt?: Date;
    sourceMessageId?: string | null;
  }): Promise<{
    entry: ExpenseRecord;
    alerts: BudgetAlert[];
    monthTotalSpent: number;
  }> {
    const entry = await this.repo.create({
      userId: params.userId,
      amount: Math.round(params.amount * 100) / 100,
      currency: params.currency ?? 'INR',
      entryType: params.entryType ?? 'expense',
      category: params.category,
      description: params.description,
      merchant: params.merchant ?? null,
      paymentMethod: params.paymentMethod ?? null,
      spentAt: params.spentAt ?? new Date(),
      sourceMessageId: params.sourceMessageId ?? null,
    });

    await writeAuditLog({
      userId: params.userId,
      action: 'expense.created',
      resourceType: 'expense',
      resourceId: entry.id,
      metadata: {
        amount: entry.amount,
        currency: entry.currency,
        entryType: entry.entry_type,
        category: entry.category,
      },
    });

    const { start, end } = dateRangeForScope('month', params.timezone);
    const monthTotalSpent =
      start && end
        ? await this.repo.getSpentTotalInRange({
            userId: params.userId,
            start,
            end,
          })
        : 0;

    const alerts: BudgetAlert[] = [];
    if (entry.entry_type === 'expense' && start && end) {
      const budgets = await this.repo.getBudgets(params.userId);
      for (const b of budgets) {
        if (b.category !== 'total' && b.category !== entry.category) continue;

        const spent =
          b.category === 'total'
            ? monthTotalSpent
            : await this.repo.getSpentTotalInRange({
                userId: params.userId,
                start,
                end,
                category: entry.category,
              });

        const percent = Math.round((spent / b.monthly_limit) * 100);
        if (percent >= 100) {
          alerts.push({
            category: b.category,
            spent,
            limit: b.monthly_limit,
            percent,
            currency: b.currency,
            level: 'exceeded',
          });
        } else if (percent >= 80) {
          alerts.push({
            category: b.category,
            spent,
            limit: b.monthly_limit,
            percent,
            currency: b.currency,
            level: 'warning',
          });
        }
      }
    }

    return { entry, alerts, monthTotalSpent };
  }

  formatLoggedReply(result: {
    entry: ExpenseRecord;
    alerts: BudgetAlert[];
    monthTotalSpent: number;
  }): string {
    const { entry, alerts } = result;
    const verb = entry.entry_type === 'income' ? 'Logged income' : 'Logged';
    const emoji = expenseCategoryEmoji(entry.category);
    const via = entry.payment_method ? ` • ${entry.payment_method.toUpperCase()}` : '';
    const merchant =
      entry.merchant && !entry.description.toLowerCase().includes(entry.merchant.toLowerCase())
        ? ` (${entry.merchant})`
        : '';

    const lines = [
      `${emoji} ${verb} *${formatMoney(entry.amount, entry.currency)}* — ${entry.description}${merchant} [${entry.category}${via}]`,
    ];

    for (const a of alerts) {
      const label = a.category === 'total' ? 'monthly budget' : `${a.category} budget`;
      if (a.level === 'exceeded') {
        lines.push(
          `🚨 Over ${label}: *${formatMoney(a.spent, a.currency)} / ${formatMoney(a.limit, a.currency)}* (${a.percent}%)`
        );
      } else {
        lines.push(
          `⚠️ Heads up — ${a.percent}% of your ${label} used (${formatMoney(a.spent, a.currency)} / ${formatMoney(a.limit, a.currency)})`
        );
      }
    }

    return lines.join('\n');
  }

  async formatListReply(params: {
    userId: string;
    timezone: string;
    scope: ExpenseScope;
    category?: ExpenseCategory | null;
    limit?: number;
  }): Promise<string> {
    const { start, end } = dateRangeForScope(params.scope, params.timezone);
    const entries = await this.repo.listInRange({
      userId: params.userId,
      start,
      end,
      category: params.category ?? null,
      limit: params.limit ?? 15,
    });

    const headingScope = params.category
      ? `${scopeLabel(params.scope)} (${params.category})`
      : scopeLabel(params.scope);

    if (entries.length === 0) {
      return `No expenses logged for *${headingScope}* yet.\nTry: _"paid 250 for lunch"_ or _"aaj 80 chai pe kharch hue"_.`;
    }

    const totalExpense = entries
      .filter((e) => e.entry_type === 'expense')
      .reduce((acc, e) => acc + e.amount, 0);
    const totalIncome = entries
      .filter((e) => e.entry_type === 'income')
      .reduce((acc, e) => acc + e.amount, 0);

    const lines = entries.map((e, i) => {
      const dateStr = DateTime.fromJSDate(e.spent_at).setZone(params.timezone).toFormat('dd LLL');
      const sign = e.entry_type === 'income' ? '+' : '-';
      return `${i + 1}. ${expenseCategoryEmoji(e.category)} *${sign}${formatMoney(e.amount, e.currency)}* — ${e.description} (${dateStr})`;
    });

    const totals: string[] = [];
    if (totalExpense > 0) totals.push(`Spent: *${formatMoney(totalExpense)}*`);
    if (totalIncome > 0) totals.push(`Income: *${formatMoney(totalIncome)}*`);

    return `*Expenses — ${headingScope}*\n${lines.join('\n')}${totals.length ? `\n\n${totals.join(' • ')}` : ''}`;
  }

  async formatSummaryReply(params: {
    userId: string;
    timezone: string;
    scope: ExpenseScope;
    category?: ExpenseCategory | null;
  }): Promise<string> {
    const { start, end } = dateRangeForScope(params.scope, params.timezone);
    const [rows, budgets] = await Promise.all([
      this.repo.getSummaryInRange({
        userId: params.userId,
        start,
        end,
        category: params.category ?? null,
      }),
      this.repo.getBudgets(params.userId),
    ]);

    const heading = params.category
      ? `${scopeLabel(params.scope)} — ${params.category}`
      : scopeLabel(params.scope);

    if (rows.length === 0) {
      return `No spending recorded for *${heading}* yet.`;
    }

    const expenseRows = rows.filter((r) => r.entry_type === 'expense');
    const incomeRows = rows.filter((r) => r.entry_type === 'income');

    const totalSpent = expenseRows.reduce((s, r) => s + r.total, 0);
    const totalIncome = incomeRows.reduce((s, r) => s + r.total, 0);

    const lines: string[] = [`📊 *Expense Summary — ${heading}*`];
    if (expenseRows.length > 0) {
      lines.push(`Total spent: *${formatMoney(totalSpent)}*`);
    }
    if (totalIncome > 0) {
      lines.push(`Total income: *${formatMoney(totalIncome)}*`);
      lines.push(`Net: *${formatMoney(totalIncome - totalSpent)}*`);
    }

    if (expenseRows.length > 0) {
      lines.push('');
      for (const r of expenseRows.slice(0, 8)) {
        const pct = totalSpent > 0 ? Math.round((r.total / totalSpent) * 100) : 0;
        const bar = renderProgressBar(totalSpent > 0 ? r.total / totalSpent : 0, 8);
        lines.push(
          `${expenseCategoryEmoji(r.category)} *${r.category}*: ${formatMoney(r.total)} (${pct}%) ${bar}`
        );
      }
    }

    // Show monthly budget progress when viewing 'month'
    if (params.scope === 'month' && budgets.length > 0) {
      lines.push('', '*Budgets:*');
      for (const b of budgets) {
        if (params.category && b.category !== params.category && b.category !== 'total') continue;
        const spent =
          b.category === 'total'
            ? totalSpent
            : expenseRows.find((r) => r.category === b.category)?.total ?? 0;
        const pct = Math.round((spent / b.monthly_limit) * 100);
        const flag = pct >= 100 ? '🚨' : pct >= 80 ? '⚠️' : '✅';
        const label = b.category === 'total' ? 'Overall' : b.category;
        lines.push(
          `${flag} ${label}: ${formatMoney(spent, b.currency)} / ${formatMoney(b.monthly_limit, b.currency)} (${pct}%)`
        );
      }
    }

    return lines.join('\n');
  }

  async setBudget(params: {
    userId: string;
    category: BudgetCategory;
    monthlyLimit: number;
    currency?: string;
  }): Promise<ExpenseBudgetRecord> {
    const budget = await this.repo.upsertBudget({
      userId: params.userId,
      category: params.category,
      monthlyLimit: Math.round(params.monthlyLimit * 100) / 100,
      currency: params.currency ?? 'INR',
    });

    await writeAuditLog({
      userId: params.userId,
      action: 'expense_budget.updated',
      resourceType: 'expense_budget',
      resourceId: budget.id,
      metadata: { category: budget.category, monthlyLimit: budget.monthly_limit },
    });

    return budget;
  }

  async deleteExpense(params: {
    userId: string;
    searchQuery?: string | null;
  }): Promise<ExpenseRecord | null> {
    const deleted =
      params.searchQuery &&
      !/^(last|latest|recent|previous|pichla|last\s+wala)$/i.test(params.searchQuery.trim())
        ? await this.repo.deleteByQuery(params.userId, params.searchQuery)
        : await this.repo.deleteLatest(params.userId);

    if (deleted) {
      await writeAuditLog({
        userId: params.userId,
        action: 'expense.deleted',
        resourceType: 'expense',
        resourceId: deleted.id,
        metadata: { amount: deleted.amount, description: deleted.description },
      });
    }

    return deleted;
  }
}
