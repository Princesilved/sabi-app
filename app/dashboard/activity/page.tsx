"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useBusiness } from "@/components/dashboard/business-context";
import { formatNaira } from "@/lib/currency";
import { Pencil, ScanLine, Trash2, Undo2 } from "lucide-react";

const LABELS: Record<string, { label: string; icon: any }> = {
  deleted_log: { label: "Deleted", icon: Trash2 },
  edited_log: { label: "Edited", icon: Pencil },
  return: { label: "Return", icon: Undo2 },
  deleted_receipt: { label: "Receipt removed", icon: ScanLine },
};

export default function ActivityPage() {
  const { businessId, can } = useBusiness();
  const allowed = can("edit_business");
  const entries = useQuery(api.audit.list, businessId && allowed ? { businessId } : "skip");

  if (!businessId) return null;
  if (!allowed) {
    return (
      <div className="px-6 lg:px-10 py-8 max-w-3xl">
        <h1 className="font-display text-4xl mb-3">Activity</h1>
        <p className="text-[var(--text-muted)]">Only the owner and managers can see the activity history.</p>
      </div>
    );
  }

  return (
    <div className="px-6 lg:px-10 py-8 max-w-3xl">
      <div className="mb-8">
        <div className="text-xs uppercase tracking-widest text-jollof font-medium mb-2">Activity</div>
        <h1 className="font-display text-5xl leading-none">
          Who changed <span className="italic">what.</span>
        </h1>
        <p className="text-[var(--text-muted)] text-sm mt-3 max-w-lg">
          Every deleted or edited log and every return, with the name of the
          person and the time. This list can't be edited or cleared.
        </p>
      </div>

      <div className="sabi-card !p-0 overflow-hidden">
        {entries === undefined && <div className="p-8 text-center text-[var(--text-muted)] text-sm">Loading…</div>}
        {entries && entries.length === 0 && (
          <div className="p-12 text-center text-[var(--text-muted)] text-sm">
            Nothing yet. Deletions, edits and returns will appear here.
          </div>
        )}
        {entries?.map((e: any) => {
          const meta = LABELS[e.action] || { label: e.action, icon: Pencil };
          const Icon = meta.icon;
          return (
            <div key={e._id} className="flex items-start gap-3 px-5 py-4" style={{ borderBottom: "1px solid var(--border)" }}>
              <div
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                style={{ background: "var(--bg-deep)", color: e.action.startsWith("deleted") ? "var(--jollof)" : "var(--text)" }}
              >
                <Icon className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm">{e.summary}</div>
                <div className="text-xs text-[var(--text-muted)] mt-0.5">
                  {meta.label} by <span className="font-medium">{e.userName}</span> ·{" "}
                  {new Date(e.createdAt).toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}
                </div>
              </div>
              {e.amount !== undefined && (
                <div className="font-display text-lg shrink-0">{formatNaira(e.amount)}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
