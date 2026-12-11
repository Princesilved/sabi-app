import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { requirePermission } from "./auth";

export const list = query({
  args: { businessId: v.id("businesses") },
  handler: async (ctx, args) => {
    await requirePermission(ctx, args.businessId, "view_inventory");
    const all = await ctx.db
      .query("suppliers")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .collect();
    // Names only here: money owed is shown by `payables`, to money roles.
    return all.map((s) => ({ _id: s._id, name: s.name, phone: s.phone, type: s.type }));
  },
});

/** What the business owes each supplier, plus recent history. */
export const payables = query({
  args: { businessId: v.id("businesses") },
  handler: async (ctx, args) => {
    await requirePermission(ctx, args.businessId, "view_expenses");
    const suppliers = await ctx.db
      .query("suppliers")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .collect();
    const ledger = await ctx.db
      .query("supplierLedger")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .order("desc")
      .take(100);
    const names = new Map(suppliers.map((s) => [s._id as string, s.name]));
    return {
      suppliers: suppliers
        .map((s) => ({
          _id: s._id,
          name: s.name,
          phone: s.phone,
          balanceOwed: s.balanceOwed ?? 0,
          totalPurchased: s.totalPurchased,
        }))
        .sort((a, b) => b.balanceOwed - a.balanceOwed),
      ledger: ledger.map((l) => ({
        ...l,
        supplierName: names.get(l.supplierId as string) ?? "Supplier",
      })),
    };
  },
});

/** Goods taken from a supplier without paying yet. */
export const addCredit = mutation({
  args: {
    businessId: v.id("businesses"),
    supplierName: v.string(),
    phone: v.optional(v.string()),
    amount: v.number(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { user } = await requirePermission(ctx, args.businessId, "log_expense");
    const name = args.supplierName.trim();
    if (!name) throw new Error("Enter the supplier's name");
    if (args.amount <= 0) throw new Error("Enter a valid amount");
    const now = Date.now();
    let supplier = await ctx.db
      .query("suppliers")
      .withIndex("by_business_name", (q) =>
        q.eq("businessId", args.businessId).eq("name", name)
      )
      .first();
    if (!supplier) {
      const id = await ctx.db.insert("suppliers", {
        businessId: args.businessId,
        name,
        phone: args.phone,
        totalPurchased: 0,
        balanceOwed: 0,
        createdAt: now,
      });
      supplier = await ctx.db.get(id);
    }
    if (!supplier) throw new Error("Could not save the supplier");
    await ctx.db.patch(supplier._id, {
      balanceOwed: (supplier.balanceOwed ?? 0) + args.amount,
      totalPurchased: supplier.totalPurchased + args.amount,
    });
    await ctx.db.insert("supplierLedger", {
      businessId: args.businessId,
      supplierId: supplier._id,
      kind: "credit",
      amount: args.amount,
      note: args.note,
      createdBy: user._id,
      createdAt: now,
    });
  },
});

/** Pay a supplier. Reduces what is owed and logs the money as an expense. */
export const pay = mutation({
  args: {
    supplierId: v.id("suppliers"),
    amount: v.number(),
    paymentMethod: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const supplier = await ctx.db.get(args.supplierId);
    if (!supplier) throw new Error("Supplier not found");
    const { user } = await requirePermission(ctx, supplier.businessId, "log_expense");
    if (args.amount <= 0) throw new Error("Enter a valid amount");
    const now = Date.now();
    await ctx.db.patch(args.supplierId, {
      balanceOwed: Math.max(0, (supplier.balanceOwed ?? 0) - args.amount),
    });
    await ctx.db.insert("supplierLedger", {
      businessId: supplier.businessId,
      supplierId: args.supplierId,
      kind: "payment",
      amount: args.amount,
      note: args.note,
      createdBy: user._id,
      createdAt: now,
    });
    await ctx.db.insert("transactions", {
      businessId: supplier.businessId,
      type: "expense",
      amount: args.amount,
      description: `Payment to supplier ${supplier.name}`,
      category: "stock_purchase",
      paymentMethod: args.paymentMethod || "cash",
      date: now,
      createdAt: now,
      createdBy: user._id,
    });
  },
});

export const create = mutation({
  args: {
    businessId: v.id("businesses"),
    name: v.string(),
    phone: v.optional(v.string()),
    type: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requirePermission(ctx, args.businessId, "edit_inventory");
    return await ctx.db.insert("suppliers", {
      businessId: args.businessId,
      name: args.name.trim(),
      phone: args.phone,
      type: args.type,
      notes: args.notes,
      totalPurchased: 0,
      createdAt: Date.now(),
    });
  },
});

export const update = mutation({
  args: {
    id: v.id("suppliers"),
    name: v.optional(v.string()),
    phone: v.optional(v.string()),
    type: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const supplier = await ctx.db.get(args.id);
    if (!supplier) throw new Error("Supplier not found");
    await requirePermission(ctx, supplier.businessId, "edit_inventory");
    const { id, ...patch } = args;
    const clean = Object.fromEntries(
      Object.entries(patch).filter(([_, val]) => val !== undefined)
    );
    await ctx.db.patch(id, clean);
  },
});

export const remove = mutation({
  args: { id: v.id("suppliers") },
  handler: async (ctx, args) => {
    const supplier = await ctx.db.get(args.id);
    if (!supplier) return;
    await requirePermission(ctx, supplier.businessId, "edit_inventory");
    await ctx.db.delete(args.id);
  },
});

// Find-or-create by name; used when adding inventory with a typed supplier name.
export const _internalEnsure = internalMutation({
  args: {
    businessId: v.id("businesses"),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const name = args.name.trim();
    if (!name) return null;
    const existing = await ctx.db
      .query("suppliers")
      .withIndex("by_business_name", (q) =>
        q.eq("businessId", args.businessId).eq("name", name)
      )
      .first();
    if (existing) return existing._id;
    return await ctx.db.insert("suppliers", {
      businessId: args.businessId,
      name,
      totalPurchased: 0,
      createdAt: Date.now(),
    });
  },
});
