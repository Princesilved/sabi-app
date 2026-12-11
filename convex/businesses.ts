import { v } from "convex/values";
import { mutation, query, internalQuery } from "./_generated/server";
import {
  getMembership,
  getCurrentUser,
  requireUser,
  requireMember,
  requirePermission,
  requireOwner,
} from "./auth";
import { roleHasPermission, ROLE_PERMISSIONS } from "./permissions";
import { PLAN_LIMITS, PlanId } from "./plans";

/**
 * List businesses the current user can access (as owner or member),
 * each annotated with the caller's role.
 */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return [];

    const memberships = await ctx.db
      .query("memberships")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .collect();

    const results = [];
    for (const m of memberships) {
      if (m.status !== "active") continue;
      const business = await ctx.db.get(m.businessId);
      if (business) {
        results.push({ ...business, role: m.role });
      }
    }
    return results;
  },
});

export const get = query({
  args: { id: v.id("businesses") },
  handler: async (ctx, args) => {
    const access = await requireMember(ctx, args.id).catch(() => null);
    if (!access) return null;
    return { ...access.business, role: access.membership.role };
  },
});

/**
 * Create a business. Enforces plan limits on number of businesses.
 * The creator becomes owner with an owner membership.
 */
export const create = mutation({
  args: {
    name: v.string(),
    type: v.string(),
    location: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);

    // Count businesses this user OWNS
    const owned = await ctx.db
      .query("businesses")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .collect();

    // Determine plan
    const sub = await ctx.db
      .query("subscriptions")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .first();
    const plan = (sub?.plan ?? "hustler") as PlanId;
    const limit = PLAN_LIMITS[plan].maxBusinesses;

    if (limit !== "unlimited" && owned.length >= limit) {
      throw new Error(
        `Your ${plan} plan allows ${limit} business${limit === 1 ? "" : "es"}. Upgrade to add more.`
      );
    }

    const businessId = await ctx.db.insert("businesses", {
      ownerId: user._id,
      name: args.name,
      type: args.type,
      location: args.location,
      currency: "NGN",
      healthScore: 75,
    });

    // Owner membership
    await ctx.db.insert("memberships", {
      businessId,
      userId: user._id,
      role: "owner",
      status: "active",
    });

    return businessId;
  },
});

export const update = mutation({
  args: {
    id: v.id("businesses"),
    name: v.optional(v.string()),
    type: v.optional(v.string()),
    location: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requirePermission(ctx, args.id, "edit_business");
    const { id, ...patch } = args;
    const clean = Object.fromEntries(
      Object.entries(patch).filter(([_, v]) => v !== undefined)
    );
    await ctx.db.patch(id, clean);
  },
});

/**
 * Delete a business. Owner-only. Requires confirmation token = exact name.
 * (UI also makes the user type the name + a second confirm.)
 */
export const remove = mutation({
  args: { id: v.id("businesses"), confirmName: v.string() },
  handler: async (ctx, args) => {
    const { business } = await requireOwner(ctx, args.id);
    if (args.confirmName !== business.name) {
      throw new Error("Confirmation text does not match the business name");
    }

    // Cascade delete related data
    const tables = [
      "transactions",
      "inventory",
      "customers",
      "receipts",
      "memberships",
      "conversations",
    ] as const;

    for (const table of tables) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_business", (q) => q.eq("businessId", args.id))
        .collect();
      for (const row of rows) {
        // Delete messages under conversations
        if (table === "conversations") {
          const msgs = await ctx.db
            .query("messages")
            .withIndex("by_conversation", (q) =>
              q.eq("conversationId", row._id as any)
            )
            .collect();
          for (const m of msgs) await ctx.db.delete(m._id);
        }
        await ctx.db.delete(row._id);
      }
    }

    // Delete invites
    const invites = await ctx.db
      .query("invites")
      .withIndex("by_business", (q) => q.eq("businessId", args.id))
      .collect();
    for (const inv of invites) await ctx.db.delete(inv._id);

    await ctx.db.delete(args.id);
  },
});

/**
 * Dashboard stats. Requires view_revenue permission.
 * Roles without view_revenue (sales_rep, marketer, inventory_clerk) get a
 * permission error here and the UI shows a restricted view instead.
 */
