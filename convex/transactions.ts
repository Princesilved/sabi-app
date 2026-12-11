import { v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { requirePermission } from "./auth";
import { writeAudit } from "./audit";

function naira(kobo: number): string {
  return `\u20a6${(Math.abs(kobo) / 100).toLocaleString("en-NG")}`;
}

/**
 * List transactions, newest first. Optional date range and search
 * (matches description, category, customer name and item names).
 */
export const list = query({
  args: {
    businessId: v.id("businesses"),
    limit: v.optional(v.number()),
    type: v.optional(v.union(v.literal("revenue"), v.literal("expense"))),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requirePermission(ctx, args.businessId, "view_revenue");
    const limit = args.limit ?? 50;
    const from = args.from ?? 0;
    const to = args.to ?? Number.MAX_SAFE_INTEGER;
    const search = (args.search || "").trim().toLowerCase();
    const filtering = !!search || !!args.type;

    const scanned = await ctx.db
      .query("transactions")
      .withIndex("by_business_date", (q) =>
        q.eq("businessId", args.businessId).gte("date", from).lte("date", to)
      )
      .order("desc")
      .take(filtering ? 2000 : limit);

    const typed = args.type
      ? scanned.filter((t) => t.type === args.type)
      : scanned;

    const customerNames = new Map<string, string>();
    const enriched = [];
    for (const t of typed) {
      let customerName: string | undefined;
      let customerPhone: string | undefined;
      if (t.customerId) {
        const c = await ctx.db.get(t.customerId);
        customerName = c?.name;
        customerPhone = c?.phone;
        if (c) customerNames.set(t.customerId, c.name);
      }
      if (search) {
        const haystack = [
          t.description,
          t.category,
          t.notes,
          customerName,
          ...(t.items || []).map((i) => i.name),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(search)) continue;
      }
      enriched.push({ ...t, customerName, customerPhone });
      if (enriched.length >= limit) break;
    }
    return enriched;
  },
});

export const create = mutation({
  args: {
    businessId: v.id("businesses"),
    type: v.union(v.literal("revenue"), v.literal("expense")),
    amount: v.number(),
    description: v.string(),
    category: v.optional(v.string()),
    customerId: v.optional(v.id("customers")),
    saleType: v.optional(v.string()), // retail | wholesale
    stockSource: v.optional(
      v.union(v.literal("inventory"), v.literal("borrowed"))
    ),
    neighborId: v.optional(v.id("neighbors")),
    items: v.optional(
      v.array(
        v.object({
          productId: v.optional(v.id("inventory")),
          name: v.string(),
          quantity: v.number(),
          unitPrice: v.number(),
          costPrice: v.optional(v.number()),
          supplierName: v.optional(v.string()),
        })
      )
    ),
    paymentMethod: v.optional(v.string()),
    isCredit: v.optional(v.boolean()),
    discount: v.optional(v.number()), // kobo; amount is already net of this
    date: v.optional(v.number()),
    notes: v.optional(v.string()),
    receiptId: v.optional(v.id("receipts")),
  },
  handler: async (ctx, args) => {
    const perm = args.type === "revenue" ? "log_revenue" : "log_expense";
    const { user } = await requirePermission(ctx, args.businessId, perm);

    const now = Date.now();
    const stockSource = args.stockSource ?? "inventory";

    // For goods from our own stock, the cost comes from the product record
    // (staff who can't see cost prices still produce a correct profit figure).
    let items = args.items;
    if (args.type === "revenue" && items && stockSource === "inventory") {
      const resolved = [];
      for (const item of items) {
        if (item.productId) {
          const product = await ctx.db.get(item.productId);
          if (product && product.businessId === args.businessId) {
            resolved.push({
              ...item,
              costPrice: product.costPrice,
              supplierName:
                item.supplierName ?? product.producer ?? product.supplier,
            });
            continue;
          }
        }
        resolved.push(item);
      }
      items = resolved;
    }

    const txnId = await ctx.db.insert("transactions", {
      businessId: args.businessId,
      type: args.type,
      amount: args.amount,
      description: args.description,
      category: args.category,
      customerId: args.customerId,
      saleType: args.saleType,
      stockSource: args.type === "revenue" ? stockSource : undefined,
      neighborId: stockSource === "borrowed" ? args.neighborId : undefined,
      items,
      paymentMethod: args.paymentMethod,
      isCredit: args.isCredit ?? false,
      discount: args.discount && args.discount > 0 ? args.discount : undefined,
      date: args.date ?? now,
      createdAt: now,
      notes: args.notes,
      receiptId: args.receiptId,
      createdBy: user._id,
    });

    // Stock + velocity handling only for sales of OUR inventory
    if (args.type === "revenue" && args.items) {
      if (stockSource === "inventory") {
        for (const item of args.items) {
          if (item.productId) {
            const product = await ctx.db.get(item.productId);
            if (product) {
              await ctx.db.patch(item.productId, {
                quantity: Math.max(0, product.quantity - item.quantity),
                unitsSold: (product.unitsSold ?? 0) + item.quantity,
                lastSoldAt: now,
              });
              // velocity record
              await ctx.db.insert("stockMovements", {
                businessId: args.businessId,
                productId: item.productId,
                quantity: item.quantity,
                createdAt: now,
              });
            }
          }
        }
      } else if (stockSource === "borrowed" && args.neighborId) {
        // We owe the neighbor the COST value of goods sold
        const owedCost = args.items.reduce(
          (sum, it) => sum + (it.costPrice ?? 0) * it.quantity,
          0
        );
        if (owedCost > 0) {
          await ctx.runMutation(internal.neighbors._internalAddIOwe, {
            neighborId: args.neighborId,
            amount: owedCost,
            goodsName: args.items.map((i) => i.name).join(", "),
            quantity: args.items.reduce((s, i) => s + i.quantity, 0),
            relatedTransactionId: txnId,
            createdBy: user._id,
          });
        }
      }
    }

    // Customer loyalty data
    if (args.customerId) {
      const customer = await ctx.db.get(args.customerId);
      if (customer) {
        const patch: Record<string, any> = {
          lastVisit: now,
          visitCount: customer.visitCount + 1,
        };
        if (!customer.firstVisit) patch.firstVisit = now;
        if (args.type === "revenue") {
          patch.totalSpent = customer.totalSpent + args.amount;
          if (args.isCredit) patch.debt = customer.debt + args.amount;
        }
        await ctx.db.patch(args.customerId, patch);
      }
    }

    return txnId;
  },
});

/**
 * Correct a log without deleting it. Expenses can have their amount changed.
 * A sale's amount comes from its items, so to change what was sold, record a
 * return or delete and re-enter it (stock is restored either way).
 */
export const update = mutation({
  args: {
    id: v.id("transactions"),
    description: v.optional(v.string()),
    category: v.optional(v.string()),
    paymentMethod: v.optional(v.string()),
    date: v.optional(v.number()),
    notes: v.optional(v.string()),
    amount: v.optional(v.number()), // expenses only
  },
  handler: async (ctx, args) => {
    const txn = await ctx.db.get(args.id);
    if (!txn) throw new Error("Log not found");
    const { user } = await requirePermission(
      ctx,
      txn.businessId,
      "edit_transaction"
    );
    if (txn.returnOf) {
      throw new Error("A return can't be edited. Delete it and record it again.");
    }

    const patch: Record<string, any> = {};
    const changes: string[] = [];

    if (args.amount !== undefined && args.amount !== txn.amount) {
      if (txn.type !== "expense") {
        throw new Error(
          "A sale's amount comes from its items. Record a return, or delete and re-enter it."
        );
      }
      if (args.amount <= 0) throw new Error("Enter a valid amount");
      patch.amount = args.amount;
      changes.push(`amount ${naira(txn.amount)} to ${naira(args.amount)}`);
    }
    if (args.description !== undefined && args.description.trim() !== txn.description) {
      if (!args.description.trim()) throw new Error("Description can't be empty");
      patch.description = args.description.trim();
      changes.push("description");
    }
    if (args.category !== undefined && args.category !== (txn.category ?? "")) {
      patch.category = args.category || undefined;
      changes.push("category");
    }
    if (args.notes !== undefined && args.notes !== (txn.notes ?? "")) {
      patch.notes = args.notes || undefined;
      changes.push("notes");
    }
    if (args.date !== undefined && args.date !== txn.date) {
      patch.date = args.date;
      changes.push("date");
    }
    if (
      args.paymentMethod !== undefined &&
      args.paymentMethod !== (txn.paymentMethod ?? "")
    ) {
      patch.paymentMethod = args.paymentMethod || undefined;
      changes.push(
        `payment ${txn.paymentMethod || "none"} to ${args.paymentMethod || "none"}`
      );
      // Switching a sale to / from credit moves the customer's debt.
      if (txn.type === "revenue") {
        const nowCredit = args.paymentMethod === "credit";
        const wasCredit = !!txn.isCredit;
        if (nowCredit !== wasCredit) {
          if (nowCredit && !txn.customerId) {
            throw new Error("A credit sale needs a customer to owe the money");
          }
          patch.isCredit = nowCredit;
          if (txn.customerId) {
            const customer = await ctx.db.get(txn.customerId);
            if (customer) {
              await ctx.db.patch(txn.customerId, {
                debt: Math.max(
                  0,
                  customer.debt + (nowCredit ? txn.amount : -txn.amount)
                ),
              });
            }
          }
        }
      }
    }

    if (changes.length === 0) return;
    await ctx.db.patch(args.id, patch);
    await writeAudit(ctx, {
      businessId: txn.businessId,
      user,
      action: "edited_log",
      summary: `Edited "${txn.description}": changed ${changes.join(", ")}`,
      amount: patch.amount ?? txn.amount,
    });
  },
});

/**
 * A customer brings goods back. Creates a return entry (negative revenue),
 * puts the goods back in stock, and reduces what the customer spent / owes.
 */
export const recordReturn = mutation({
  args: {
    transactionId: v.id("transactions"),
    items: v.array(v.object({ index: v.number(), quantity: v.number() })),
    refundMethod: v.optional(v.string()), // cash | transfer | pos
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const sale = await ctx.db.get(args.transactionId);
    if (!sale) throw new Error("Sale not found");
    const { user } = await requirePermission(
      ctx,
      sale.businessId,
      "edit_transaction"
    );
    if (sale.type !== "revenue" || sale.returnOf || !sale.items?.length) {
      throw new Error("Only a sale with items can be returned");
    }

    // What has already come back for this sale
    const earlier = await ctx.db
      .query("transactions")
      .withIndex("by_return_of", (q) => q.eq("returnOf", args.transactionId))
      .collect();
    const keyOf = (it: { productId?: string; name: string; unitPrice: number }) =>
      `${it.productId ?? ""}|${it.name}|${it.unitPrice}`;
    const alreadyBack = new Map<string, number>();
    for (const r of earlier) {
      for (const it of r.items || []) {
        alreadyBack.set(keyOf(it), (alreadyBack.get(keyOf(it)) ?? 0) + it.quantity);
      }
    }

    const returned = [];
    let gross = 0;
    for (const line of args.items) {
      const original = sale.items[line.index];
      if (!original || line.quantity <= 0) continue;
      const left = original.quantity - (alreadyBack.get(keyOf(original)) ?? 0);
      if (line.quantity > left) {
        throw new Error(
          `Only ${left} of "${original.name}" can still be returned from this sale`
        );
      }
      returned.push({ ...original, quantity: line.quantity });
      gross += original.unitPrice * line.quantity;
    }
    if (returned.length === 0) throw new Error("Choose what is being returned");

    // Give back the same share of any discount that was given on the sale.
    const saleGross = sale.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
    const discountShare =
      sale.discount && saleGross > 0
        ? Math.round((sale.discount * gross) / saleGross)
        : 0;
    const refund = gross - discountShare;

    const now = Date.now();
    const returnId = await ctx.db.insert("transactions", {
      businessId: sale.businessId,
      type: "revenue",
      amount: -refund,
      description: `Return: ${returned
        .map((i) => `${i.quantity} ${i.name}`)
        .join(", ")}`,
      category: "return",
      customerId: sale.customerId,
      stockSource: sale.stockSource,
      items: returned,
      paymentMethod: sale.isCredit ? "credit" : args.refundMethod || "cash",
      isCredit: sale.isCredit ?? false,
      returnOf: args.transactionId,
      notes: args.note,
      date: now,
      createdAt: now,
      createdBy: user._id,
    });

    // Goods go back on the shelf (unless they were a neighbor's goods).
    if (sale.stockSource !== "borrowed") {
      for (const item of returned) {
        if (!item.productId) continue;
        const product = await ctx.db.get(item.productId);
        if (!product) continue;
        await ctx.db.patch(item.productId, {
          quantity: product.quantity + item.quantity,
          unitsSold: Math.max(0, (product.unitsSold ?? 0) - item.quantity),
        });
        await ctx.db.insert("stockMovements", {
          businessId: sale.businessId,
          productId: item.productId,
          quantity: -item.quantity,
          createdAt: now,
        });
      }
    }

    if (sale.customerId) {
      const customer = await ctx.db.get(sale.customerId);
      if (customer) {
        const patch: Record<string, any> = {
          totalSpent: Math.max(0, customer.totalSpent - refund),
        };
        if (sale.isCredit) patch.debt = Math.max(0, customer.debt - refund);
        await ctx.db.patch(sale.customerId, patch);
      }
    }

    await writeAudit(ctx, {
      businessId: sale.businessId,
      user,
      action: "return",
      summary: `Return on "${sale.description}": ${returned
        .map((i) => `${i.quantity} ${i.name}`)
        .join(", ")}`,
      amount: refund,
    });
    return { returnId, refund };
  },
});

/**
 * Delete a log that was added by mistake, and undo its side effects so the
 * rest of the records stay correct (stock, the customer's figures, a neighbor
 * borrow). Deleting a return puts things back as they were before the return.
 * Every deletion is written to the activity history.
 */
export const remove = mutation({
  args: { id: v.id("transactions") },
  handler: async (ctx, args) => {
    const txn = await ctx.db.get(args.id);
    if (!txn) return;
    const { user } = await requirePermission(
      ctx,
      txn.businessId,
      "delete_transaction"
    );
    const isReturn = !!txn.returnOf;

    if (!isReturn) {
      const returns = await ctx.db
        .query("transactions")
        .withIndex("by_return_of", (q) => q.eq("returnOf", args.id))
        .first();
      if (returns) {
        throw new Error(
          "This sale has a return recorded against it. Delete the return first."
        );
      }
    }

    // 1. Stock: a deleted sale goes back on the shelf; a deleted return
    //    takes the goods off the shelf again.
    if (
      txn.type === "revenue" &&
      txn.stockSource !== "borrowed" &&
      Array.isArray(txn.items)
    ) {
      const sign = isReturn ? -1 : 1;
      for (const item of txn.items) {
        if (!item.productId) continue;
        const product = await ctx.db.get(item.productId);
        if (!product) continue;
        await ctx.db.patch(item.productId, {
          quantity: Math.max(0, product.quantity + sign * item.quantity),
          unitsSold: Math.max(0, (product.unitsSold ?? 0) - sign * item.quantity),
        });
      }
    }

    // 2. Customer figures (a return's amount is negative, so the same
    //    subtraction puts the money back on their record).
    if (txn.customerId) {
      const customer = await ctx.db.get(txn.customerId);
      if (customer) {
        const patch: Record<string, any> = {};
        if (!isReturn && txn.category !== "debt_payment") {
          patch.visitCount = Math.max(0, customer.visitCount - 1);
        }
        if (txn.type === "revenue") {
          if (txn.category === "debt_payment") {
            // Deleting a debt payment means they owe it again.
            patch.debt = customer.debt + txn.amount;
          } else {
            patch.totalSpent = Math.max(0, customer.totalSpent - txn.amount);
            if (txn.isCredit) patch.debt = Math.max(0, customer.debt - txn.amount);
          }
        }
        await ctx.db.patch(txn.customerId, patch);
      }
    }

    // 3. Cancel a neighbor borrow this sale created.
    if (txn.neighborId) {
      const entries = await ctx.db
        .query("neighborLedger")
        .withIndex("by_neighbor", (q) => q.eq("neighborId", txn.neighborId!))
        .collect();
      let reduce = 0;
      for (const e of entries) {
        if (e.relatedTransactionId === args.id) {
          reduce += e.amount;
          await ctx.db.delete(e._id);
        }
      }
      if (reduce > 0) {
        const neighbor = await ctx.db.get(txn.neighborId);
        if (neighbor) {
          await ctx.db.patch(txn.neighborId, {
            iOwe: Math.max(0, neighbor.iOwe - reduce),
          });
        }
      }
    }

    await writeAudit(ctx, {
      businessId: txn.businessId,
      user,
      action: "deleted_log",
      summary: `Deleted ${
        isReturn ? "return" : txn.type === "revenue" ? "sale" : "expense"
      } "${txn.description}" dated ${new Date(txn.date).toLocaleDateString("en-NG")}`,
      amount: Math.abs(txn.amount),
    });
    await ctx.db.delete(args.id);
  },
});

export const _internalRecent = internalQuery({
  args: { businessId: v.id("businesses"), limit: v.optional(v.number()) },
  handler: async (ctx, args) =>
    await ctx.db
      .query("transactions")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .order("desc")
      .take(args.limit ?? 30),
});
