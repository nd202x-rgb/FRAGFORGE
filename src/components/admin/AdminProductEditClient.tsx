"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface AdminImage {
  id: number;
  url: string;
  alt: string;
  rightsStatus: string;
  sourceType: string;
  isPrimary: boolean;
}

interface AdminVariant {
  id: number;
  sku: string;
  name: string;
  supplierVariantId: string | null;
  stockStatus: string;
  isActive: boolean;
}

interface AdminSpecification {
  id: number;
  name: string;
  value: string;
  sortOrder: number;
}

async function call(url: string, method: string, body?: unknown): Promise<{ ok: boolean; message: string }> {
  const response = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as { error?: string };
  return { ok: response.ok, message: response.ok ? "Saved" : json.error ?? "Request failed" };
}

const RIGHTS_OPTIONS = ["unverified", "approved", "licensed", "supplier_provided", "owned", "rejected"];

export function AdminProductEditClient({
  productId,
  initial,
  images,
  variants,
  specifications,
  categories,
}: {
  productId: number;
  initial: {
    title: string;
    description: string;
    scale: string | null;
    manufacturer: string | null;
    brand: string | null;
    categoryId: number | null;
    verificationNotes: string;
  };
  images: AdminImage[];
  variants: AdminVariant[];
  specifications: AdminSpecification[];
  categories: Array<{ id: number; name: string }>;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [imageUrl, setImageUrl] = useState("");

  async function run(action: () => Promise<{ ok: boolean; message: string }>) {
    setBusy(true);
    const result = await action();
    setNotice(result.message);
    setBusy(false);
    if (result.ok) router.refresh();
  }

  async function submitDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(() =>
      call(`/api/admin/products/${productId}`, "PATCH", {
        title: String(form.get("title") ?? ""),
        description: String(form.get("description") ?? ""),
        scale: String(form.get("scale") ?? "").trim() || null,
        manufacturer: String(form.get("manufacturer") ?? "").trim() || null,
        brand: String(form.get("brand") ?? "").trim() || null,
        categoryId: form.get("categoryId") ? Number(form.get("categoryId")) : null,
        verificationNotes: String(form.get("verificationNotes") ?? ""),
      }),
    );
  }

  async function submitImage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(() =>
      call(`/api/admin/products/${productId}/images`, "POST", {
        url: String(form.get("imageUrl") ?? ""),
        alt: String(form.get("imageAlt") ?? ""),
        sourceType: String(form.get("imageSourceType") ?? "manual"),
        sourceUrl: String(form.get("imageSourceUrl") ?? "").trim() || null,
        rightsStatus: String(form.get("imageRights") ?? "unverified"),
        isPrimary: form.get("imagePrimary") === "on",
      }),
    );
    (event.target as HTMLFormElement).reset();
    setImageUrl("");
  }

  async function uploadImage(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setNotice("");
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/admin/uploads/product-image", { method: "POST", body: form });
      const body = (await response.json().catch(() => ({}))) as { error?: string; data?: { url?: string } };
      if (!response.ok || !body.data?.url) throw new Error(body.error ?? "Image upload failed");
      setImageUrl(body.data.url);
      setNotice("Image uploaded. Complete rights evidence before saving it to the product.");
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "Image upload failed");
    } finally {
      setBusy(false);
    }
  }

  async function submitVariant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(() =>
      call(`/api/admin/products/${productId}/variants`, "POST", {
        variantId: form.get("variantId") ? Number(form.get("variantId")) : undefined,
        sku: String(form.get("sku") ?? ""),
        name: String(form.get("name") ?? ""),
        supplierVariantId: String(form.get("supplierVariantId") ?? "").trim() || null,
        stockStatus: String(form.get("stockStatus") ?? "unknown"),
        isActive: form.get("isActive") === "on",
      }),
    );
  }

  async function submitSpecification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(() =>
      call(`/api/admin/products/${productId}/specifications`, "POST", {
        specificationId: form.get("specificationId") ? Number(form.get("specificationId")) : undefined,
        name: String(form.get("specificationName") ?? ""),
        value: String(form.get("specificationValue") ?? ""),
        sortOrder: Number(form.get("sortOrder") ?? 0) || 0,
      }),
    );
  }

  return (
    <div className="space-y-5">
      {notice && <p className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-bold">{notice}</p>}

      <section className="admin-card p-5">
        <h2 className="text-xl font-black">Edit catalog details</h2>
        <p className="admin-muted mt-1 text-sm">
          Scale and manufacturer must remain blank when unverified — never infer them from supplier listings.
        </p>
        <form onSubmit={submitDetails} className="mt-4 grid gap-3">
          <label className="block"><span className="admin-label">Title</span>
            <input name="title" required className="admin-input" defaultValue={initial.title} /></label>
          <label className="block"><span className="admin-label">Description (plain text)</span>
            <textarea name="description" className="admin-textarea min-h-32" defaultValue={initial.description} /></label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block"><span className="admin-label">Scale (verified only)</span>
              <input name="scale" className="admin-input" defaultValue={initial.scale ?? ""} placeholder="1:64" /></label>
            <label className="block"><span className="admin-label">Manufacturer (verified only)</span>
              <input name="manufacturer" className="admin-input" defaultValue={initial.manufacturer ?? ""} /></label>
            <label className="block"><span className="admin-label">Brand/IP</span>
              <input name="brand" className="admin-input" defaultValue={initial.brand ?? ""} /></label>
          </div>
          <label className="block"><span className="admin-label">Category</span>
            <select name="categoryId" className="admin-select" defaultValue={initial.categoryId ?? ""}>
              <option value="">Uncategorized</option>
              {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select></label>
          <label className="block"><span className="admin-label">Verification notes (private)</span>
            <textarea name="verificationNotes" className="admin-textarea" defaultValue={initial.verificationNotes} maxLength={4000} /></label>
          <div><button className="admin-button" disabled={busy}>Save details</button></div>
        </form>
      </section>

      <section className="admin-card p-5">
        <h2 className="text-xl font-black">Variants</h2>
        <p className="admin-muted mt-1 text-sm">Correct only real supplier variants. Out-of-stock variants cannot be added to carts or ordered.</p>
        <div className="mt-4 space-y-3">
          {variants.map((variant) => (
            <form key={variant.id} onSubmit={submitVariant} className="grid gap-3 rounded-xl border border-zinc-200 p-3 sm:grid-cols-2 lg:grid-cols-6">
              <input type="hidden" name="variantId" value={variant.id} />
              <div className="sm:col-span-2 lg:col-span-6 -mb-1 text-xs font-bold text-zinc-500">Variant numeric id #{variant.id} — use this id when creating exact variant supplier economics</div>
              <label><span className="admin-label">SKU</span><input name="sku" required className="admin-input" defaultValue={variant.sku} /></label>
              <label><span className="admin-label">Name</span><input name="name" required className="admin-input" defaultValue={variant.name} /></label>
              <label><span className="admin-label">Supplier variant id</span><input name="supplierVariantId" className="admin-input" defaultValue={variant.supplierVariantId ?? ""} /></label>
              <label><span className="admin-label">Stock</span>
                <select name="stockStatus" className="admin-select" defaultValue={variant.stockStatus}>
                  {['unknown','in_stock','out_of_stock','limited','preorder'].map((status) => <option key={status} value={status}>{status.replaceAll('_',' ')}</option>)}
                </select></label>
              <label className="flex items-end gap-2 pb-2 text-sm font-bold"><input type="checkbox" name="isActive" defaultChecked={variant.isActive} /> Active</label>
              <div className="flex items-end"><button className="admin-button" disabled={busy}>Save</button></div>
            </form>
          ))}
        </div>
        <form onSubmit={submitVariant} className="mt-4 grid gap-3 rounded-xl bg-zinc-50 p-4 sm:grid-cols-2 lg:grid-cols-6">
          <label><span className="admin-label">New SKU</span><input name="sku" required className="admin-input" /></label>
          <label><span className="admin-label">Name</span><input name="name" required className="admin-input" /></label>
          <label><span className="admin-label">Supplier variant id</span><input name="supplierVariantId" className="admin-input" /></label>
          <label><span className="admin-label">Stock</span>
            <select name="stockStatus" className="admin-select" defaultValue="unknown">
              {['unknown','in_stock','out_of_stock','limited','preorder'].map((status) => <option key={status} value={status}>{status.replaceAll('_',' ')}</option>)}
            </select></label>
          <label className="flex items-end gap-2 pb-2 text-sm font-bold"><input type="checkbox" name="isActive" defaultChecked /> Active</label>
          <div className="flex items-end"><button className="admin-button" disabled={busy}>Add variant</button></div>
        </form>
      </section>

      <section className="admin-card p-5">
        <h2 className="text-xl font-black">Specifications</h2>
        <div className="mt-4 space-y-3">
          {specifications.map((specification) => (
            <form key={specification.id} onSubmit={submitSpecification} className="grid gap-3 rounded-xl border border-zinc-200 p-3 md:grid-cols-[1fr_2fr_7rem_auto]">
              <input type="hidden" name="specificationId" value={specification.id} />
              <label><span className="admin-label">Name</span><input name="specificationName" required className="admin-input" defaultValue={specification.name} /></label>
              <label><span className="admin-label">Verified value</span><input name="specificationValue" required className="admin-input" defaultValue={specification.value} /></label>
              <label><span className="admin-label">Sort</span><input name="sortOrder" inputMode="numeric" className="admin-input" defaultValue={specification.sortOrder} /></label>
              <div className="flex items-end"><button className="admin-button" disabled={busy}>Save</button></div>
            </form>
          ))}
        </div>
        <form onSubmit={submitSpecification} className="mt-4 grid gap-3 rounded-xl bg-zinc-50 p-4 md:grid-cols-[1fr_2fr_7rem_auto]">
          <label><span className="admin-label">New name</span><input name="specificationName" required className="admin-input" /></label>
          <label><span className="admin-label">Verified value</span><input name="specificationValue" required className="admin-input" /></label>
          <label><span className="admin-label">Sort</span><input name="sortOrder" inputMode="numeric" className="admin-input" defaultValue={0} /></label>
          <div className="flex items-end"><button className="admin-button" disabled={busy}>Add specification</button></div>
        </form>
      </section>

      <section className="admin-card p-5">
        <h2 className="text-xl font-black">Images &amp; rights</h2>
        <p className="admin-muted mt-1 text-sm">
          Only use API-provided assets within approved scope, supplier-provided/licensed assets, or owned media.
          Publication is blocked while any image has unverified or rejected rights. Do not copy AliExpress images
          without written/licensed permission.
        </p>
        <ul className="mt-4 space-y-2">
          {images.length === 0 && <li className="text-sm text-zinc-500">No images yet.</li>}
          {images.map((image) => (
            <li key={image.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 p-3 text-sm">
              <div className="min-w-0">
                <p className="max-w-md truncate font-bold" title={image.url}>{image.url}</p>
                <p className="admin-muted text-xs">
                  {image.sourceType} · rights: <strong>{image.rightsStatus}</strong>{image.isPrimary ? " · primary" : ""} · {image.alt || "no alt"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className="admin-select w-40"
                  defaultValue={image.rightsStatus}
                  disabled={busy}
                  onChange={(event) =>
                    void run(() => call(`/api/admin/images/${image.id}`, "PATCH", { rightsStatus: event.target.value }))
                  }
                >
                  {RIGHTS_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
                <button
                  className="admin-button admin-button-danger px-2 py-1 text-xs"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("Delete this image?")) void run(() => call(`/api/admin/images/${image.id}`, "DELETE"));
                  }}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
        <form onSubmit={submitImage} className="mt-4 grid gap-3 rounded-xl bg-zinc-50 p-4 sm:grid-cols-2">
          <label className="block sm:col-span-2"><span className="admin-label">Image URL (authorized HTTPS or /uploads/products)</span>
            <input name="imageUrl" required className="admin-input" placeholder="https://… or /uploads/products/…" value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} /></label>
          <label className="block sm:col-span-2"><span className="admin-label">Upload owned/licensed image (JPEG, PNG or WebP, max 5 MB)</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" className="admin-input" disabled={busy} onChange={(event) => void uploadImage(event.target.files?.[0])} />
          </label>
          <label className="block"><span className="admin-label">Alt text</span><input name="imageAlt" className="admin-input" /></label>
          <label className="block"><span className="admin-label">Source type</span>
            <select name="imageSourceType" className="admin-select" defaultValue="manual">
              <option value="manual">Manual/verified</option>
              <option value="api">Official API (approved scope)</option>
              <option value="supplier_provided">Supplier provided</option>
              <option value="licensed">Licensed</option>
              <option value="owned">Owned</option>
            </select></label>
          <label className="block"><span className="admin-label">Evidence/source URL</span><input name="imageSourceUrl" className="admin-input" /></label>
          <label className="block"><span className="admin-label">Rights status</span>
            <select name="imageRights" className="admin-select" defaultValue="unverified">
              {RIGHTS_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
            </select></label>
          <label className="flex items-center gap-2 text-sm font-bold">
            <input type="checkbox" name="imagePrimary" /> Primary image
          </label>
          <div><button className="admin-button" disabled={busy}>Add image</button></div>
        </form>
      </section>

      <section className="admin-card border-red-200 p-5">
        <h2 className="text-xl font-black text-red-900">Delete product</h2>
        <p className="admin-muted mt-1 text-sm">
          Permanently removes catalog, supplier-cost, pricing, image, variant and specification records. Historical customer order item snapshots remain intact but are detached from this product.
        </p>
        <button
          type="button"
          className="admin-button admin-button-danger mt-4"
          disabled={busy}
          onClick={() => {
            if (!window.confirm("Permanently delete this product? This cannot be undone.")) return;
            void (async () => {
              setBusy(true);
              const result = await call(`/api/admin/products/${productId}`, "DELETE");
              setBusy(false);
              if (!result.ok) {
                setNotice(result.message);
                return;
              }
              router.push("/admin/products");
              router.refresh();
            })();
          }}
        >
          Delete product permanently
        </button>
      </section>
    </div>
  );
}
