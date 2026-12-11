import { v } from "convex/values";
import { query, MutationCtx } from "./_generated/server";
import { Id } from "./_generated/dataModel";
import { requirePermission } from "./auth";

/** Record a sensitive action. Called from inside other mutations. */
export async function writeAudit(
  ctx: MutationCtx,
  entry: {
    businessId: Id<"businesses">;
    user: { _id: Id<"users">; name?: string; email: string };
    action: string;
    summary: string;
    amount?: number;
  }
) {
  await ctx.db.insert("auditLog", {
    businessId: entry.businessId,
    userId: entry.user._id,
    userName: entry.user.name || entry.user.email || "Someone",
    action: entry.action,
    summary: entry.summary,
    amount: entry.amount,
    createdAt: Date.now(),
  });
}

/** Owners and managers can see who deleted, edited or refunded what. */
export const list = query({
  args: { businessId: v.id("businesses") },
  handler: async (ctx, args) => {
    await requirePermission(ctx, args.businessId, "edit_business");
    return await ctx.db
      .query("auditLog")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .order("desc")
      .take(200);
  },
});
