// Money (budgets, costs, pay rates, payroll, receipts, rental prices) is shown to managers only.
// This is a display rule; in cloud mode the database policies enforce the same rule (see supabase/schema.sql).
export const canSeeMoney = (user) => user?.role === 'manager';
