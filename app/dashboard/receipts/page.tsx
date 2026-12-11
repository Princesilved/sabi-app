"use client";

import { useState, useRef, useEffect } from "react";
import { useAction, useConvex, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useBusiness } from "@/components/dashboard/business-context";
import { toast } from "sonner";
import { nairaToKobo, formatNaira } from "@/lib/currency";
import {
  ScanLine,
  Upload,
  X,
  Plus,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

type DraftItem = {
  name: string;
  quantity: number;
  costPriceNaira: number;
  sellingPriceNaira?: number;
  unit?: string;
};

// SHA-256 of the original file, so the same receipt picked twice is caught.
async function hashFile(file: File): Promise<string | null> {
  try {
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

function sinceText(ts: number): string {
  const days = Math.floor((Date.now() - ts) / (24 * 60 * 60 * 1000));
  if (days <= 0) return "earlier today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

async function prepareFile(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.size < 1_500_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const MAX = 2400; // long edge, keeps small print readable
    const scale = Math.min(1, MAX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob: Blob | null = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.9)
    );
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

export default function ReceiptsPage() {
  const { businessId, can } = useBusiness();
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [activeReceiptId, setActiveReceiptId] = useState<string | null>(null);

  const convex = useConvex();
  const generateUploadUrl = useMutation(api.receipts.generateUploadUrl);
  const registerUpload = useMutation(api.receipts.registerUpload);
  const removeReceipt = useMutation(api.receipts.remove);
  const processReceipt = useAction(api.ai.processReceipt);

  const receipts = useQuery(
    api.receipts.list,
    businessId ? { businessId } : "skip"
  );

  if (!businessId) return null;

  if (!can("upload_receipts")) {
    return (
      <div className="px-6 lg:px-10 py-8 max-w-3xl">
        <h1 className="font-display text-4xl mb-3">Receipts</h1>
        <p className="text-[var(--text-muted)]">
          Your role doesn't include receipt scanning.
        </p>
      </div>
    );
  }

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        // 1. Warn if this exact file was already uploaded.
        const fileHash = await hashFile(file);
        if (fileHash) {
          const dup = await convex.query(api.receipts.checkDuplicateFile, {
            businessId,
            fileHash,
          });
          if (dup) {
            const where =
              dup.status === "confirmed"
                ? "already saved to your records"
                : "already uploaded and waiting for review";
            const ok = window.confirm(
              `You uploaded this exact file ${sinceText(dup.createdAt)}${
                dup.vendor ? ` (${dup.vendor})` : ""
              } — it's ${where}. Upload it again anyway?`
            );
            if (!ok) continue;
          }
        }
        // 2. get upload URL
        const url = await generateUploadUrl({ businessId });
        // 3. upload bytes
        const body = await prepareFile(file);
        const contentType = body.type || file.type || "image/jpeg";
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": contentType },
          body,
        });
        const { storageId } = await res.json();
        // 4. register row
        const receiptId = await registerUpload({
          businessId,
          storageId,
          contentType,
          fileHash: fileHash ?? undefined,
        });
        // 4. kick off AI processing (await so we can surface errors)
        toast.loading("Reading receipt…", { id: receiptId });
        const result = await processReceipt({ receiptId });
        if (result.ok) {
          toast.success("Receipt read — review and confirm", { id: receiptId });
          setActiveReceiptId(receiptId);
        } else {
          toast.error(result.error || "Could not read receipt", { id: receiptId });
        }
      }
    } catch (e: any) {
      toast.error(e.message || "Upload failed");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
      if (cameraRef.current) cameraRef.current.value = "";
    }
  };

  return (
    <div className="px-6 lg:px-10 py-8 max-w-5xl">
      <div className="flex items-end justify-between mb-8 flex-wrap gap-4">
        <div>
          <div className="text-xs uppercase tracking-widest text-jollof font-medium mb-2">
            Receipts & Invoices
          </div>
          <h1 className="font-display text-5xl leading-none">
            Snap it. <span className="italic">Sabi reads it.</span>
          </h1>
          <p className="text-[var(--text-muted)] text-sm mt-3 max-w-md">
            Upload a photo of any receipt or supplier invoice — even in Chinese.
            Sabi extracts the items and amounts, you confirm, and it logs the
            expense and stock for you.
          </p>
        </div>
      </div>

      {/* Upload zone */}
      <div
        className="sabi-card border-dashed text-center py-12 mb-8 cursor-pointer"
        style={{ borderWidth: 2, borderColor: "var(--border-strong)" }}
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFiles(e.dataTransfer.files);
        }}
      >
        <input
          ref={fileRef}
          type="file"
          accept="image/*,application/pdf"
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        {uploading ? (
          <div className="flex flex-col items-center gap-3 text-[var(--text-muted)]">
            <Loader2 className="w-8 h-8 animate-spin" />
            <span>Uploading & reading…</span>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <div className="w-14 h-14 rounded-full bg-jollof/10 flex items-center justify-center">
              <Upload className="w-6 h-6 text-jollof" />
            </div>
            <div className="font-display text-2xl">Drop receipts here</div>
            <div className="text-[var(--text-muted)] text-sm">
              or click to choose photos or PDFs · several at once is fine
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                cameraRef.current?.click();
              }}
              className="sabi-btn-jollof mt-2"
            >
              <ScanLine className="w-4 h-4" /> Take a photo
            </button>
            <div className="text-[var(--text-muted)] text-xs max-w-sm">
              For the best reading: lay it flat, good light, whole page in the
              frame, no fingers over the numbers.
            </div>
          </div>
        )}
      </div>

      {/* Receipt list */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {receipts?.map((r: any) => (
          <div
            key={r._id}
            className="sabi-card sabi-card-hover !p-0 overflow-hidden relative group"
          >
            {/* Delete X — only for receipts not yet confirmed */}
            {r.status !== "confirmed" && (
              <button
                onClick={async (e) => {
                  e.stopPropagation();
                  if (
                    confirm(
                      "Delete this receipt? This can't be undone. (Only unsaved receipts can be deleted.)"
                    )
                  ) {
                    try {
                      await removeReceipt({ id: r._id });
                      toast.success("Receipt deleted");
                    } catch (err: any) {
                      toast.error(err.message);
                    }
                  }
                }}
                className="absolute top-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center shadow-md"
                style={{ background: "var(--jollof)", color: "#fff" }}
                title="Delete receipt"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => setActiveReceiptId(r._id)}
              className="block w-full text-left"
            >
              {r.contentType === "application/pdf" ? (
                <div
                  className="w-full h-32 flex items-center justify-center font-display text-2xl"
                  style={{ background: "var(--bg-deep)", color: "var(--text-muted)" }}
                >
                  PDF
                </div>
              ) : (
                r.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={r.imageUrl}
                    alt="receipt"
                    className="w-full h-32 object-cover"
                  />
                )
              )}
              <div className="p-3">
                <StatusBadge status={r.status} />
                <div className="text-xs text-[var(--text-muted)] mt-1 truncate">
                  {r.extracted?.vendor || "Unknown vendor"}
                </div>
              </div>
            </button>
          </div>
        ))}
      </div>

      {activeReceiptId && (
        <ConfirmDialog
          receiptId={activeReceiptId}
          onClose={() => setActiveReceiptId(null)}
        />
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; color: string; icon: any }> = {
    uploaded: { label: "Uploaded", color: "var(--text-muted)", icon: Loader2 },
    processing: { label: "Reading…", color: "var(--gold)", icon: Loader2 },
    extracted: { label: "Needs review", color: "var(--jollof)", icon: AlertCircle },
    confirmed: { label: "Confirmed", color: "var(--moss)", icon: CheckCircle2 },
    failed: { label: "Failed", color: "var(--jollof)", icon: AlertCircle },
  };
  const s = map[status] || map.uploaded;
  const Icon = s.icon;
  return (
    <span
      className="inline-flex items-center gap-1 text-xs font-medium"
      style={{ color: s.color }}
    >
      <Icon className="w-3 h-3" />
      {s.label}
    </span>
  );
}

function ConfirmDialog({
  receiptId,
  onClose,
}: {
  receiptId: string;
  onClose: () => void;
}) {
  const receipt = useQuery(api.receipts.get, { id: receiptId as any });
  const confirm = useMutation(api.receipts.confirm);
  const processReceipt = useAction(api.ai.processReceipt);
  const [reprocessing, setReprocessing] = useState(false);

  // local editable state, seeded from extracted data
  const [vendor, setVendor] = useState<string>("");
  const [createExpense, setCreateExpense] = useState(true);
  const [expenseNaira, setExpenseNaira] = useState<number>(0);
  const [addToInventory, setAddToInventory] = useState(true);
  const [items, setItems] = useState<DraftItem[]>([]);
  const [seeded, setSeeded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rate, setRate] = useState("");
  const [converted, setConverted] = useState(false);

  // Seed editable state once extraction data arrives
  useEffect(() => {
    if (receipt?.extracted && !seeded) {
      const ex = receipt.extracted;
      setVendor(ex.vendor || "");
      setExpenseNaira(typeof ex.total === "number" ? ex.total : 0);
      setItems(
        (ex.items || []).map((it: any) => ({
          name: it.name || it.originalName || "Item",
          quantity: it.quantity || 1,
          costPriceNaira: it.unitPrice || 0,
          sellingPriceNaira: it.unitPrice
            ? Math.round(it.unitPrice * 1.2)
            : undefined,
          unit: it.unit || "pcs",
        }))
      );
      setSeeded(true);
    }
  }, [receipt, seeded]);

  const nonNaira =
    receipt?.extracted?.currency && receipt.extracted.currency !== "NGN";

  const warnings: string[] = receipt?.extracted?.checks?.warnings || [];

  // Turn foreign-currency amounts (e.g. Chinese Yuan) into Naira in one step.
  const applyRate = () => {
    const r = parseFloat(rate);
    if (!r || r <= 0) return toast.error("Enter today's rate first");
    setExpenseNaira((n) => Math.round(n * r));
    setItems((prev) =>
      prev.map((it) => ({
        ...it,
        costPriceNaira: Math.round(it.costPriceNaira * r),
        sellingPriceNaira: it.sellingPriceNaira
          ? Math.round(it.sellingPriceNaira * r)
          : undefined,
      }))
    );
    setConverted(true);
    toast.success("Converted to Naira. Check the figures.");
  };

  const updateItem = (i: number, patch: Partial<DraftItem>) => {
    setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  };
  const removeItem = (i: number) =>
    setItems((prev) => prev.filter((_, idx) => idx !== i));
  const addItem = () =>
    setItems((prev) => [
      ...prev,
      { name: "", quantity: 1, costPriceNaira: 0, unit: "pcs" },
    ]);

  const saveOnce = (force: boolean) =>
    confirm({
      receiptId: receiptId as any,
      createExpense,
      expenseAmount: createExpense ? nairaToKobo(expenseNaira) : undefined,
      expenseDescription: vendor ? `Purchase from ${vendor}` : undefined,
      vendor: vendor || undefined,
      addToInventory,
      force,
      items: addToInventory
        ? items
            .filter((it) => it.name.trim())
            .map((it) => ({
              name: it.name.trim(),
              quantity: it.quantity,
              costPrice: nairaToKobo(it.costPriceNaira),
              sellingPrice: it.sellingPriceNaira
                ? nairaToKobo(it.sellingPriceNaira)
                : undefined,
              unit: it.unit,
            }))
        : undefined,
    });

  const handleSave = async () => {
    setSaving(true);
    try {
      let res = await saveOnce(false);

      if (!res.ok && "alreadyConfirmed" in res && res.alreadyConfirmed) {
        toast.message("This receipt was already saved — not adding it again.");
        onClose();
        return;
      }

      // Duplicate-expense guard: a matching expense already exists.
      if (!res.ok && "duplicate" in res && res.duplicate) {
        const d = res.duplicate;
        const proceed = window.confirm(
          `You already logged an expense of ${formatNaira(d.amount)} on ${new Date(
            d.date
          ).toLocaleDateString("en-NG", {
            day: "numeric",
            month: "short",
          })} ("${d.description}"). This looks like the same purchase. Save it again anyway?`
        );
        if (!proceed) {
          setSaving(false);
          return;
        }
        res = await saveOnce(true);
      }

      if (res.ok) {
        toast.success("Saved! Expense and stock updated.");
        onClose();
      } else {
        toast.error("Could not save. Please try again.");
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleReprocess = async () => {
    setReprocessing(true);
    try {
      const r = await processReceipt({ receiptId: receiptId as any });
      if (r.ok) {
        setSeeded(false); // re-seed from new extraction
        setConverted(false);
        toast.success("Re-read the receipt");
      } else {
        toast.error(r.error || "Could not read");
      }
    } finally {
      setReprocessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/40 backdrop-blur-sm overflow-y-auto py-8">
      <div
        className="rounded-2xl w-full max-w-3xl p-6 shadow-2xl animate-rise my-auto"
        style={{ background: "var(--paper)" }}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-3xl">
            Review <span className="italic text-jollof">before saving</span>
          </h2>
          <button onClick={onClose} className="text-[var(--text-muted)]">
            <X className="w-5 h-5" />
          </button>
        </div>

        {!receipt && (
          <div className="py-12 text-center text-[var(--text-muted)]">
            <Loader2 className="w-6 h-6 animate-spin mx-auto" />
          </div>
        )}

        {receipt && receipt.status === "failed" && (
          <div className="text-center py-8">
            <AlertCircle className="w-10 h-10 text-jollof mx-auto mb-3" />
            <p className="text-[var(--text-muted)] mb-4">
              {receipt.error || "Couldn't read this one clearly."}
            </p>
            <button
              onClick={handleReprocess}
              disabled={reprocessing}
              className="sabi-btn-primary"
            >
              {reprocessing ? "Trying again…" : "Try reading again"}
            </button>
          </div>
        )}

        {receipt && receipt.extracted && (
          <div className="grid md:grid-cols-2 gap-6">
            {/* Image preview */}
            <div>
              {receipt.contentType === "application/pdf" ? (
                <a
                  href={receipt.imageUrl || "#"}
                  target="_blank"
                  rel="noreferrer"
                  className="sabi-btn-secondary w-full"
                >
                  Open the PDF to compare
                </a>
              ) : (
                receipt.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={receipt.imageUrl}
                    alt="receipt"
                    className="w-full rounded-xl border"
                    style={{ borderColor: "var(--border)" }}
                  />
                )
              )}
              <p className="text-xs text-[var(--text-muted)] mt-2">
                {receipt.detectedLanguage && (
                  <>
                    Language:{" "}
                    <span className="capitalize">{receipt.detectedLanguage}</span>
                    {" · "}
                  </>
                )}
                {receipt.extracted.handwritten ? "Handwritten · " : ""}
                {receipt.extracted.date ? `Dated ${receipt.extracted.date} · ` : ""}
                Uploaded{" "}
                {new Date(receipt.createdAt).toLocaleString("en-NG", {
                  day: "numeric",
                  month: "short",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </p>

              {warnings.length === 0 ? (
                <div
                  className="mt-3 rounded-xl p-3 text-xs flex items-start gap-2"
                  style={{ background: "var(--bg-deep)", color: "var(--moss)" }}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  The numbers add up. Still give it a quick look before saving.
                </div>
              ) : (
                <div className="mt-3 rounded-xl p-3 text-xs bg-jollof/10 text-jollof">
                  <div className="font-medium mb-1 flex items-center gap-1">
                    <AlertCircle className="w-4 h-4" /> Please check these
                    against the receipt:
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {nonNaira && (
                <div className="mt-3 rounded-xl p-3 text-xs bg-jollof/10">
                  <div className="text-jollof mb-2">
                    This document is in {receipt.extracted.currency}. The amounts
                    are the original figures. Convert them to Naira before
                    saving.
                  </div>
                  <div className="flex gap-2 items-center">
                    <span className="shrink-0">
                      1 {receipt.extracted.currency} = ₦
                    </span>
                    <input
                      type="number"
                      className="sabi-input !py-1.5"
                      placeholder="today's rate"
                      value={rate}
                      onChange={(e) => setRate(e.target.value)}
                      disabled={converted}
                    />
                    <button
                      onClick={applyRate}
                      disabled={converted}
                      className="sabi-btn-jollof !py-1.5 !px-3 text-xs shrink-0"
                    >
                      {converted ? "Converted" : "Convert"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Editable form */}
            <div>
              <label className="sabi-label">Vendor / Supplier</label>
              <input
                className="sabi-input mb-4"
                value={vendor}
                onChange={(e) => setVendor(e.target.value)}
                placeholder="e.g. Alaba Market supplier"
              />

              <label className="flex items-center gap-2 mb-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createExpense}
                  onChange={(e) => setCreateExpense(e.target.checked)}
                />
                <span className="text-sm font-medium">Log total as an expense</span>
              </label>
              {createExpense && (
                <div className="mb-4">
                  <label className="sabi-label">Total expense (₦)</label>
                  <input
                    type="number"
                    className="sabi-input"
                    value={expenseNaira || ""}
                    onChange={(e) => setExpenseNaira(Number(e.target.value))}
                  />
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    {formatNaira(nairaToKobo(expenseNaira || 0))}
                  </p>
                </div>
              )}

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={addToInventory}
                  onChange={(e) => setAddToInventory(e.target.checked)}
                />
                <span className="text-sm font-medium">Add items to inventory</span>
              </label>
            </div>

            {/* Items table spanning full width */}
            {addToInventory && (
              <div className="md:col-span-2">
                <div className="flex items-center justify-between mb-2">
                  <label className="sabi-label !mb-0">Items</label>
                  <button
                    onClick={addItem}
                    className="text-xs text-jollof flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Add row
                  </button>
                </div>
                <div className="space-y-2">
                  {items.map((it, i) => (
                    <div
                      key={i}
                      className="grid grid-cols-12 gap-2 items-center"
                    >
                      <input
                        className="sabi-input !py-2 col-span-5"
                        placeholder="Item name"
                        value={it.name}
                        onChange={(e) => updateItem(i, { name: e.target.value })}
                      />
                      <input
                        type="number"
                        className="sabi-input !py-2 col-span-2"
                        placeholder="Qty"
                        value={it.quantity || ""}
                        onChange={(e) =>
                          updateItem(i, { quantity: Number(e.target.value) })
                        }
                      />
                      <input
                        type="number"
                        className="sabi-input !py-2 col-span-2"
                        placeholder="Cost ₦"
                        value={it.costPriceNaira || ""}
                        onChange={(e) =>
                          updateItem(i, { costPriceNaira: Number(e.target.value) })
                        }
                      />
                      <input
                        type="number"
                        className="sabi-input !py-2 col-span-2"
                        placeholder="Sell ₦"
                        value={it.sellingPriceNaira || ""}
                        onChange={(e) =>
                          updateItem(i, {
                            sellingPriceNaira: Number(e.target.value),
                          })
                        }
                      />
                      <button
                        onClick={() => removeItem(i)}
                        className="col-span-1 text-jollof flex justify-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  {items.length === 0 && (
                    <p className="text-xs text-[var(--text-muted)] py-2">
                      No items detected. Add rows manually if needed.
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="md:col-span-2 flex gap-3 pt-2">
              <button onClick={onClose} className="sabi-btn-secondary flex-1">
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="sabi-btn-jollof flex-1"
              >
                {saving ? "Saving…" : "Confirm & save"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
