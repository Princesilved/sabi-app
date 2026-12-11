"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useBusiness } from "@/components/dashboard/business-context";
import { formatNaira, nairaToKobo, koboToNaira } from "@/lib/currency";
import { formatDateTime } from "@/lib/utils";
import { printReceipt, receiptText, whatsappLink } from "@/lib/share";
import { AddTransactionDialog } from "@/components/dashboard/add-transaction-dialog";
import { toast } from "sonner";
import {
  Plus,
  ArrowUpRight,
  ArrowDownRight,
  Trash2,
  X,
  AlertTriangle,
  Search,
  Pencil,
  Undo2,
  Printer,
  MessageCircle,
  ChevronRight,
} from "lucide-react";

type Range = "all" | "today" | "7d" | "30d" | "custom";

const PAYMENT_METHODS = ["cash", "transfer", "pos", "credit"];

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

/** Profit on a sale: selling minus cost on each item, less any discount. */
function saleProfit(t: any): number | null {
  if (t.type !== "revenue" || t.returnOf || !Array.isArray(t.items)) return null;
  if (!t.items.some((it: any) => it.costPrice)) return null;
  return (
    t.items.reduce(
      (p: number, it: any) => p + (it.unitPrice - (it.costPrice || 0)) * it.quantity,
      0
    ) - (t.discount || 0)
  );
}

