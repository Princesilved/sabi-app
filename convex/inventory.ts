import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { requirePermission } from "./auth";
import { roleHasPermission } from "./permissions";

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** Check an uploaded product photo really is a picture of a sensible size. */
async function checkPhoto(ctx: any, imageId: any) {
  const meta = await ctx.db.system.get(imageId);
  if (!meta) throw new Error("The photo did not upload. Please try again.");
  const isImage = (meta.contentType || "").startsWith("image/");
  if (!isImage || meta.size > MAX_PHOTO_BYTES) {
    await ctx.storage.delete(imageId);
    throw new Error(
      isImage ? "That photo is too large (5 MB at most)." : "That file is not a picture."
    );
  }
}

async function withPhotoUrl(ctx: any, item: any) {
  if (!item.imageId) return item;
  return { ...item, imageUrl: (await ctx.storage.getUrl(item.imageId)) ?? undefined };
}

/** Short-lived address the browser uploads a product photo to. */
export const generatePhotoUploadUrl = mutation({
  args: { businessId: v.id("businesses") },
  handler: async (ctx, args) => {
    await requirePermission(ctx, args.businessId, "edit_inventory");
    return await ctx.storage.generateUploadUrl();
  },
});

export const list = query({
  args: { businessId: v.id("businesses") },
  handler: async (ctx, args) => {
    const { membership } = await requirePermission(
      ctx,
      args.businessId,
      "view_inventory"
    );
    const items = await ctx.db
      .query("inventory")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .collect();
    // Cost prices are money figures. Roles that only sell or market
    // (sales rep, marketer) get the stock list without them.
    const seesCost =
      roleHasPermission(membership.role, "view_revenue") ||
      roleHasPermission(membership.role, "edit_inventory");
    const visible = seesCost ? items : items.map((i) => ({ ...i, costPrice: 0 }));
    return await Promise.all(visible.map((i) => withPhotoUrl(ctx, i)));
  },
});

export const get = query({
  args: { id: v.id("inventory") },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.id);
    if (!item) return null;
    const { membership } = await requirePermission(
      ctx,
      item.businessId,
      "view_inventory"
    );
    const seesCost =
      roleHasPermission(membership.role, "view_revenue") ||
      roleHasPermission(membership.role, "edit_inventory");
    return await withPhotoUrl(ctx, seesCost ? item : { ...item, costPrice: 0 });
  },
});

export const create = mutation({
  args: {
    businessId: v.id("businesses"),
    name: v.string(),
    sku: v.optional(v.string()),
    category: v.optional(v.string()),
    quantity: v.number(),
    unit: v.optional(v.string()),
    costPrice: v.number(),
    sellingPrice: v.number(),
    lowStockThreshold: v.optional(v.number()),
    producer: v.optional(v.string()),
    supplier: v.optional(v.string()),
    supplierId: v.optional(v.id("suppliers")),
    expiryDate: v.optional(v.number()),
    barcode: v.optional(v.string()),
    imageId: v.optional(v.id("_storage")),
    // "Money runs inventory": optionally record how this stock was paid for.
    recordCost: v.optional(
      v.union(
        v.literal("none"),
        v.literal("expense"),
        v.literal("borrowed"),
        v.literal("supplier_credit")
      )
    ),
    neighborId: v.optional(v.id("neighbors")), // when recordCost = borrowed
  },
  handler: async (ctx, args) => {
    const { user } = await requirePermission(
      ctx,
      args.businessId,
      "edit_inventory"
    );
    const now = Date.now();
    const { recordCost, neighborId, ...itemFields } = args;
    if (args.imageId) await checkPhoto(ctx, args.imageId);

    const itemId = await ctx.db.insert("inventory", {
      ...itemFields,
      unitsSold: 0,
      createdAt: now,
    });

    const totalCost = args.costPrice * args.quantity;

    if (recordCost === "expense" && totalCost > 0) {
      await ctx.db.insert("transactions", {
        businessId: args.businessId,
        type: "expense",
        amount: totalCost,
        description: `Stock purchase: ${args.quantity} ${args.unit || "pcs"} ${args.name}`,
        category: "stock_purchase",
        date: now,
        createdAt: now,
        createdBy: user._id,
      });
    } else if (recordCost === "borrowed" && neighborId && totalCost > 0) {
      const neighbor = await ctx.db.get(neighborId);
      if (neighbor) {
        await ctx.db.patch(neighborId, { iOwe: neighbor.iOwe + totalCost });
        await ctx.db.insert("neighborLedger", {
          businessId: args.businessId,
          neighborId,
          direction: "borrowed",
          amount: totalCost,
          goodsName: args.name,
          quantity: args.quantity,
          productId: itemId,
          note: "Stock taken on credit from neighbor",
          createdBy: user._id,
          createdAt: now,
        });
      }
    }

    if (recordCost === "supplier_credit" && totalCost > 0) {
      const supplierName = (args.supplier || "").trim();
      if (!supplierName) {
        throw new Error("Enter the supplier's name to record goods taken on credit");
      }
      let supplier = await ctx.db
        .query("suppliers")
        .withIndex("by_business_name", (q) =>
          q.eq("businessId", args.businessId).eq("name", supplierName)
        )
        .first();
      if (!supplier) {
        const id = await ctx.db.insert("suppliers", {
          businessId: args.businessId,
          name: supplierName,
          totalPurchased: 0,
          balanceOwed: 0,
          createdAt: now,
        });
        supplier = await ctx.db.get(id);
      }
      if (supplier) {
        await ctx.db.patch(supplier._id, {
          balanceOwed: (supplier.balanceOwed ?? 0) + totalCost,
          totalPurchased: supplier.totalPurchased + totalCost,
        });
        await ctx.db.insert("supplierLedger", {
          businessId: args.businessId,
          supplierId: supplier._id,
          kind: "credit",
          amount: totalCost,
          note: `${args.quantity} ${args.unit || "pcs"} ${args.name}`,
          createdBy: user._id,
          createdAt: now,
        });
      }
    }

    return itemId;
  },
});

