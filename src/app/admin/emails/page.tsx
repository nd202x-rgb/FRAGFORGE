import type { Metadata } from "next";
import Link from "next/link";
import { EmailOutboxActions, RetryEmailButton } from "@/components/admin/EmailOutboxClient";
import { requireAdmin } from "@/lib/auth";
import { listEmailOutbox } from "@/lib/shop/email";

export const metadata: Metadata = { title: "Email outbox" };
export const dynamic = "force-dynamic";

export default async function AdminEmailsPage() {
  const actor = await requireAdmin();
  const emails = listEmailOutbox(actor, 150);
  const missing = [
    !process.env.RESEND_API_KEY ? "RESEND_API_KEY" : null,
    !process.env.ORDERS_FROM_EMAIL ? "ORDERS_FROM_EMAIL" : null,
    !(process.env.ADMIN_ORDER_EMAIL || process.env.ADMIN_EMAIL) ? "ADMIN_ORDER_EMAIL or ADMIN_EMAIL" : null,
    !process.env.APP_BASE_URL ? "APP_BASE_URL" : null,
  ].filter(Boolean) as string[];

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6 grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="admin-card p-6">
          <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">Transactional notifications</p>
          <h2 className="mt-2 text-3xl font-black tracking-tight">Email outbox</h2>
          <p className="admin-muted mt-2 max-w-3xl text-sm leading-6">
            Customer/admin notifications are inserted only after order state is saved and use unique idempotency keys. Delivery errors are recorded here; rows are never simulated as sent.
          </p>
          <div className="mt-4"><EmailOutboxActions /></div>
        </div>
        <div className="admin-card p-6">
          <h3 className="text-xl font-black">Delivery configuration</h3>
          {missing.length ? (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
              Missing or incomplete server configuration: {missing.join(", ")}. Also verify the Resend sender/domain and test real delivery before launch.
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">
              Required environment variables exist. Domain verification and real delivery still require operational testing.
            </div>
          )}
          <p className="admin-muted mt-3 text-xs leading-5">Secret values are never displayed. Required slots: RESEND_API_KEY, ORDERS_FROM_EMAIL, ADMIN_ORDER_EMAIL (or fallback ADMIN_EMAIL), APP_BASE_URL.</p>
        </div>
      </div>

      <div className="admin-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1050px] text-left text-sm">
            <thead className="border-b border-zinc-950/10 bg-zinc-100 text-xs uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Recipient</th>
                <th className="px-4 py-3">Order</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Attempts</th>
                <th className="px-4 py-3">Error</th>
                <th className="px-4 py-3">Sent</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/10">
              {emails.map((email) => (
                <tr key={email.id}>
                  <td className="px-4 py-3">
                    <p className="font-black">{email.subject}</p>
                    <p className="admin-muted text-xs">{email.emailType} · #{email.id}</p>
                  </td>
                  <td className="px-4 py-3">{email.recipient}</td>
                  <td className="px-4 py-3">
                    {email.orderNumber ? <Link className="font-bold hover:underline" href={`/admin/orders/${email.orderNumber}`}>{email.orderNumber}</Link> : "—"}
                  </td>
                  <td className="px-4 py-3"><span className="admin-chip">{email.status}</span></td>
                  <td className="px-4 py-3">{email.attempts}</td>
                  <td className="max-w-[280px] px-4 py-3 text-xs text-red-800">{email.error ?? "—"}</td>
                  <td className="admin-muted px-4 py-3 text-xs">{email.sentAt ?? "—"}</td>
                  <td className="px-4 py-3"><RetryEmailButton outboxId={email.id} disabled={!["failed", "disabled"].includes(email.status)} /></td>
                </tr>
              ))}
              {emails.length === 0 && <tr><td colSpan={8} className="admin-muted px-4 py-12 text-center">No email outbox rows yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
