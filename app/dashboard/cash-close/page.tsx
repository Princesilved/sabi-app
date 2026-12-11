"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useBusiness } from "@/components/dashboard/business-context";
import { formatNaira, nairaToKobo } from "@/lib/currency";
import { formatDateTime } from "@/lib/utils";
import { toast } from "sonner";
import { Banknote } from "lucide-react";

const DAY = 24 * 60 * 60 * 1000;

export default function CashClosePage() {
  const { businessId, can } = useBusiness();
  const allowed = can("view_revenue");
  const dayStart = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }, []);
  const data = useQuery(
    api.cash.day,
    businessId && allowed ? { businessId, dayStart, dayEnd: dayStart + DAY } : "skip"
  );
  const close = useMutation(api.cash.close);

  const [float, setFloat] = useState("");
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  if (!businessId) return null;
  if (!allowed) {
    return (
      <div className="px-6 lg:px-10 py-8 max-w-3xl">
        <h1 className="font-display text-4xl mb-3">Cash Close</h1>
        <p className="text-[var(--text-muted)]">Your role doesn't include the daily cash close.</p>
      </div>
    );
  }

  const floatKobo = nairaToKobo(float || 0);
  const expected = floatKobo + (data?.cashIn ?? 0) - (data?.cashOut ?? 0);
  const countedKobo = nairaToKobo(counted || 0);
  const diff = countedKobo - expected;
  const hasCount = counted !== "";

  const save = async () => {
    if (!hasCount) return toast.error("Enter the cash you counted");
    if (
      data?.closedToday &&
      !confirm("Today was already closed. Save another count for today?")
    )
      return;
    setBusy(true);
    try {
      const res = await close({
        businessId,
        dayStart,
        dayEnd: dayStart + DAY,
        openingFloat: floatKobo,
        countedCash: countedKobo,
        note: note.trim() || undefined,
      });
      toast.success(
        res.difference === 0
          ? "Closed. The till balances."
          : res.difference < 0
          ? `Closed. Short by ${formatNaira(-res.difference)}.`
          : `Closed. Over by ${formatNaira(res.difference)}.`
      );
      setCounted("");
      setNote("");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const Line = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
    <div className="flex justify-between items-baseline py-2" style={{ borderBottom: "1px solid var(--border)" }}>
      <span className={strong ? "font-medium" : "text-[var(--text-muted)]"}>{label}</span>
      <span className={strong ? "font-display text-2xl" : "font-medium"}>{value}</span>
    </div>
  );

  return (
    <div className="px-6 lg:px-10 py-8 max-w-3xl">
      <div className="mb-8">
        <div className="text-xs uppercase tracking-widest text-jollof font-medium mb-2">Cash Close</div>
        <h1 className="font-display text-5xl leading-none">
          Count the till. <span className="italic">Close the day.</span>
        </h1>
        <p className="text-[var(--text-muted)] text-sm mt-3 max-w-lg">
          At closing time, count the cash in the drawer. Sabi compares it with
          today's cash sales and cash expenses and tells you if any is missing.
        </p>
      </div>

      <div className="sabi-card mb-6">
        <div className="mb-4">
          <label className="sabi-label">Cash in the drawer when you opened today (₦)</label>
          <input type="number" step={1000} className="sabi-input" placeholder="0" value={float} onChange={(e) => setFloat(e.target.value)} />
        </div>
        <div className="text-sm">
          <Line label="Opening cash" value={formatNaira(floatKobo)} />
          <Line label="Cash received today (sales, debts paid, less refunds)" value={`+ ${formatNaira(data?.cashIn ?? 0)}`} />
          <Line label="Cash paid out today (expenses)" value={`− ${formatNaira(data?.cashOut ?? 0)}`} />
          <Line label="Cash that should be in the drawer" value={formatNaira(expected)} strong />
        </div>
        <p className="text-xs text-[var(--text-muted)] mt-3">
          Only entries marked "cash" are counted. Transfers and POS go to the
          bank, not the drawer.
        </p>
      </div>

      <div className="sabi-card mb-8">
        <label className="sabi-label">Cash you counted (₦)</label>
        <input type="number" step={1000} className="sabi-input text-2xl font-display mb-3" placeholder="0" value={counted} onChange={(e) => setCounted(e.target.value)} />
        {hasCount && (
          <div
            className="rounded-xl p-3 mb-3 text-sm font-medium"
            style={{
              background: "var(--bg-deep)",
              color: diff === 0 ? "var(--moss)" : diff < 0 ? "var(--jollof)" : "var(--gold)",
            }}
          >
            {diff === 0
              ? "It balances exactly."
              : diff < 0
              ? `Short by ${formatNaira(-diff)}. Check for a sale not logged as cash, an expense not recorded, or missing money.`
              : `Over by ${formatNaira(diff)}. A cash sale may not have been logged.`}
          </div>
        )}
        <input className="sabi-input mb-4" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button onClick={save} disabled={busy} className="sabi-btn-jollof w-full">
          <Banknote className="w-4 h-4" /> {busy ? "Saving…" : "Close today"}
        </button>
      </div>

      {data && data.history.length > 0 && (
        <div className="sabi-card">
          <h2 className="font-display text-2xl mb-3">Past closes</h2>
          {data.history.map((c: any) => (
            <div key={c._id} className="py-3 text-sm" style={{ borderBottom: "1px solid var(--border)" }}>
              <div className="flex justify-between gap-3 flex-wrap">
                <span className="font-medium">
                  {new Date(c.dayStart).toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
                </span>
                <span
                  style={{ color: c.difference === 0 ? "var(--moss)" : c.difference < 0 ? "var(--jollof)" : "var(--gold)" }}
                >
                  {c.difference === 0 ? "Balanced" : c.difference < 0 ? `Short ${formatNaira(-c.difference)}` : `Over ${formatNaira(c.difference)}`}
                </span>
              </div>
              <div className="text-xs text-[var(--text-muted)] mt-1">
                Expected {formatNaira(c.expectedCash)} · counted {formatNaira(c.countedCash)} · by {c.closedByName} at {formatDateTime(c.createdAt)}
                {c.note ? ` · ${c.note}` : ""}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