export const update = mutation({
  args: {
    id: v.id("inventory"),
    name: v.optional(v.string()),
    sku: v.optional(v.string()),
    category: v.optional(v.string()),
    quantity: v.optional(v.number()),
    unit: v.optional(v.string()),
    costPrice: v.optional(v.number()),
    sellingPrice: v.optional(v.number()),
    lowStockThreshold: v.optional(v.number()),
    producer: v.optional(v.string()),
    supplier: v.optional(v.string()),
    supplierId: v.optional(v.id("suppliers")),
    expiryDate: v.optional(v.number()),
    imageId: v.optional(v.id("_storage")), // a new photo replaces the old one
    removePhoto: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Item not found");
    await requirePermission(ctx, item.businessId, "edit_inventory");
    const { id, removePhoto, ...patch } = args;
    if (patch.imageId) await checkPhoto(ctx, patch.imageId);
    const clean: Record<string, any> = Object.fromEntries(
      Object.entries(patch).filter(([_, v]) => v !== undefined)
    );
    // Replacing or removing the photo: delete the old file so it doesn't pile up
    const replacing = patch.imageId && patch.imageId !== item.imageId;
    if (item.imageId && (replacing || (removePhoto && !patch.imageId))) {
      await ctx.storage.delete(item.imageId);
    }
    if (removePhoto && !patch.imageId) clean.imageId = undefined;
    await ctx.db.patch(id, clean);
  },
});

export const adjustStock = mutation({
  args: { id: v.id("inventory"), delta: v.number() },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Item not found");
    await requirePermission(ctx, item.businessId, "edit_inventory");
    await ctx.db.patch(args.id, {
      quantity: Math.max(0, item.quantity + args.delta),
    });
  },
});

export const remove = mutation({
  args: { id: v.id("inventory") },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.id);
    if (!item) return;
    await requirePermission(ctx, item.businessId, "edit_inventory");
    if (item.imageId) await ctx.storage.delete(item.imageId);
    await ctx.db.delete(args.id);
  },
});

/**
 * Stock velocity: for each item, average daily units sold over the last N days,
 * and estimated days of stock remaining. Powers "running out soon" alerts.
 */
