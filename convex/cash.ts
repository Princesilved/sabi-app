import { v } from "convex/values";
import { mutation, query, QueryCtx, MutationCtx } from "./_generated/server";
import { Id } from "./_generated/dataModel";
import { requirePermission } from "./auth";

/**
 * Cash that should have moved through the till in a time window.
 * Counts entries paid in cash, plus customer debt payments (which are
 * recorded without a payment method and are normally handed over in cash).
 */
async function cashMovement(
  ctx: QueryCtx | MutationCtx,
  businessId: Id<"businesses">,
  from: number,
  to: number
) {
  const txns = await ctx.db
    .query("transactions")
    .withIndex("by_business_date", (q) =>
      q.eq("businessId", businessId).gte("date", from).lt("date", to)
    )
    .collect();
  let cashIn = 0;
  let cashOut = 0;
  let count = 0;
  for (const t of txns) {
    const isCash =
      t.paymentMethod === "cash" ||
      (t.category === "debt_payment" && !t.paymentMethod);
    if (!isCash) continue;
    count++;
    if (t.type === "revenue") cashIn += t.amount; // returns are negative
    else cashOut += t.amount;
  }
  return { cashIn, cashOut, count };
}

export const day = query({
  args: {
    businessId: v.id("businesses"),
    dayStart: v.number(),
    dayEnd: v.number(),
  },
  handler: async (ctx, args) => {
    await requirePermission(ctx, args.businessId, "view_revenue");
    const movement = await cashMovement(
      ctx,
      args.businessId,
      args.dayStart,
      args.dayEnd
    );
    const closes = await ctx.db
      .query("cashCloses")
      .withIndex("by_business_day", (q) => q.eq("businessId", args.businessId))
      .order("desc")
      .take(30);
    return {
      ...movement,
      closedToday: closes.find((c) => c.dayStart === args.dayStart) ?? null,
      history: closes,
    };
  },
});

export const close = mutation({
  args: {
    businessId: v.id("businesses"),
    dayStart: v.number(),
    dayEnd: v.number(),
    openingFloat: v.number(),
    countedCash: v.number(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requirePermission(
      ctx,
      args.businessId,
      "view_revenue"
    );
    const { cashIn, cashOut } = await cashMovement(
      ctx,
      args.businessId,
      args.dayStart,
      args.dayEnd
    );
    const expectedCash = args.openingFloat + cashIn - cashOut;
    const difference = args.countedCash - expectedCash;
    await ctx.db.insert("cashCloses", {
      businessId: args.businessId,
      dayStart: args.dayStart,
      openingFloat: args.openingFloat,
      cashIn,
      cashOut,
      expectedCash,
      countedCash: args.countedCash,
      difference,
      note: args.note,
      closedBy: user._id,
      closedByName: user.name || user.email || "Someone",
      createdAt: Date.now(),
    });
    return { expectedCash, difference };
  },
});
