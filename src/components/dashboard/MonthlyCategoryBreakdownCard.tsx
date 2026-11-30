import React from 'react';
import { useFinance } from '../../context/FinanceContext';
import { formatRupiah } from '../../lib/formatters';
import { CategoryIcon } from '../ui/CategoryIcon';

export const MonthlyCategoryBreakdownCard: React.FC = () => {
  const { currentMonthBudgetStatus } = useFinance();
  const { expenseCategories } = currentMonthBudgetStatus;

  return (
    <div className="rounded-3xl bg-white dark:bg-slate-900/90 border border-finance-200/80 dark:border-slate-800 p-5 sm:p-6 shadow-xs">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Rincian Pengeluaran per Kategori
        </span>
        <span className="text-[11px] font-bold text-slate-500">
          {expenseCategories.length} kategori aktif
        </span>
      </div>

      {expenseCategories.length === 0 ? (
        <p className="text-xs text-slate-400 py-2">Belum ada pengeluaran tercatat di bulan ini.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {expenseCategories.map((cat) => (
            <div
              key={cat.categoryId}
              className="flex items-center justify-between p-2.5 rounded-xl bg-cream-100/80 dark:bg-slate-950/60 border border-finance-100 dark:border-slate-800"
            >
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-white shrink-0"
                  style={{ backgroundColor: cat.categoryColor }}
                >
                  <CategoryIcon name={cat.categoryIcon} className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                    {cat.categoryName}
                  </p>
                  <p className="text-[10px] text-slate-500">{cat.percentOfExpense}% dari pengeluaran</p>
                </div>
              </div>
              <span className="text-xs font-extrabold text-slate-800 dark:text-white ml-2 shrink-0">
                {formatRupiah(cat.total)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
