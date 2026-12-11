"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useBusiness } from "@/components/dashboard/business-context";
import { formatNaira } from "@/lib/currency";
import { formatDateTime } from "@/lib/utils";
import { AddTransactionDialog } from "@/components/dashboard/add-transaction-dialog";
import { toast } from "sonner";
import {
  Plus,
  ArrowUpRight,
  ArrowDownRight,
  Trash2,
  X,
  AlertTriangle,
} from "lucide-react";

export default function TransactionsPage() {
  const { businessId, can } = useBusiness();
  const [filter, setFilter] = useState<"all" | "revenue" | "expense">("all");
  const [addOpen, setAddOpen] = useState(false);
  const [toDelete, setToDelete] = useState<any>(null);

  const transactions = useQuery(
    api.transactions.list,
    businessId
      ? {
          businessId,
          limit: 200,
          type: filter === "all" ? undefined : filter,
        }
      : "skip"
  );

  const canDelete = can("delete_transaction");

  if (!businessId) return null;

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
        <button onClick={() => setAddOpen(true)} className="sabi-btn-jollof">
          <Plus className="w-4 h-4" /> New transaction
        </button>
      </div>

      {/* Filter tabs */}
      <div className="flex gap-2 mb-6 border-b border-ink/10">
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

      {/* List */}
      <div className="sabi-card !p-0 overflow-hidden">
        {transactions === undefined && (
          <div className="p-8 text-center text-ink/50 text-sm">Loading…</div>
        )}
        {transactions && transactions.length === 0 && (
          <div className="p-12 text-center">
            <div className="font-display text-2xl mb-2">No transactions yet.</div>
            <p className="text-ink/50 text-sm mb-5">
              Click "New transaction" to log your first sale or expense.
            </p>
          </div>
        )}
        {transactions && transactions.length > 0 && (
          <div className="divide-y divide-ink/8">
            {transactions.map((t: any) => (
              <div
                key={t._id}
                className="flex items-center justify-between px-5 py-4 hover:bg-cream-deep/30 transition group"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                      t.type === "revenue"
                        ? "bg-moss/15 text-moss"
                        : "bg-jollof/15 text-jollof"
                    }`}
                  >
                    {t.type === "revenue" ? (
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
                        t.type === "revenue" ? "text-moss" : "text-jollof"
                      }`}
                    >
                      {t.type === "revenue" ? "+" : "−"}
                      {formatNaira(t.amount)}
                    </div>
                    {t.type === "revenue" &&
                      Array.isArray(t.items) &&
                      t.items.some((it: any) => it.costPrice) && (
                        <div
                          className="text-xs mt-0.5"
                          style={{ color: "var(--text-muted)" }}
                        >
                          profit{" "}
                          <span style={{ color: "var(--moss)" }}>
                            {formatNaira(
                              t.items.reduce(
                                (p: number, it: any) =>
                                  p +
                                  (it.unitPrice - (it.costPrice || 0)) *
                                    it.quantity,
                                0
                              )
                            )}
                          </span>
                        </div>
                      )}
                  </div>
                  {canDelete && (
                    <button
                      onClick={() => setToDelete(t)}
                      className="p-2 rounded-full text-ink/30 hover:text-jollof hover:bg-jollof/10 transition lg:opacity-0 lg:group-hover:opacity-100"
                      title="Delete this log"
                      aria-label="Delete this log"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <AddTransactionDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        businessId={businessId}
      />

      {toDelete && (
        <DeleteReviewDialog txn={toDelete} onClose={() => setToDelete(null)} />
      )}
    </div>
  );
}

function DeleteReviewDialog({
  txn,
  onClose,
}: {
  txn: any;
  onClose: () => void;
}) {
  const removeTxn = useMutation(api.transactions.remove);
  const [deleting, setDeleting] = useState(false);

  const isSale = txn.type === "revenue";
  const fromStock =
    isSale &&
    txn.stockSource !== "borrowed" &&
    Array.isArray(txn.items) &&
    txn.items.some((it: any) => it.productId);

  const effects: string[] = [];
  if (fromStock) effects.push("the goods will go back into your stock");
  if (txn.customerName)
    effects.push(`${txn.customerName}'s spend${txn.isCredit ? " and debt" : ""} will be rolled back`);
  if (txn.neighborId) effects.push("the related neighbor borrow will be cancelled");

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await removeTxn({ id: txn._id });
      toast.success("Log deleted");
      onClose();
    } catch (e: any) {
      toast.error(e.message || "Could not delete");
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/40 backdrop-blur-sm overflow-y-auto py-8">
      <div
        className="rounded-2xl w-full max-w-md p-6 shadow-2xl animate-rise my-auto"
        style={{ background: "var(--paper)" }}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-3xl">
            Delete this <span className="italic text-jollof">log?</span>
          </h2>
          <button onClick={onClose} className="text-[var(--text-muted)]">
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-sm text-[var(--text-muted)] mb-4">
          Review it carefully — deleting can't be undone.
        </p>

        {/* The entry under review */}
        <div
          className="rounded-xl p-4 mb-4"
          style={{ background: "var(--bg-deep)" }}
        >
          <div className="flex justify-between items-start gap-3">
            <div className="min-w-0">
              <div className="font-medium">{txn.description}</div>
              <div className="text-xs text-[var(--text-muted)] mt-1">
                {(txn.category?.replace("_", " ") || "—")}
                {txn.customerName ? ` · ${txn.customerName}` : ""}
                {" · "}
                {formatDateTime(txn.date)}
              </div>
            </div>
            <div
              className="font-display text-2xl shrink-0"
              style={{ color: isSale ? "var(--moss)" : "var(--jollof)" }}
            >
              {isSale ? "+" : "−"}
              {formatNaira(txn.amount)}
            </div>
          </div>
          {Array.isArray(txn.items) && txn.items.length > 0 && (
            <div className="mt-3 pt-3 text-xs" style={{ borderTop: "1px solid var(--border)" }}>
              {txn.items.map((it: any, i: number) => (
                <div key={i} className="flex justify-between text-[var(--text-muted)]">
                  <span>
                    {it.quantity} × {it.name}
                  </span>
                  <span>{formatNaira(it.unitPrice * it.quantity)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {effects.length > 0 && (
          <div className="rounded-xl p-3 mb-5 text-xs flex items-start gap-2 bg-jollof/10 text-jollof">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              When you delete this, {effects.join(", ")}.
            </div>
          </div>
        )}

        <div className="flex gap-3">
          <button onClick={onClose} className="sabi-btn-secondary flex-1">
            Keep it
          </button>
          <button
            onClick={handleDelete}
            disabled={deleting}
            className="sabi-btn-jollof flex-1"
          >
            {deleting ? "Deleting…" : "Delete log"}
          </button>
        </div>
      </div>
    </div>
  );
}