export const velocity = query({
  args: { businessId: v.id("businesses"), days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requirePermission(ctx, args.businessId, "view_inventory");
    const days = args.days ?? 14;
    const since = Date.now() - days * 24 * 60 * 60 * 1000;

    const items = await ctx.db
      .query("inventory")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .collect();

    const results = [];
    for (const item of items) {
      const movements = await ctx.db
        .query("stockMovements")
        .withIndex("by_product_date", (q) =>
          q.eq("productId", item._id).gte("createdAt", since)
        )
        .collect();
      const soldInWindow = movements.reduce((s, m) => s + m.quantity, 0);
      const perDay = soldInWindow / days;
      const daysLeft =
        perDay > 0 ? Math.floor(item.quantity / perDay) : null;
      results.push({
        _id: item._id,
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        soldInWindow,
        perDay: Math.round(perDay * 10) / 10,
        daysLeft, // null = no recent sales
      });
    }
    // Sort: items running out soonest first (nulls last)
    results.sort((a, b) => {
      if (a.daysLeft === null) return 1;
      if (b.daysLeft === null) return -1;
      return a.daysLeft - b.daysLeft;
    });
    return results;
  },
});

export const _internalList = internalQuery({
  args: { businessId: v.id("businesses") },
  handler: async (ctx, args) =>
    await ctx.db
      .query("inventory")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .collect(),
});

// Used by receipt confirmation to add/merge stock
export const _internalUpsertFromReceipt = internalMutation({
  args: {
    businessId: v.id("businesses"),
    name: v.string(),
    quantity: v.number(),
    costPrice: v.number(),
    sellingPrice: v.optional(v.number()),
    unit: v.optional(v.string()),
    supplier: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Try to find existing item by name
    const existing = await ctx.db
      .query("inventory")
      .withIndex("by_business_name", (q) =>
        q.eq("businessId", args.businessId).eq("name", args.name)
      )
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        quantity: existing.quantity + args.quantity,
        costPrice: args.costPrice || existing.costPrice,
        supplier: args.supplier ?? existing.supplier,
      });
      return existing._id;
    }
    return await ctx.db.insert("inventory", {
      businessId: args.businessId,
      name: args.name,
      quantity: args.quantity,
      costPrice: args.costPrice,
      sellingPrice: args.sellingPrice ?? Math.round(args.costPrice * 1.2),
      unit: args.unit ?? "pcs",
      supplier: args.supplier,
      lowStockThreshold: 5,
    });
  },
});

/**
 * Apply a physical stock count in one go. Records what the system expected
 * vs what was counted (with date/time and who counted), then sets quantities.
 */
export const applyStockCount = mutation({
  args: {
    businessId: v.id("businesses"),
    note: v.optional(v.string()),
    lines: v.array(
      v.object({ productId: v.id("inventory"), counted: v.number() })
    ),
  },
  handler: async (ctx, args) => {
    const { user } = await requirePermission(
      ctx,
      args.businessId,
      "edit_inventory"
    );
    if (args.lines.length === 0) throw new Error("Nothing was counted");

    const now = Date.now();
    const recorded = [];
    let itemsChanged = 0;
    let shortageValue = 0;
    let surplusValue = 0;

    for (const line of args.lines) {
      const item = await ctx.db.get(line.productId);
      if (!item || item.businessId !== args.businessId) continue;
      const counted = Math.max(0, line.counted);
      const diff = counted - item.quantity;
      if (diff !== 0) {
        itemsChanged++;
        if (diff < 0) shortageValue += -diff * item.costPrice;
        else surplusValue += diff * item.costPrice;
        await ctx.db.patch(line.productId, { quantity: counted });
      }
      recorded.push({
        productId: line.productId,
        name: item.name,
        expected: item.quantity,
        counted,
      });
    }

    await ctx.db.insert("stockCounts", {
      businessId: args.businessId,
      countedBy: user._id,
      note: args.note,
      itemsCounted: recorded.length,
      itemsChanged,
      shortageValue,
      surplusValue,
      lines: recorded,
      createdAt: now,
    });

    return {
      itemsCounted: recorded.length,
      itemsChanged,
      shortageValue,
      surplusValue,
    };
  },
});

export const stockCounts = query({
  args: { businessId: v.id("businesses") },
  handler: async (ctx, args) => {
    await requirePermission(ctx, args.businessId, "view_inventory");
    const counts = await ctx.db
      .query("stockCounts")
      .withIndex("by_business", (q) => q.eq("businessId", args.businessId))
      .order("desc")
      .take(10);
    return await Promise.all(
      counts.map(async (c) => {
        const u = await ctx.db.get(c.countedBy);
        return { ...c, countedByName: u?.name || u?.email || "Someone" };
      })
    );
  },
});