export const stats = query({
  args: { businessId: v.id("businesses"), days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { membership } = await requireMember(ctx, args.businessId);

    // If the role can't view revenue, return a restricted snapshot only.
    const canViewMoney = roleHasPermission(membership.role, "view_revenue");

    const days = args.days ?? 30;
    const since = Date.now() - days * 24 * 60 * 60 * 1000;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const inventory = await ctx.db
      .query("inventory")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .collect();
    const lowStock = inventory.filter(
      (i) => i.lowStockThreshold && i.quantity <= i.lowStockThreshold
    );

    if (!canViewMoney) {
      // Restricted: no money figures at all
      return {
        restricted: true,
        lowStockCount: lowStock.length,
        lowStockItems: lowStock.slice(0, 5),
        inventoryItemCount: inventory.length,
      };
    }

    const txns = await ctx.db
      .query("transactions")
      .withIndex("by_business_date", (q) =>
        q.eq("businessId", args.businessId).gte("date", since)
      )
      .collect();

    let revenue = 0,
      expenses = 0,
      revenueToday = 0,
      expensesToday = 0;
    for (const t of txns) {
      // A customer paying off a debt is cash coming in, not a new sale:
      // the sale was already counted when it was made on credit.
      if (t.category === "debt_payment") continue;
      if (t.type === "revenue") {
        revenue += t.amount;
        if (t.date >= todayStart.getTime()) revenueToday += t.amount;
      } else {
        expenses += t.amount;
        if (t.date >= todayStart.getTime()) expensesToday += t.amount;
      }
    }

    const customers = await ctx.db
      .query("customers")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .collect();
    const totalDebt = customers.reduce((s, c) => s + (c.debt || 0), 0);
    const inventoryValue = inventory.reduce(
      (s, i) => s + i.costPrice * i.quantity,
      0
    );

    return {
      restricted: false,
      revenue,
      expenses,
      profit: revenue - expenses,
      revenueToday,
      expensesToday,
      profitToday: revenueToday - expensesToday,
      transactionCount: txns.length,
      lowStockCount: lowStock.length,
      customerCount: customers.length,
      totalDebt,
      inventoryValue,
      lowStockItems: lowStock.slice(0, 5),
    };
  },
});

/**
 * The set of permissions the current user has on a business — the UI uses
 * this to show/hide features. Server still enforces independently.
 */
export const myPermissions = query({
  args: { businessId: v.id("businesses") },
  handler: async (ctx, args) => {
    const access = await requireMember(ctx, args.businessId).catch(() => null);
    if (!access) return null;
    return {
      role: access.membership.role,
      permissions:
        ROLE_PERMISSIONS[
          access.membership.role as keyof typeof ROLE_PERMISSIONS
        ] ?? [],
    };
  },
});

// ---- internal (for AI action context) ----
export const _internalGet = internalQuery({
  args: { id: v.id("businesses") },
  handler: async (ctx, args) => await ctx.db.get(args.id),
});

export const _internalStats = internalQuery({
  args: { businessId: v.id("businesses"), days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const days = args.days ?? 30;
    const since = Date.now() - days * 24 * 60 * 60 * 1000;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const txns = await ctx.db
      .query("transactions")
      .withIndex("by_business_date", (q) =>
        q.eq("businessId", args.businessId).gte("date", since)
      )
      .collect();
    let revenue = 0,
      expenses = 0,
      revenueToday = 0,
      expensesToday = 0;
    for (const t of txns) {
      // A customer paying off a debt is cash coming in, not a new sale:
      // the sale was already counted when it was made on credit.
      if (t.category === "debt_payment") continue;
      if (t.type === "revenue") {
        revenue += t.amount;
        if (t.date >= todayStart.getTime()) revenueToday += t.amount;
      } else {
        expenses += t.amount;
        if (t.date >= todayStart.getTime()) expensesToday += t.amount;
      }
    }
    const inventory = await ctx.db
      .query("inventory")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .collect();
    const customers = await ctx.db
      .query("customers")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .collect();
    return {
      revenue,
      expenses,
      profit: revenue - expenses,
      revenueToday,
      expensesToday,
      profitToday: revenueToday - expensesToday,
      transactionCount: txns.length,
      lowStockCount: inventory.filter(
        (i) => i.lowStockThreshold && i.quantity <= i.lowStockThreshold
      ).length,
      customerCount: customers.length,
      totalDebt: customers.reduce((s, c) => s + (c.debt || 0), 0),
      inventoryValue: inventory.reduce(
        (s, i) => s + i.costPrice * i.quantity,
        0
      ),
    };
  },
});

/**
 * Used by AI actions to check WHO is calling and what they may see.
 * (Auth carries over from the action into this query.)
 */
export const _internalAccess = internalQuery({
  args: { businessId: v.id("businesses") },
  handler: async (ctx, args) => {
    const access = await getMembership(ctx, args.businessId);
    if (!access || access.membership.status !== "active") return null;
    const role = access.membership.role;
    return {
      userId: access.user._id,
      role,
      permissions: (ROLE_PERMISSIONS[
        role as keyof typeof ROLE_PERMISSIONS
      ] ?? []) as string[],
    };
  },
});

function naira(kobo: number): string {
  return `\u20a6${Math.round(kobo / 100).toLocaleString("en-NG")}`;
}

/**
 * Plain-language observations about the business, worked out from the
 * records themselves (no AI call, so it is instant and free).
 */