export default function TransactionsPage() {
  const { businessId, can } = useBusiness();
  const [filter, setFilter] = useState<"all" | "revenue" | "expense">("all");
  const [range, setRange] = useState<Range>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  // Wait until typing pauses before searching
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const window_ = useMemo(() => {
    const today = startOfDay(new Date());
    const DAY = 24 * 60 * 60 * 1000;
    if (range === "today") return { from: today, to: undefined };
    if (range === "7d") return { from: today - 6 * DAY, to: undefined };
    if (range === "30d") return { from: today - 29 * DAY, to: undefined };
    if (range === "custom") {
      return {
        from: fromDate ? startOfDay(new Date(fromDate + "T00:00")) : undefined,
        to: toDate ? startOfDay(new Date(toDate + "T00:00")) + DAY - 1 : undefined,
      };
    }
    return { from: undefined, to: undefined };
  }, [range, fromDate, toDate]);

  const transactions = useQuery(
    api.transactions.list,
    businessId
      ? {
          businessId,
          limit: 300,
          type: filter === "all" ? undefined : filter,
          from: window_.from,
          to: window_.to,
          search: search || undefined,
        }
      : "skip"
  );

  if (!businessId) return null;

  const open = transactions?.find((t: any) => t._id === openId) ?? null;
  const totalIn = (transactions || [])
    .filter((t: any) => t.type === "revenue" && t.category !== "debt_payment")
    .reduce((s: number, t: any) => s + t.amount, 0);
  const totalOut = (transactions || [])
    .filter((t: any) => t.type === "expense")
    .reduce((s: number, t: any) => s + t.amount, 0);
  const narrowed = range !== "all" || !!search || filter !== "all";

  const chip = (active: boolean) => ({
    borderColor: active ? "var(--jollof)" : "var(--border)",
    background: active ? "rgba(212,70,33,0.06)" : "transparent",
  });

  return (
    <div className="px-6 lg:px-10 py-8 max-w-6xl">
      <div className="flex items-end justify-between mb-8 flex-wrap gap-4">
        <div>
          <div className="text-xs uppercase tracking-widest text-jollof font-medium mb-2">
            Transactions
          </div>
          <h1 className="font-display text-5xl leading-none">
            Every <span className="italic">naira,</span> in and out.
          </h1>
        </div>
        {(can("log_revenue") || can("log_expense")) && (
          <button onClick={() => setAddOpen(true)} className="sabi-btn-jollof">
            <Plus className="w-4 h-4" /> New transaction
          </button>
        )}
      </div>

      {/* Search + date */}
      <div className="flex flex-wrap gap-2 mb-4">
        <div className="relative flex-1 min-w-[220px]">
          <Search
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
            style={{ color: "var(--text-muted)" }}
          />
          <input
            className="sabi-input !pl-9"
            placeholder="Search by customer, item or description…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
        {(
          [
            ["all", "All time"],
            ["today", "Today"],
            ["7d", "7 days"],
            ["30d", "30 days"],
            ["custom", "Pick dates"],
          ] as [Range, string][]
        ).map(([value, label]) => (
          <button
            key={value}
            onClick={() => setRange(value)}
            className="px-3 py-2 rounded-full text-xs border transition"
            style={chip(range === value)}
          >
            {label}
          </button>
        ))}
      </div>
      {range === "custom" && (
        <div className="flex flex-wrap items-center gap-2 mb-4 text-sm">
          <span className="text-[var(--text-muted)]">From</span>
          <input
            type="date"
            className="sabi-input !w-auto !py-2"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
          <span className="text-[var(--text-muted)]">to</span>
          <input
            type="date"
            className="sabi-input !w-auto !py-2"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
        </div>
      )}

      {/* Filter tabs */}
      <div className="flex gap-2 mb-4 border-b border-ink/10">
        {(["all", "revenue", "expense"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-4 py-3 text-sm font-medium border-b-2 transition ${
              filter === f
                ? "border-jollof text-ink"
                : "border-transparent text-ink/50 hover:text-ink"
            }`}
          >
            {f === "all" ? "All" : f === "revenue" ? "Sales / Revenue" : "Expenses"}
          </button>
        ))}
      </div>

      {narrowed && transactions && transactions.length > 0 && (
        <div className="text-sm text-[var(--text-muted)] mb-4">
          {transactions.length} shown
          {filter !== "expense" && (
            <>
              {" · sales "}
              <span style={{ color: "var(--moss)" }}>{formatNaira(totalIn)}</span>
            </>
          )}
          {filter !== "revenue" && (
            <>
              {" · expenses "}
              <span className="text-jollof">{formatNaira(totalOut)}</span>
            </>
          )}
        </div>
      )}

      {/* List */}
      <div className="sabi-card !p-0 overflow-hidden">
        {transactions === undefined && (
          <div className="p-8 text-center text-ink/50 text-sm">Loading…</div>
        )}
        {transactions && transactions.length === 0 && (
          <div className="p-12 text-center">
            <div className="font-display text-2xl mb-2">
              {narrowed ? "Nothing matches." : "No transactions yet."}
            </div>
            <p className="text-ink/50 text-sm">
              {narrowed
                ? "Try a different search or a wider date range."
                : 'Click "New transaction" to log your first sale or expense.'}
            </p>
          </div>
        )}
        {transactions && transactions.length > 0 && (
          <div className="divide-y divide-ink/8">
            {transactions.map((t: any) => {
              const isReturn = !!t.returnOf;
              const positive = t.type === "revenue" && !isReturn;
              const profit = saleProfit(t);
              return (
                <button
                  key={t._id}
                  onClick={() => setOpenId(t._id)}
                  className="w-full text-left flex items-center justify-between px-5 py-4 hover:bg-cream-deep/30 transition"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                        positive ? "bg-moss/15 text-moss" : "bg-jollof/15 text-jollof"
                      }`}
                    >
                      {isReturn ? (
                        <Undo2 className="w-4 h-4" />
                      ) : positive ? (
                        <ArrowUpRight className="w-4 h-4" />
                      ) : (
                        <ArrowDownRight className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="font-medium truncate">{t.description}</div>
                      <div className="text-xs text-ink/50 flex gap-2 mt-0.5 flex-wrap">
                        <span>{t.category?.replace("_", " ") || "—"}</span>
                        {t.paymentMethod && (
                          <>
                            <span>·</span>
                            <span>{t.paymentMethod}</span>
                          </>
                        )}
                        {t.customerName && (
                          <>
                            <span>·</span>
                            <span>{t.customerName}</span>
                          </>
                        )}
                        <span>·</span>
                        <span>{formatDateTime(t.date)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 ml-3">
                    <div className="text-right">
                      <div
                        className={`font-display text-xl ${
                          positive ? "text-moss" : "text-jollof"
                        }`}
                      >
                        {positive ? "+" : "−"}
                        {formatNaira(Math.abs(t.amount))}
                      </div>
                      {profit !== null && (
                        <div
                          className="text-xs mt-0.5"
                          style={{ color: "var(--text-muted)" }}
                        >
                          profit{" "}
                          <span
                            style={{
                              color: profit >= 0 ? "var(--moss)" : "var(--jollof)",
                            }}
                          >
                            {formatNaira(profit)}
                          </span>
                        </div>
                      )}
                    </div>
                    <ChevronRight
                      className="w-4 h-4"
                      style={{ color: "var(--text-muted)" }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <AddTransactionDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        businessId={businessId}
      />

      {open && <TransactionDialog txn={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------

type Mode = "view" | "edit" | "return" | "delete";

function toLocalInput(ts: number): string {
  const d = new Date(ts - new Date(ts).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}

function TransactionDialog({ txn, onClose }: { txn: any; onClose: () => void }) {
  const { can, businessName } = useBusiness();
  const me = useQuery(api.users.me);
  const [mode, setMode] = useState<Mode>("view");

  const isReturn = !!txn.returnOf;
  const isSale = txn.type === "revenue" && !isReturn && txn.category !== "debt_payment";
  const positive = txn.type === "revenue" && !isReturn;
  const profit = saleProfit(txn);
  const hasItems = Array.isArray(txn.items) && txn.items.length > 0;
  const receipt = {
    businessName: businessName || "Receipt",
    businessPhone: me?.phone,
    txn,
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/40 backdrop-blur-sm overflow-y-auto py-8">
      <div
        className="rounded-2xl w-full max-w-md p-6 shadow-2xl animate-rise my-auto"
        style={{ background: "var(--paper)" }}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-3xl">
            {mode === "edit"
              ? "Edit log"
              : mode === "return"
              ? "Record a return"
              : mode === "delete"
              ? "Delete this log?"
              : isReturn
              ? "Return"
              : isSale
              ? "Sale"
              : txn.type === "expense"
              ? "Expense"
              : "Payment"}
          </h2>
          <button onClick={onClose} className="text-[var(--text-muted)]">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* The entry */}
        {(mode === "view" || mode === "delete") && (
          <div className="rounded-xl p-4 mb-4" style={{ background: "var(--bg-deep)" }}>
            <div className="flex justify-between items-start gap-3">
              <div className="min-w-0">
                <div className="font-medium">{txn.description}</div>
                <div className="text-xs text-[var(--text-muted)] mt-1">
                  {txn.category?.replace("_", " ") || "—"}
                  {txn.paymentMethod ? ` · ${txn.paymentMethod}` : ""}
                  {txn.customerName ? ` · ${txn.customerName}` : ""}
                  {" · "}
                  {formatDateTime(txn.date)}
                </div>
              </div>
              <div
                className="font-display text-2xl shrink-0"
                style={{ color: positive ? "var(--moss)" : "var(--jollof)" }}
              >
                {positive ? "+" : "−"}
                {formatNaira(Math.abs(txn.amount))}
              </div>
            </div>
            {hasItems && (
              <div
                className="mt-3 pt-3 text-xs space-y-0.5"
                style={{ borderTop: "1px solid var(--border)" }}
              >
                {txn.items.map((it: any, i: number) => (
                  <div key={i} className="flex justify-between text-[var(--text-muted)]">
                    <span>
                      {it.quantity} × {it.name}
                    </span>
                    <span>{formatNaira(it.unitPrice * it.quantity)}</span>
                  </div>
                ))}
                {txn.discount ? (
                  <div className="flex justify-between text-jollof">
                    <span>Discount</span>
                    <span>−{formatNaira(txn.discount)}</span>
                  </div>
                ) : null}
                {profit !== null && (
                  <div className="flex justify-between pt-1">
                    <span>Profit on this sale</span>
                    <span style={{ color: profit >= 0 ? "var(--moss)" : "var(--jollof)" }}>
                      {formatNaira(profit)}
                    </span>
                  </div>
                )}
              </div>
            )}
            {txn.notes && (
              <p className="text-xs text-[var(--text-muted)] mt-2">Note: {txn.notes}</p>
            )}
          </div>
        )}

        {mode === "view" && (
          <div className="space-y-2">
            {(isSale || isReturn) && (
              <div className="grid grid-cols-2 gap-2">
                <a
                  href={whatsappLink(txn.customerPhone, receiptText(receipt))}
                  target="_blank"
                  rel="noreferrer"
                  className="sabi-btn-secondary text-xs"
                >
                  <MessageCircle className="w-4 h-4" /> Send receipt
                </a>
                <button
                  onClick={() => {
                    if (!printReceipt(receipt)) toast.error("Allow pop-ups to print");
                  }}
                  className="sabi-btn-secondary text-xs"
                >
                  <Printer className="w-4 h-4" /> Print receipt
                </button>
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              {can("edit_transaction") && !isReturn && (
                <button onClick={() => setMode("edit")} className="sabi-btn-secondary text-xs">
                  <Pencil className="w-4 h-4" /> Edit
                </button>
              )}
              {can("edit_transaction") && isSale && hasItems && (
                <button onClick={() => setMode("return")} className="sabi-btn-secondary text-xs">
                  <Undo2 className="w-4 h-4" /> Return
                </button>
              )}
              {can("delete_transaction") && (
                <button
                  onClick={() => setMode("delete")}
                  className="sabi-btn-secondary text-xs"
                  style={{ borderColor: "var(--jollof)", color: "var(--jollof)" }}
                >
                  <Trash2 className="w-4 h-4" /> Delete
                </button>
              )}
            </div>
          </div>
        )}

        {mode === "edit" && <EditForm txn={txn} onDone={onClose} onBack={() => setMode("view")} />}
        {mode === "return" && (
          <ReturnForm txn={txn} onDone={onClose} onBack={() => setMode("view")} />
        )}
        {mode === "delete" && (
          <DeleteReview txn={txn} onDone={onClose} onBack={() => setMode("view")} />
        )}
      </div>
    </div>
  );
}

function EditForm({
  txn,
  onDone,
  onBack,
}: {
  txn: any;
  onDone: () => void;
  onBack: () => void;
}) {
  const update = useMutation(api.transactions.update);
  const isExpense = txn.type === "expense";
  const [description, setDescription] = useState<string>(txn.description);
  const [amount, setAmount] = useState<string>(String(koboToNaira(txn.amount)));
  const [category, setCategory] = useState<string>(txn.category || "");
  const [paymentMethod, setPaymentMethod] = useState<string>(txn.paymentMethod || "");
  const [date, setDate] = useState<string>(toLocalInput(txn.date));
  const [notes, setNotes] = useState<string>(txn.notes || "");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await update({
        id: txn._id,
        description,
        category,
        paymentMethod,
        notes,
        date: date ? new Date(date).getTime() : undefined,
        amount: isExpense ? nairaToKobo(amount) : undefined,
      });
      toast.success("Log updated");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Could not save");
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <label className="sabi-label">Description</label>
        <input
          className="sabi-input"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      {isExpense ? (
        <div>
          <label className="sabi-label">Amount (₦)</label>
          <input
            type="number"
            step={1000}
            className="sabi-input"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
      ) : (
        <p className="text-xs text-[var(--text-muted)]">
          A sale's amount comes from the items sold. To change what was sold,
          record a return, or delete this sale and enter it again.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        {isExpense && (
          <div>
            <label className="sabi-label">Category</label>
            <input
              className="sabi-input"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </div>
        )}
        <div>
          <label className="sabi-label">Payment</label>
          <select
            className="sabi-input capitalize"
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
          >
            <option value="">Not set</option>
            {PAYMENT_METHODS.filter((p) => !isExpense || p !== "credit").map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <label className="sabi-label">Date and time</label>
        <input
          type="datetime-local"
          className="sabi-input"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
      <div>
        <label className="sabi-label">Note</label>
        <input
          className="sabi-input"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional"
        />
      </div>
      <p className="text-xs text-[var(--text-muted)]">
        Changes are recorded in the activity history.
      </p>
      <div className="flex gap-3 pt-1">
        <button onClick={onBack} className="sabi-btn-secondary flex-1">
          Back
        </button>
        <button onClick={save} disabled={saving} className="sabi-btn-jollof flex-1">
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </div>
  );
}

function ReturnForm({
  txn,
  onDone,
  onBack,
}: {
  txn: any;
  onDone: () => void;
  onBack: () => void;
}) {
  const recordReturn = useMutation(api.transactions.recordReturn);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [refundMethod, setRefundMethod] = useState("cash");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const lines = txn.items
    .map((it: any, index: number) => ({
      index,
      quantity: Math.min(Math.max(0, Number(qty[index]) || 0), it.quantity),
      unitPrice: it.unitPrice,
    }))
    .filter((l: any) => l.quantity > 0);
  const gross = lines.reduce((s: number, l: any) => s + l.unitPrice * l.quantity, 0);
  const saleGross = txn.items.reduce(
    (s: number, it: any) => s + it.unitPrice * it.quantity,
    0
  );
  const refund =
    gross - (txn.discount && saleGross ? Math.round((txn.discount * gross) / saleGross) : 0);

  const save = async () => {
    if (lines.length === 0) return toast.error("Enter how many are coming back");
    setSaving(true);
    try {
      const res = await recordReturn({
        transactionId: txn._id,
        items: lines.map((l: any) => ({ index: l.index, quantity: l.quantity })),
        refundMethod: txn.isCredit ? undefined : refundMethod,
        note: note || undefined,
      });
      toast.success(`Return recorded: ${formatNaira(res.refund)}`);
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Could not record the return");
      setSaving(false);
    }
  };

  return (
    <div>
      <p className="text-sm text-[var(--text-muted)] mb-3">
        How many of each item is the customer bringing back?
      </p>
      <div className="space-y-2 mb-4">
        {txn.items.map((it: any, i: number) => (
          <div key={i} className="flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="text-sm truncate">{it.name}</div>
              <div className="text-xs text-[var(--text-muted)]">
                sold {it.quantity} @ {formatNaira(it.unitPrice)}
              </div>
            </div>
            <input
              type="number"
              min={0}
              max={it.quantity}
              inputMode="numeric"
              className="sabi-input !w-20 !py-2 text-center"
              placeholder="0"
              value={qty[i] ?? ""}
              onChange={(e) => setQty((q) => ({ ...q, [i]: e.target.value }))}
            />
          </div>
        ))}
      </div>
      {txn.isCredit ? (
        <p className="text-xs text-[var(--text-muted)] mb-3">
          This sale was on credit, so the amount comes off what{" "}
          {txn.customerName || "the customer"} owes. No cash goes out.
        </p>
      ) : (
        <div className="mb-3">
          <label className="sabi-label">Refund paid by</label>
          <div className="flex gap-2">
            {["cash", "transfer", "pos"].map((p) => (
              <button
                key={p}
                onClick={() => setRefundMethod(p)}
                className="px-3 py-1.5 rounded-full text-xs border capitalize"
                style={
                  refundMethod === p
                    ? { background: "var(--jollof)", color: "#fff", borderColor: "var(--jollof)" }
                    : { borderColor: "var(--border)" }
                }
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      )}
      <input
        className="sabi-input mb-4"
        placeholder="Reason (optional), e.g. damaged, wrong size"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div
        className="flex items-center justify-between mb-4 pt-3"
        style={{ borderTop: "1px solid var(--border)" }}
      >
        <span className="text-sm text-[var(--text-muted)]">
          {txn.isCredit ? "Comes off their debt" : "Refund to customer"}
        </span>
        <span className="font-display text-2xl text-jollof">{formatNaira(refund)}</span>
      </div>
      <p className="text-xs text-[var(--text-muted)] mb-4">
        The goods go back into your stock and this sale's revenue is reduced.
      </p>
      <div className="flex gap-3">
        <button onClick={onBack} className="sabi-btn-secondary flex-1">
          Back
        </button>
        <button onClick={save} disabled={saving} className="sabi-btn-jollof flex-1">
          {saving ? "Saving…" : "Record return"}
        </button>
      </div>
    </div>
  );
}

function DeleteReview({
  txn,
  onDone,
  onBack,
}: {
  txn: any;
  onDone: () => void;
  onBack: () => void;
}) {
  const removeTxn = useMutation(api.transactions.remove);
  const [deleting, setDeleting] = useState(false);

  const isReturn = !!txn.returnOf;
  const touchesStock =
    txn.type === "revenue" &&
    txn.stockSource !== "borrowed" &&
    Array.isArray(txn.items) &&
    txn.items.some((it: any) => it.productId);

  const effects: string[] = [];
  if (touchesStock) {
    effects.push(
      isReturn
        ? "the returned goods will come off your stock again"
        : "the goods will go back into your stock"
    );
  }
  if (txn.category === "debt_payment" && txn.customerName) {
    effects.push(`${txn.customerName} will owe this amount again`);
  } else if (txn.customerName) {
    effects.push(
      `${txn.customerName}'s spend${txn.isCredit ? " and debt" : ""} will be put back as it was`
    );
  }
  if (txn.neighborId) effects.push("the related neighbor borrow will be cancelled");

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await removeTxn({ id: txn._id });
      toast.success("Log deleted");
      onDone();
    } catch (e: any) {
      toast.error(e.message || "Could not delete");
      setDeleting(false);
    }
  };

  return (
    <div>
      <p className="text-sm text-[var(--text-muted)] mb-3">
        Check it is the right one. Deleting can't be undone, and it is recorded
        in the activity history with your name.
      </p>
      {effects.length > 0 && (
        <div className="rounded-xl p-3 mb-4 text-xs flex items-start gap-2 bg-jollof/10 text-jollof">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>When you delete this, {effects.join(", ")}.</div>
        </div>
      )}
      <div className="flex gap-3">
        <button onClick={onBack} className="sabi-btn-secondary flex-1">
          Keep it
        </button>
        <button onClick={handleDelete} disabled={deleting} className="sabi-btn-jollof flex-1">
          {deleting ? "Deleting…" : "Delete log"}
        </button>
      </div>
    </div>
  );
}
