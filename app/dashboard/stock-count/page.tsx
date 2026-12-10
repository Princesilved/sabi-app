"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useBusiness } from "@/components/dashboard/business-context";
import { formatNaira } from "@/lib/currency";
import { toast } from "sonner";
import { Check, ClipboardCheck, Eye, EyeOff, Minus, Plus, Search } from "lucide-react";

function dateTime(ts: number) {
  return new Date(ts).toLocaleString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function StockCountPage() {
  const { businessId, can } = useBusiness();
  const items = useQuery(
    api.inventory.list,
    businessId && can("view_inventory") ? { businessId } : "skip"
  );
  const history = useQuery(
    api.inventory.stockCounts,
    businessId && can("view_inventory") ? { businessId } : "skip"
  );
  const applyCount = useMutation(api.inventory.applyStockCount);

  // productId -> counted quantity (as typed)
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [onlyUncounted, setOnlyUncounted] = useState(false);
  const [blind, setBlind] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const sorted = useMemo(
    () => [...(items || [])].sort((a: any, b: any) => a.name.localeCompare(b.name)),
    [items]
  );

  if (!businessId) return null;

  if (!can("edit_inventory")) {
    return (
      <div className="px-6 lg:px-10 py-8 max-w-3xl">
        <h1 className="font-display text-4xl mb-3">Stock Count</h1>
        <p className="text-[var(--text-muted)]">
          Your role doesn't include counting stock.
        </p>
      </div>
    );
  }

  const isCounted = (id: string) => counts[id] !== undefined && counts[id] !== "";
  const visible = sorted.filter(
    (i: any) =>
      i.name.toLowerCase().includes(search.toLowerCase()) &&
      (!onlyUncounted || !isCounted(i._id))
  );

  const countedItems = sorted.filter((i: any) => isCounted(i._id));
  const differences = countedItems.filter(
    (i: any) => Number(counts[i._id]) !== i.quantity
  );
  const shortage = differences.reduce((s: number, i: any) => {
    const diff = Number(counts[i._id]) - i.quantity;
    return diff < 0 ? s + -diff * i.costPrice : s;
  }, 0);

  const setCount = (id: string, value: string) =>
    setCounts((prev) => ({ ...prev, [id]: value }));
  const bump = (item: any, delta: number) => {
    const current = isCounted(item._id) ? Number(counts[item._id]) : item.quantity;
    setCount(item._id, String(Math.max(0, current + delta)));
  };
  const markAllSame = () => {
    const next = { ...counts };
    for (const i of visible) if (!isCounted(i._id)) next[i._id] = String(i.quantity);
    setCounts(next);
  };

  const handleApply = async () => {
    if (countedItems.length === 0) return toast.error("Count at least one item");
    const msg =
      differences.length === 0
        ? `Save this count? All ${countedItems.length} items match the records.`
        : `Save this count? ${differences.length} item(s) will be corrected to what you counted.`;
    if (!confirm(msg)) return;
    setSaving(true);
    try {
      const res = await applyCount({
        businessId,
        note: note.trim() || undefined,
        lines: countedItems.map((i: any) => ({
          productId: i._id,
          counted: Number(counts[i._id]) || 0,
        })),
      });
      toast.success(
        res.itemsChanged === 0
          ? "Count saved. Everything matched."
          : `Count saved. ${res.itemsChanged} item(s) corrected.`
      );
      setCounts({});
      setNote("");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="px-6 lg:px-10 py-8 max-w-4xl pb-40">
      <div className="mb-6">
        <div className="text-xs uppercase tracking-widest text-jollof font-medium mb-2">
          Stock Count
        </div>
        <h1 className="font-display text-5xl leading-none">
          Count fast. <span className="italic">Catch what's missing.</span>
        </h1>
        <p className="text-[var(--text-muted)] text-sm mt-3 max-w-lg">
          Walk the shelves and type what you see. Tap the tick when the number is
          right. Only the differences get changed, and every count is kept with
          its date, time and who counted.
        </p>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap gap-2 mb-4">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
            style={{ color: "var(--text-muted)" }}
          />
          <input
            className="sabi-input !pl-9"
            placeholder="Find an item…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <button
          onClick={() => setOnlyUncounted((v) => !v)}
          className="sabi-btn-secondary text-xs"
          style={onlyUncounted ? { borderColor: "var(--jollof)", color: "var(--jollof)" } : undefined}
        >
          {onlyUncounted ? "Showing: not yet counted" : "Show: all items"}
        </button>
        <button
          onClick={() => setBlind((v) => !v)}
          className="sabi-btn-secondary text-xs"
          title="Hide the recorded quantity so whoever counts can't just copy it"
        >
          {blind ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          {blind ? "Recorded qty hidden" : "Recorded qty shown"}
        </button>
        {!blind && (
          <button onClick={markAllSame} className="sabi-btn-secondary text-xs">
            <Check className="w-4 h-4" /> Mark the rest as correct
          </button>
        )}
      </div>

      {/* Items */}
      <div className="sabi-card !p-0 overflow-hidden mb-8">
        {items === undefined && (
          <div className="p-8 text-center text-[var(--text-muted)] text-sm">Loading…</div>
        )}
        {items && items.length === 0 && (
          <div className="p-10 text-center text-[var(--text-muted)] text-sm">
            No inventory yet. Add items on the Inventory page first.
          </div>
        )}
        {visible.map((item: any) => {
          const counted = isCounted(item._id);
          const diff = counted ? Number(counts[item._id]) - item.quantity : 0;
          return (
            <div
              key={item._id}
              className="flex items-center gap-3 px-4 py-3"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">{item.name}</div>
                <div className="text-xs text-[var(--text-muted)]">
                  {blind ? item.unit || "pcs" : `Records say ${item.quantity} ${item.unit || "pcs"}`}
                  {counted && diff !== 0 && (
                    <span className="ml-2 font-medium" style={{ color: diff < 0 ? "var(--jollof)" : "var(--moss)" }}>
                      {diff > 0 ? `+${diff} extra` : `${-diff} missing`}
                    </span>
                  )}
                  {counted && diff === 0 && (
                    <span className="ml-2" style={{ color: "var(--moss)" }}>
                      matches
                    </span>
                  )}
                </div>
              </div>
              <button
                onClick={() => bump(item, -1)}
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                style={{ border: "1px solid var(--border-strong)" }}
                aria-label="one less"
              >
                <Minus className="w-4 h-4" />
              </button>
              <input
                type="number"
                inputMode="numeric"
                className="sabi-input !w-20 !px-2 text-center font-display text-xl"
                placeholder="?"
                value={counts[item._id] ?? ""}
                onChange={(e) => setCount(item._id, e.target.value)}
              />
              <button
                onClick={() => bump(item, 1)}
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                style={{ border: "1px solid var(--border-strong)" }}
                aria-label="one more"
              >
                <Plus className="w-4 h-4" />
              </button>
              {!blind && (
                <button
                  onClick={() => setCount(item._id, String(item.quantity))}
                  className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                  style={
                    counted && diff === 0
                      ? { background: "var(--moss)", color: "#fff" }
                      : { border: "1px solid var(--border-strong)" }
                  }
                  title="The recorded number is correct"
                  aria-label="correct"
                >
                  <Check className="w-4 h-4" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* History */}
      {history && history.length > 0 && (
        <div className="sabi-card">
          <h2 className="font-display text-2xl mb-3">Past counts</h2>
          {history.map((c: any) => (
            <div
              key={c._id}
              className="py-3 text-sm"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              <div className="flex justify-between gap-3 flex-wrap">
                <span className="font-medium">{dateTime(c.createdAt)}</span>
                <span className="text-[var(--text-muted)]">by {c.countedByName}</span>
              </div>
              <div className="text-xs text-[var(--text-muted)] mt-1">
                {c.itemsCounted} counted · {c.itemsChanged} corrected
                {c.shortageValue > 0 && (
                  <span className="text-jollof"> · {formatNaira(c.shortageValue)} missing</span>
                )}
                {c.surplusValue > 0 && <span> · {formatNaira(c.surplusValue)} extra found</span>}
                {c.note ? ` · ${c.note}` : ""}
              </div>
              {c.lines.filter((l: any) => l.expected !== l.counted).length > 0 && (
                <div className="text-xs mt-1">
                  {c.lines
                    .filter((l: any) => l.expected !== l.counted)
                    .slice(0, 6)
                    .map((l: any) => `${l.name}: ${l.expected} → ${l.counted}`)
                    .join(" · ")}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Sticky summary */}
      {countedItems.length > 0 && (
        <div
          className="fixed bottom-16 lg:bottom-0 left-0 lg:left-64 right-0 z-20 px-6 py-4"
          style={{ background: "var(--paper)", borderTop: "1px solid var(--border)" }}
        >
          <div className="max-w-4xl flex flex-wrap items-center gap-3">
            <div className="text-sm flex-1 min-w-[180px]">
              <span className="font-medium">
                {countedItems.length} of {sorted.length} counted
              </span>
              <span className="text-[var(--text-muted)]">
                {" · "}
                {differences.length} difference{differences.length === 1 ? "" : "s"}
                {shortage > 0 && can("view_revenue") && (
                  <span className="text-jollof"> · {formatNaira(shortage)} missing</span>
                )}
              </span>
            </div>
            <input
              className="sabi-input !w-auto flex-1 min-w-[140px] !py-2 text-sm"
              placeholder="Note (optional), e.g. month-end count"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <button onClick={handleApply} disabled={saving} className="sabi-btn-jollof">
              <ClipboardCheck className="w-4 h-4" />
              {saving ? "Saving…" : "Save count"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
