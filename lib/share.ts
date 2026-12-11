import { formatNaira } from "@/lib/currency";

/** Turn a Nigerian phone number into the form wa.me links need (234...). */
export function whatsappNumber(phone: string | undefined | null): string | null {
  if (!phone) return null;
  let d = phone.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = "234" + d.slice(1);
  else if (d.length === 10 && /^[789]/.test(d)) d = "234" + d;
  return d.length >= 10 ? d : null;
}

export function whatsappLink(phone: string | undefined | null, text: string): string {
  const n = whatsappNumber(phone);
  return `https://wa.me/${n ?? ""}?text=${encodeURIComponent(text)}`;
}

function when(ts: number): string {
  return new Date(ts).toLocaleString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export type ReceiptInput = {
  businessName: string;
  businessPhone?: string | null;
  txn: any;
};

/** Plain-text receipt for WhatsApp / SMS. */
export function receiptText({ businessName, businessPhone, txn }: ReceiptInput): string {
  const lines: string[] = [];
  lines.push(`*${businessName}*`);
  lines.push(txn.returnOf ? "RETURN RECEIPT" : "RECEIPT");
  lines.push(when(txn.date));
  if (txn.customerName) lines.push(`Customer: ${txn.customerName}`);
  lines.push("");
  const items: any[] = txn.items || [];
  for (const it of items) {
    lines.push(
      `${it.quantity} x ${it.name} @ ${formatNaira(it.unitPrice)} = ${formatNaira(
        it.unitPrice * it.quantity
      )}`
    );
  }
  if (items.length === 0) lines.push(txn.description);
  lines.push("");
  if (txn.discount) lines.push(`Discount: -${formatNaira(txn.discount)}`);
  lines.push(`*TOTAL: ${formatNaira(Math.abs(txn.amount))}*`);
  if (txn.paymentMethod) {
    lines.push(
      txn.isCredit ? "Payment: on credit (to be paid)" : `Paid by: ${txn.paymentMethod}`
    );
  }
  lines.push("");
  lines.push("Thank you for your patronage!");
  if (businessPhone) lines.push(businessPhone);
  return lines.join("\n");
}

function esc(s: string): string {
  return String(s).replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string)
  );
}

/** Opens a small print window with the receipt (works with receipt printers and Save as PDF). */
export function printReceipt({ businessName, businessPhone, txn }: ReceiptInput) {
  const items: any[] = txn.items || [];
  const rows = items.length
    ? items
        .map(
          (it) =>
            `<tr><td>${it.quantity} × ${esc(it.name)}<br><small>@ ${formatNaira(
              it.unitPrice
            )}</small></td><td class="r">${formatNaira(it.unitPrice * it.quantity)}</td></tr>`
        )
        .join("")
    : `<tr><td>${esc(txn.description)}</td><td class="r">${formatNaira(Math.abs(txn.amount))}</td></tr>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Receipt</title>
<style>
  body{font-family:system-ui,sans-serif;max-width:320px;margin:16px auto;color:#000;font-size:13px}
  h1{font-size:18px;margin:0;text-align:center} p{margin:2px 0;text-align:center}
  table{width:100%;border-collapse:collapse;margin:12px 0} td{padding:5px 0;border-bottom:1px dashed #999;vertical-align:top}
  .r{text-align:right;white-space:nowrap} .t td{font-weight:700;font-size:15px;border-bottom:none}
  small{color:#555}
</style></head><body>
<h1>${esc(businessName)}</h1>
${businessPhone ? `<p>${esc(businessPhone)}</p>` : ""}
<p>${txn.returnOf ? "RETURN RECEIPT" : "RECEIPT"} · ${when(txn.date)}</p>
${txn.customerName ? `<p>Customer: ${esc(txn.customerName)}</p>` : ""}
<table>${rows}
${txn.discount ? `<tr><td>Discount</td><td class="r">-${formatNaira(txn.discount)}</td></tr>` : ""}
<tr class="t"><td>TOTAL</td><td class="r">${formatNaira(Math.abs(txn.amount))}</td></tr></table>
<p>${txn.isCredit ? "On credit (to be paid)" : txn.paymentMethod ? `Paid by ${esc(txn.paymentMethod)}` : ""}</p>
<p>Thank you for your patronage!</p>
<script>window.onload=function(){window.print()}</script>
</body></html>`;
  const w = window.open("", "_blank", "width=380,height=640");
  if (!w) return false;
  w.document.write(html);
  w.document.close();
  return true;
}

/** Download rows as a CSV file that opens in Excel. */
export function downloadCsv(filename: string, header: string[], rows: (string | number)[][]) {
  const cell = (v: string | number) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  // BOM so Excel reads the Naira sign and accents correctly
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
