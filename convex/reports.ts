import { v } from "convex/values";
import { query } from "./_generated/server";
import { requirePermission } from "./auth";

/**
 * Profit-and-loss for a period, plus the rows behind it for download.
 * Same basis as the dashboard: money in from sales minus money spent.
 */
export const period = query({
  args: {
    businessId: v.id("businesses"),
    from: v.number(),
    to: v.number(),
  },
  handler: async (ctx, args) => {
    await requirePermission(ctx, args.businessId, "view_revenue");
    const txns = await ctx.db
      .query("transactions")
      .withIndex("by_business_date", (q) =>
        q.eq("businessId", args.businessId).gte("date", args.from).lt("date", args.to)
      )
      .order("desc")
      .take(5000);

    let sales = 0;
    let returns = 0;
    let discounts = 0;
    let costOfGoods = 0;
    let debtCollected = 0;
    let creditSales = 0;
    let expenses = 0;
    const byCategory: Record<string, number> = {};
    const names = new Map<string, string>();
    const rows = [];

    for (const t of txns) {
      let customer = "";
      if (t.customerId) {
        if (!names.has(t.customerId)) {
          const c = await ctx.db.get(t.customerId);
          names.set(t.customerId, c?.name ?? "");
        }
        customer = names.get(t.customerId) ?? "";
      }
      const cost = (t.items || []).reduce(
        (s, i) => s + (i.costPrice ?? 0) * i.quantity,
        0
      );

      if (t.type === "expense") {
        expenses += t.amount;
        const c = t.category || "other";
        byCategory[c] = (byCategory[c] || 0) + t.amount;
      } else if (t.category === "debt_payment") {
        debtCollected += t.amount;
      } else if (t.returnOf) {
        returns += -t.amount;
        costOfGoods -= cost;
      } else {
        sales += t.amount;
        discounts += t.discount ?? 0;
        costOfGoods += cost;
        if (t.isCredit) creditSales += t.amount;
      }

      rows.push({
        date: t.date,
        kind: t.type === "expense"
          ? "Expense"
          : t.category === "debt_payment"
          ? "Debt payment"
          : t.returnOf
          ? "Return"
          : "Sale",
        description: t.description,
        category: t.category ?? "",
        customer,
        paymentMethod: t.paymentMethod ?? "",
        amount: t.amount,
        cost,
      });
    }

    const netSales = sales - returns;
    return {
      sales,
      returns,
      netSales,
      discounts,
      costOfGoods,
      grossProfit: netSales - costOfGoods,
      expenses,
      expensesByCategory: Object.entries(byCategory)
        .map(([category, amount]) => ({ category, amount }))
        .sort((a, b) => b.amount - a.amount),
      netProfit: netSales - expenses,
      debtCollected,
      creditSales,
      count: txns.length,
      capped: txns.length === 5000,
      rows,
    };
  },
});
