"use client";

import { useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useBusiness } from "@/components/dashboard/business-context";
import { formatNaira } from "@/lib/currency";
import { downloadCsv } from "@/lib/share";
import { Download, Printer } from "lucide-react";

function monthValue(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export default function ReportsPage() {
  const { businessId, businessName, can } = useBusiness();
  const allowed = can("view_revenue");
  const [month, setMonth] = useState(monthValue(new Date()));

  const { from, to, label } = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const start = new Date(y, m - 1, 1);
    const end = new Date(y, m, 1);
    return {
      from: start.getTime(),
      to: end.getTime(),
      label: start.toLocaleDateString("en-NG", { month: "long", year: "numeric" }),
    };
  }, [month]);

  const report = useQuery(
    api.reports.period,
    businessId && allowed ? { businessId, from, to } : "skip"
  );
  const inventory = useQuery(
    api.inventory.list,
    businessId && allowed ? { businessId } : "skip"
  );

  if (!businessId) return null;
  if (!allowed) {
    return (
      <div className="px-6 lg:px-10 py-8 max-w-3xl">
        <h1 className="font-display text-4xl mb-3">Reports</h1>
        <p className="text-[var(--text-muted)]">Your role doesn't include financial reports.</p>
      </div>
    );
  }

  const n = (kobo: number) => kobo / 100;
  const slug = (businessName || "sabi").replace(/[^a-z0-9]+/gi, "-").toLowerCase();

  const downloadTransactions = () => {
    if (!report) return;
    downloadCsv(
      `${slug}-transactions-${month}.csv`,
      ["Date", "Time", "Type", "Description", "Category", "Customer", "Payment", "Amount (NGN)", "Cost of goods (NGN)"],
      report.rows.map((r: any) => {
        const d = new Date(r.date);
        return [
          d.toLocaleDateString("en-GB"),
          d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
          r.kind,
          r.description,
          r.category.replace("_", " "),
          r.customer,
          r.paymentMethod,
          r.kind === "Expense" ? -n(r.amount) : n(r.amount),
          n(r.cost),
        ];
      })
    );
  };

  const downloadStock = () => {
    if (!inventory) return;
    downloadCsv(
      `${slug}-stock-list.csv`,
      ["Item", "Category", "Quantity", "Unit", "Cost price (NGN)", "Selling price (NGN)", "Stock value at cost (NGN)", "Producer", "Supplier", "Expiry"],
      inventory.map((i: any) => [
        i.name,
        i.category || "",
        i.quantity,
        i.unit || "",
        n(i.costPrice),
        n(i.sellingPrice),
        n(i.costPrice * i.quantity),
        i.producer || "",
        i.supplier || "",
        i.expiryDate ? new Date(i.expiryDate).toLocaleDateString("en-GB") : "",
      ])
    );
  };

  const Line = ({ label, value, bold, tone }: { label: string; value: string; bold?: boolean; tone?: string }) => (
    <div className="flex justify-between items-baseline py-2" style={{ borderBottom: "1px solid var(--border)" }}>
      <span className={bold ? "font-medium" : "text-[var(--text-muted)]"}>{label}</span>
      <span className={bold ? "font-display text-2xl" : "font-medium"} style={tone ? { color: tone } : undefined}>
        {value}
      </span>
    </div>
  );

  return (
    <div className="px-6 lg:px-10 py-8 max-w-3xl">
      <div className="flex items-end justify-between mb-8 flex-wrap gap-4">
        <div>
          <div className="text-xs uppercase tracking-widest text-jollof font-medium mb-2 no-print">Reports</div>
          <h1 className="font-display text-5xl leading-none">
            {businessName}
            <span className="block italic text-[var(--text-muted)] text-3xl mt-1">Profit and loss, {label}</span>
          </h1>
        </div>
        <input type="month" className="sabi-input !w-auto no-print" value={month} max={monthValue(new Date())} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </div>

      <div className="flex flex-wrap gap-2 mb-6 no-print">
        <button onClick={() => window.print()} className="sabi-btn-jollof text-xs">
          <Printer className="w-4 h-4" /> Print or save as PDF
        </button>
        <button onClick={downloadTransactions} disabled={!report} className="sabi-btn-secondary text-xs">
          <Download className="w-4 h-4" /> Transactions (Excel)
        </button>
        <button onClick={downloadStock} disabled={!inventory} className="sabi-btn-secondary text-xs">
          <Download className="w-4 h-4" /> Stock list (Excel)
        </button>
      </div>

      {report === undefined && <div className="text-[var(--text-muted)] text-sm">Loading…</div>}

      {report && (
        <>
          <div className="sabi-card mb-6 text-sm">
            <h2 className="font-display text-2xl mb-2">Money in</h2>
            <Line label="Sales" value={formatNaira(report.sales)} />
            <Line label="Less returns and refunds" value={`− ${formatNaira(report.returns)}`} />
            <Line label="Net sales" value={formatNaira(report.netSales)} bold />
            {report.discounts > 0 && (
              <p className="text-xs text-[var(--text-muted)] mt-2">
                Sales are after {formatNaira(report.discounts)} of discounts given.
              </p>
            )}
          </div>

          <div className="sabi-card mb-6 text-sm">
            <h2 className="font-display text-2xl mb-2">Money out</h2>
            {report.expensesByCategory.length === 0 && (
              <p className="text-[var(--text-muted)] py-2">No expenses recorded this month.</p>
            )}
            {report.expensesByCategory.map((c: any) => (
              <Line key={c.category} label={c.category.replace("_", " ").replace(/^./, (x: string) => x.toUpperCase())} value={formatNaira(c.amount)} />
            ))}
            <Line label="Total expenses" value={formatNaira(report.expenses)} bold />
          </div>

          <div className="sabi-card mb-6 text-sm">
            <Line
              label="Net profit (net sales less expenses)"
              value={formatNaira(report.netProfit)}
              bold
              tone={report.netProfit >= 0 ? "var(--moss)" : "var(--jollof)"}
            />
            <p className="text-xs text-[var(--text-muted)] mt-3">
              Stock purchases count as an expense in the month you pay for
              them, so a month with heavy restocking shows a lower profit.
            </p>
          </div>

          <div className="sabi-card text-sm">
            <h2 className="font-display text-2xl mb-2">Also worth knowing</h2>
            <Line label="Cost of the goods you sold" value={formatNaira(report.costOfGoods)} />
            <Line label="Margin on goods sold (net sales less their cost)" value={formatNaira(report.grossProfit)} />
            <Line label="Sold on credit this month" value={formatNaira(report.creditSales)} />
            <Line label="Old debts collected this month" value={formatNaira(report.debtCollected)} />
            <Line label="Entries this month" value={String(report.count)} />
            {report.capped && (
              <p className="text-xs text-jollof mt-2">
                This month has more than 5,000 entries; the figures cover the latest 5,000.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
