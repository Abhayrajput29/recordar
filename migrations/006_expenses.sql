-- Recordar Expense & Budget Tracker
-- Tracks natural-language / voice / UPI-screenshot expenses and income using
-- exact NUMERIC(12,2) arithmetic, per-category monthly budgets, and strict RLS.

CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (char_length(currency) = 3),
  entry_type TEXT NOT NULL DEFAULT 'expense' CHECK (entry_type IN ('expense', 'income')),
  category TEXT NOT NULL DEFAULT 'other'
    CHECK (category IN (
      'food', 'groceries', 'transport', 'shopping', 'bills',
      'health', 'education', 'entertainment', 'travel', 'rent',
      'salary', 'freelance', 'other'
    )),
  description TEXT NOT NULL,
  merchant TEXT,
  payment_method TEXT
    CHECK (payment_method IS NULL OR payment_method IN (
      'upi', 'cash', 'card', 'netbanking', 'wallet', 'other'
    )),
  spent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_expenses_user_spent_at
  ON public.expenses (user_id, spent_at DESC);

CREATE INDEX IF NOT EXISTS idx_expenses_user_category_spent_at
  ON public.expenses (user_id, category, spent_at DESC);

CREATE INDEX IF NOT EXISTS idx_expenses_source_message_id
  ON public.expenses (source_message_id)
  WHERE source_message_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_expenses_updated_at ON public.expenses;
CREATE TRIGGER trg_expenses_updated_at
  BEFORE UPDATE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deny_public_all ON public.expenses;
CREATE POLICY deny_public_all ON public.expenses
  FOR ALL USING (FALSE) WITH CHECK (FALSE);

CREATE TABLE IF NOT EXISTS public.expense_budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'total'
    CHECK (category IN (
      'total', 'food', 'groceries', 'transport', 'shopping', 'bills',
      'health', 'education', 'entertainment', 'travel', 'rent', 'other'
    )),
  monthly_limit NUMERIC(12, 2) NOT NULL CHECK (monthly_limit > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (char_length(currency) = 3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_expense_budgets_user_category UNIQUE (user_id, category)
);

CREATE INDEX IF NOT EXISTS idx_expense_budgets_user_id
  ON public.expense_budgets (user_id);

DROP TRIGGER IF EXISTS trg_expense_budgets_updated_at ON public.expense_budgets;
CREATE TRIGGER trg_expense_budgets_updated_at
  BEFORE UPDATE ON public.expense_budgets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.expense_budgets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deny_public_all ON public.expense_budgets;
CREATE POLICY deny_public_all ON public.expense_budgets
  FOR ALL USING (FALSE) WITH CHECK (FALSE);
