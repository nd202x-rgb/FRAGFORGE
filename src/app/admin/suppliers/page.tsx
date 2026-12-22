import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { listSuppliers, listSupplyRecords } from "@/lib/shop/suppliers";
import { SupplierAdminClient } from "@/components/admin/SupplierAdminClient";

export const metadata: Metadata = { title: "Suppliers" };
export const dynamic = "force-dynamic";

export default async function AdminSuppliersPage(props: PageProps<"/admin/suppliers">) {
  const actor = await requireAdmin();
  const searchParams = await props.searchParams;
  const rawSupplyId = Array.isArray(searchParams.supplyId) ? searchParams.supplyId[0] : searchParams.supplyId;
  const initialSupplyId = rawSupplyId ? Number.parseInt(rawSupplyId, 10) : undefined;
  const suppliers = listSuppliers(actor);
  const supplyRecords = listSupplyRecords(actor);

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6">
        <p className="admin-chip">Private supplier operations</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight text-zinc-950">Suppliers, availability and delivery estimates</h1>
        <p className="admin-muted mt-3 max-w-4xl text-sm leading-6">
          Maintain supplier identities, private buying/shipping costs, stock availability, verified ship-to countries and destination-specific
          delivery estimates. Every update requires verification notes and is audit-logged. Countries without verified facts remain unsupported.
        </p>
      </div>
      <SupplierAdminClient
        suppliers={suppliers}
        supplyRecords={supplyRecords}
        initialSupplyId={Number.isSafeInteger(initialSupplyId) ? initialSupplyId : undefined}
      />
    </main>
  );
}