export const insights = query({
  args: { businessId: v.id("businesses") },
  handler: async (ctx, args) => {
    const { membership } = await requireMember(ctx, args.businessId);
    if (!roleHasPermission(membership.role, "view_revenue")) return [];

    const DAY = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const out: { tone: "warn" | "good" | "info"; text: string }[] = [];

    const inventory = await ctx.db
      .query("inventory")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .collect();

    // Stock about to finish + best seller (last 14 days of movement)
    let best: { name: string; sold: number } | null = null;
    const finishing: { name: string; days: number }[] = [];
    for (const item of inventory) {
      const moves = await ctx.db
        .query("stockMovements")
        .withIndex("by_product_date", (q) =>
          q.eq("productId", item._id).gte("createdAt", now - 14 * DAY)
        )
        .collect();
      const sold = moves.reduce((s, m) => s + m.quantity, 0);
      if (sold > 0) {
        if (!best || sold > best.sold) best = { name: item.name, sold };
        const days = Math.floor(item.quantity / (sold / 14));
        if (days <= 5) finishing.push({ name: item.name, days });
      }
    }
    finishing.sort((a, b) => a.days - b.days);
    for (const f of finishing.slice(0, 2)) {
      out.push({
        tone: "warn",
        text:
          f.days <= 0
            ? `${f.name} is finished or about to finish. Restock now.`
            : `${f.name} may finish in about ${f.days} day${f.days === 1 ? "" : "s"} at the rate it is selling.`,
      });
    }
    if (best) {
      out.push({
        tone: "good",
        text: `${best.name} is your fastest seller: ${best.sold} sold in the last 14 days.`,
      });
    }

    // Money: this 30 days vs the 30 days before
    const txns = await ctx.db
      .query("transactions")
      .withIndex("by_business_date", (q) =>
        q.eq("businessId", args.businessId).gte("date", now - 60 * DAY)
      )
      .collect();
    let profitNow = 0;
    let profitBefore = 0;
    let expensesNow = 0;
    const byCategory: Record<string, number> = {};
    for (const t of txns) {
      // A customer paying off a debt is cash coming in, not a new sale:
      // the sale was already counted when it was made on credit.
      if (t.category === "debt_payment") continue;
      const signed = t.type === "revenue" ? t.amount : -t.amount;
      if (t.date >= now - 30 * DAY) {
        profitNow += signed;
        if (t.type === "expense") {
          expensesNow += t.amount;
          const c = t.category || "other";
          byCategory[c] = (byCategory[c] || 0) + t.amount;
        }
      } else {
        profitBefore += signed;
      }
    }
    if (profitBefore > 0) {
      const change = Math.round(((profitNow - profitBefore) / profitBefore) * 100);
      if (change <= -10) {
        out.push({
          tone: "warn",
          text: `Profit is down ${Math.abs(change)}% compared with the 30 days before.`,
        });
      } else if (change >= 10) {
        out.push({
          tone: "good",
          text: `Profit is up ${change}% compared with the 30 days before.`,
        });
      }
    }
    const topCategory = Object.entries(byCategory).sort((a, b) => b[1] - a[1])[0];
    if (
      topCategory &&
      topCategory[0] !== "stock_purchase" &&
      expensesNow > 0 &&
      topCategory[1] / expensesNow >= 0.4
    ) {
      out.push({
        tone: "info",
        text: `${topCategory[0].replace("_", " ")} takes ${Math.round(
          (topCategory[1] / expensesNow) * 100
        )}% of your spending this month (${naira(topCategory[1])}).`,
      });
    }

    // Money tied up in goods that are not moving
    const slow = inventory.filter(
      (i) =>
        i.quantity > 0 &&
        (i.createdAt ?? 0) < now - 30 * DAY &&
        (!i.lastSoldAt || i.lastSoldAt < now - 30 * DAY)
    );
    if (slow.length > 0) {
      const tied = slow.reduce((s, i) => s + i.costPrice * i.quantity, 0);
      out.push({
        tone: "info",
        text: `${slow.length} item${slow.length === 1 ? " has" : "s have"} not sold in 30 days. ${naira(tied)} is tied up in them.`,
      });
    }

    // Goods about to expire
    const expiring = inventory
      .filter(
        (i) => i.quantity > 0 && i.expiryDate && i.expiryDate < now + 30 * DAY
      )
      .sort((x, y) => (x.expiryDate ?? 0) - (y.expiryDate ?? 0));
    if (expiring.length > 0) {
      const first = expiring[0];
      const days = Math.ceil(((first.expiryDate ?? 0) - now) / DAY);
      out.unshift({
        tone: "warn",
        text:
          days <= 0
            ? `${first.name} has expired. Take it off the shelf.${expiring.length > 1 ? ` ${expiring.length - 1} more item(s) expire within 30 days.` : ""}`
            : `${first.name} expires in ${days} day${days === 1 ? "" : "s"}.${expiring.length > 1 ? ` ${expiring.length - 1} more item(s) expire within 30 days.` : ""}`,
      });
    }

    // Debts
    const customers = await ctx.db
      .query("customers")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .collect();
    const debtors = customers.filter((c) => c.debt > 0).sort((a, b) => b.debt - a.debt);
    if (debtors.length > 0) {
      const total = debtors.reduce((s, c) => s + c.debt, 0);
      out.push({
        tone: "warn",
        text: `Customers owe you ${naira(total)}. ${debtors[0].name} owes the most (${naira(debtors[0].debt)}).`,
      });
    }

    return out.slice(0, 6);
  },
});
