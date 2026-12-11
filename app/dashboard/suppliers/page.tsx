"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useBusiness } from "@/components/dashboard/business-context";
import { formatNaira, nairaToKobo } from "@/lib/currency";
import { formatDateTime } from "@/lib/utils";
import { toast } from "sonner";
import { Plus, Truck, X } from "lucide-react";

export default function SuppliersPage() {
  const { businessId, can } = useBusiness();
  const allowed = can("view_expenses");
  const data = useQuery(
    api.suppliers.payables,
    businessId && allowed ? { businessId } : "skip"
  );
  const [creditOpen, setCreditOpen] = useState(false);
  const [paying, setPaying] = useState<any>(null);

  if (!businessId) return null;
  if (!allowed) {
    return (
      <div className="px-6 lg:px-10 py-8 max-w-3xl">
        <h1 className="font-display text-4xl mb-3">Suppliers</h1>
        <p className="text-[var(--text-muted)]">
          Your role doesn't include supplier balances.
        </p>
      </div>
    );
  }

  const canRecord = can("log_expense");
  const totalOwed = data?.suppliers.reduce((s: number, x: any) => s + x.balanceOwed, 0) ?? 0;

  return (
    <div className="px-6 lg:px-10 py-8 max-w-4xl">
      <div className="flex items-end justify-between mb-8 flex-wrap gap-4">
        <div>
          <div className="text-xs uppercase tracking-widest text-jollof font-medium mb-2">
            Suppliers
          </div>
          <h1 className="font-display text-5xl leading-none">
            What you <span className="italic">owe.</span>
          </h1>
          <p className="text-[var(--text-muted)] text-sm mt-3 max-w-md">
            Goods you took on credit and what you have paid back. A payment is
            logged as an expense on the day you pay.
          </p>
        </div>
        {canRecord && (
          <button onClick={() => setCreditOpen(true)} className="sabi-btn-jollof">
            <Plus className="w-4 h-4" /> Goods taken on credit
          </button>
        )}
      </div>

      <div className="sabi-card mb-6">
        <div className="text-xs uppercase tracking-widest text-[var(--text-muted)] mb-2">
          Total owed to suppliers
        </div>
        <div className="font-display text-4xl text-jollof">{formatNaira(totalOwed)}</div>
      </div>

      <div className="space-y-3 mb-8">
        {data && data.suppliers.length === 0 && (
          <div className="sabi-card text-center py-12">
            <Truck className="w-10 h-10 mx-auto mb-3 text-[var(--text-muted)]" />
            <div className="font-display text-2xl mb-2">No suppliers yet.</div>
            <p className="text-[var(--text-muted)] text-sm">
              Record goods taken on credit and the supplier is added here.
            </p>
          </div>
        )}
        {data?.suppliers.map((s: any) => (
          <div key={s._id} className="sabi-card flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="font-medium text-lg">{s.name}</div>
              <div className="text-xs text-[var(--text-muted)]">
                {s.phone ? `${s.phone} · ` : ""}
                {formatNaira(s.totalPurchased, { compact: true })} taken on credit so far
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div
                className="font-display text-2xl"
                style={{ color: s.balanceOwed > 0 ? "var(--jollof)" : "var(--text-muted)" }}
              >
                {s.balanceOwed > 0 ? formatNaira(s.balanceOwed) : "Settled"}
              </div>
              {canRecord && s.balanceOwed > 0 && (
                <button onClick={() => setPaying(s)} className="sabi-btn-secondary text-xs">
                  Pay
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {data && data.ledger.length > 0 && (
        <div className="sabi-card">
          <h2 className="font-display text-2xl mb-3">History</h2>
          {data.ledger.map((l: any) => (
            <div
              key={l._id}
              className="flex items-start justify-between py-2 text-sm"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              <div className="min-w-0">
                <div>
                  {l.kind === "credit" ? "Took goods from" : "Paid"} {l.supplierName}
                </div>
                <div className="text-xs text-[var(--text-muted)]">
                  {l.note ? `${l.note} · ` : ""}
                  {formatDateTime(l.createdAt)}
                </div>
              </div>
              <div
                className="font-display text-lg shrink-0 ml-3"
                style={{ color: l.kind === "credit" ? "var(--jollof)" : "var(--moss)" }}
              >
                {l.kind === "credit" ? "+" : "−"}
                {formatNaira(l.amount)}
              </div>
            </div>
          ))}
        </div>
      )}

      {creditOpen && (
        <CreditDialog
          businessId={businessId}
          names={data?.suppliers.map((s: any) => s.name) ?? []}
          onClose={() => setCreditOpen(false)}
        />
      )}
      {paying && <PayDialog supplier={paying} onClose={() => setPaying(null)} />}
    </div>
  );
}

function Shell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/40 backdrop-blur-sm overflow-y-auto py-8">
      <div className="rounded-2xl w-full max-w-md p-6 shadow-2xl animate-rise my-auto" style={{ background: "var(--paper)" }}>
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-display text-3xl">{title}</h2>
          <button onClick={onClose} className="text-[var(--text-muted)]">
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function CreditDialog({ businessId, names, onClose }: { businessId: any; names: string[]; onClose: () => void }) {
  const addCredit = useMutation(api.suppliers.addCredit);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const amt = parseFloat(amount);
    if (!name.trim()) return toast.error("Enter the supplier's name");
    if (!amt || amt <= 0) return toast.error("Enter a valid amount");
    setBusy(true);
    try {
      await addCredit({
        businessId,
        supplierName: name.trim(),
        phone: phone.trim() || undefined,
        amount: nairaToKobo(amt),
        note: note.trim() || undefined,
      });
      toast.success("Recorded");
      onClose();
    } catch (e: any) {
      toast.error(e.message);
      setBusy(false);
    }
  };

  return (
    <Shell title="Goods on credit" onClose={onClose}>
      <label className="sabi-label">Supplier</label>
      <input className="sabi-input mb-3" list="supplier-names" placeholder="e.g. Alhaji Musa Stores" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <datalist id="supplier-names">
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      {!names.includes(name.trim()) && name.trim() && (
        <>
          <label className="sabi-label">Their phone (optional)</label>
          <input className="sabi-input mb-3" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </>
      )}
      <label className="sabi-label">Value of goods taken (₦)</label>
      <input className="sabi-input mb-3" type="number" step={1000} value={amount} onChange={(e) => setAmount(e.target.value)} />
      <label className="sabi-label">What was it? (optional)</label>
      <input className="sabi-input mb-5" placeholder="e.g. 20 cartons of milk" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex gap-3">
        <button onClick={onClose} className="sabi-btn-secondary flex-1">Cancel</button>
        <button onClick={save} disabled={busy} className="sabi-btn-jollof flex-1">{busy ? "Saving…" : "Save"}</button>
      </div>
    </Shell>
  );
}

function PayDialog({ supplier, onClose }: { supplier: any; onClose: () => void }) {
  const pay = useMutation(api.suppliers.pay);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("transfer");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) return toast.error("Enter a valid amount");
    setBusy(true);
    try {
      await pay({ supplierId: supplier._id, amount: nairaToKobo(amt), paymentMethod: method });
      toast.success("Payment recorded and logged as an expense");
      onClose();
    } catch (e: any) {
      toast.error(e.message);
      setBusy(false);
    }
  };

  return (
    <Shell title={`Pay ${supplier.name}`} onClose={onClose}>
      <p className="text-sm text-[var(--text-muted)] mb-4">
        You owe <span className="text-jollof font-medium">{formatNaira(supplier.balanceOwed)}</span>
      </p>
      <label className="sabi-label">Amount paid (₦)</label>
      <input className="sabi-input mb-3 text-2xl font-display" type="number" step={1000} value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
      <label className="sabi-label">Paid by</label>
      <div className="flex gap-2 mb-5">
        {["cash", "transfer", "pos"].map((p) => (
          <button
            key={p}
            onClick={() => setMethod(p)}
            className="px-3 py-1.5 rounded-full text-xs border capitalize"
            style={method === p ? { background: "var(--jollof)", color: "#fff", borderColor: "var(--jollof)" } : { borderColor: "var(--border)" }}
          >
            {p}
          </button>
        ))}
      </div>
      <div className="flex gap-3">
        <button onClick={onClose} className="sabi-btn-secondary flex-1">Cancel</button>
        <button onClick={save} disabled={busy} className="sabi-btn-jollof flex-1">{busy ? "Saving…" : "Record payment"}</button>
      </div>
    </Shell>
  );
}
