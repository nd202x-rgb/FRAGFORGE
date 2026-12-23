"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

function moneyToMinor(value: FormDataEntryValue | null): number {
  const raw = String(value ?? "").trim();
  if (!raw) return 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error(`Invalid money amount: ${raw}`);
  const [whole, fraction = ""] = raw.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function optionalMoneyToMinor(value: FormDataEntryValue | null): number | null {
  return String(value ?? "").trim() ? moneyToMinor(value) : null;
}

function optionalInteger(value: FormDataEntryValue | null): number | undefined {
  const raw = String(value ?? "").trim();
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Invalid non-negative integer: ${raw}`);
  return parsed;
}

function text(value: FormDataEntryValue | null): string {
  return String(value ?? "").trim();
}

function parseLines(value: string): string[] {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function parseAttributes(value: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const part of value.split(",").map((entry) => entry.trim()).filter(Boolean)) {
    const [key, attributeValue] = part.split("=").map((entry) => entry.trim());
    if (key && attributeValue) attributes[key] = attributeValue;
  }
  return attributes;
}

export function ManualImportForm({ categories }: { categories: Array<{ slug: string; name: string }> }) {
  const router = useRouter();
  const [destinationCount, setDestinationCount] = useState(1);
  const [formInstance, setFormInstance] = useState(0);
  const [imagesText, setImagesText] = useState("");
  const [uploadingCount, setUploadingCount] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ productId: number; importJobId: number } | null>(null);


  async function uploadProductImage(file: File | undefined) {
    if (!file) return;
    setUploadingCount((current) => current + 1);
    setError(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/admin/uploads/product-image", { method: "POST", body: form });
      const body = (await response.json().catch(() => ({}))) as { error?: string; data?: { url?: string } };
      if (!response.ok || !body.data?.url) throw new Error(body.error ?? "Image upload failed");
      const alt = file.name.replace(/\.(jpe?g|png|webp)$/i, "").replace(/[-_]+/g, " ").trim() || "Product image";
      setImagesText((current) => `${current}${current.trim() ? "\n" : ""}${body.data?.url}|${alt}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Image upload failed");
    } finally {
      setUploadingCount((current) => Math.max(0, current - 1));
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setPending(true);
    setError(null);
    setSuccess(null);
    try {
      const form = new FormData(formElement);
      const shipsTo = text(form.get("shipsTo"))
        .split(/[\s,]+/)
        .map((entry) => entry.trim().toUpperCase())
        .filter((entry) => /^[A-Z]{2}$/.test(entry));

      const destinations = Array.from({ length: destinationCount }, (_, index) => {
        const countryCode = text(form.get(`destinationCountry${index}`)).toUpperCase();
        if (!countryCode) return null;
        return {
          countryCode,
          shippingCostMinor: optionalMoneyToMinor(form.get(`destinationShipping${index}`)),
          currency: text(form.get("costCurrency")) || "USD",
          deliveryMinDays: optionalInteger(form.get(`destinationMinDays${index}`)) ?? null,
          deliveryMaxDays: optionalInteger(form.get(`destinationMaxDays${index}`)) ?? null,
          notes: text(form.get(`destinationNotes${index}`)),
        };
      }).filter(Boolean);

      const variantLines = parseLines(text(form.get("variantsText")));
      const variants = variantLines.map((line, index) => {
        const [sku, name, supplierVariantId = "", attributes = "", stockStatus = "unknown", exactCost = "", exactShipping = ""] = line.split("|").map((part) => part.trim());
        if (!sku || !name) throw new Error(`Variant line ${index + 1} must be: SKU|Name|supplier variant id|attributes|stock status|exact cost|exact shipping`);
        if ((exactCost && !exactShipping) || (!exactCost && exactShipping)) {
          throw new Error(`Variant line ${index + 1} must include both exact supplier cost and exact supplier shipping, or neither`);
        }
        return {
          sku,
          name,
          supplierVariantId: supplierVariantId || undefined,
          attributes: parseAttributes(attributes),
          stockStatus: ["unknown", "in_stock", "out_of_stock", "limited", "preorder"].includes(stockStatus)
            ? stockStatus
            : "unknown",
          supplierCostMinor: exactCost ? moneyToMinor(exactCost) : undefined,
          supplierShippingMinor: exactShipping ? moneyToMinor(exactShipping) : undefined,
        };
      });

      const payload = {
        title: text(form.get("title")),
        slug: text(form.get("slug")) || undefined,
        description: text(form.get("description")),
        categorySlug: text(form.get("categorySlug")),
        scale: text(form.get("scale")) || undefined,
        manufacturer: text(form.get("manufacturer")) || undefined,
        brand: text(form.get("brand")) || undefined,
        supplierName: text(form.get("supplierName")),
        supplierType: text(form.get("supplierType")) || "manual",
        supplierUrl: text(form.get("supplierUrl")) || undefined,
        supplierProductUrl: text(form.get("supplierProductUrl")),
        supplierCostMinor: moneyToMinor(form.get("supplierCost")),
        supplierShippingMinor: moneyToMinor(form.get("supplierShipping")),
        otherCostMinor: moneyToMinor(form.get("otherCost")),
        costCurrency: text(form.get("costCurrency")) || "USD",
        availabilityState: text(form.get("availabilityState")) || "unknown",
        stockQuantity: optionalInteger(form.get("stockQuantity")) ?? null,
        shipsTo,
        deliveryMinDays: optionalInteger(form.get("deliveryMinDays")),
        deliveryMaxDays: optionalInteger(form.get("deliveryMaxDays")),
        destinations,
        verificationNotes: text(form.get("verificationNotes")),
        authenticityStatus: text(form.get("authenticityStatus")) || "unverified",
        authenticityNotes: text(form.get("authenticityNotes")),
        images: parseLines(imagesText).map((line) => {
          const [url, alt = ""] = line.split("|").map((part) => part.trim());
          return { url, alt };
        }),
        variants,
        specifications: parseLines(text(form.get("specificationsText"))).map((line) => {
          const separator = line.indexOf("=");
          if (separator <= 0) throw new Error(`Specification '${line}' must use Name=value`);
          return { name: line.slice(0, separator).trim(), value: line.slice(separator + 1).trim() };
        }),
      };

      const response = await fetch("/api/admin/imports/manual", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const issues = Array.isArray(body.issues)
          ? body.issues.map((issue: { path?: string; message?: string }) => `${issue.path}: ${issue.message}`).join("; ")
          : "";
        throw new Error(`${body.error ?? "Import failed"}${issues ? ` — ${issues}` : ""}`);
      }
      setSuccess(body.data);
      formElement.reset();
      setImagesText("");
      setDestinationCount(1);
      setFormInstance((current) => current + 1);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Import failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <form key={formInstance} onSubmit={submit} className="space-y-6">
      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800">{error}</div>}
      {success && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <strong>Import draft created.</strong> Product #{success.productId} is pending approval and hidden publicly.{" "}
          <Link href={`/admin/products/${success.productId}`} className="font-bold underline">Open review</Link>
        </div>
      )}

      <section className="admin-card p-5">
        <h2 className="text-lg font-black">1. Individual supplier product URL</h2>
        <p className="admin-muted mt-1 text-sm leading-5">
          The URL is validated locally only. This form never fetches, crawls or scrapes a supplier. Enter facts you personally verified; choose AliExpress only for an individual AliExpress item URL.
        </p>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <label className="lg:col-span-2">
            <span className="admin-label">Supplier product URL *</span>
            <input required name="supplierProductUrl" className="admin-input" placeholder="https://www.aliexpress.com/item/1234567890.html" />
          </label>
          <label>
            <span className="admin-label">Supplier/store name *</span>
            <input required name="supplierName" className="admin-input" placeholder="Verified supplier store name" />
          </label>
          <label>
            <span className="admin-label">Supplier type</span>
            <select name="supplierType" className="admin-select" defaultValue="aliexpress">
              <option value="aliexpress">AliExpress manual paste-and-verify</option>
              <option value="manual">Independent manual supplier</option>
              <option value="other">Other verified supplier</option>
            </select>
          </label>
          <label>
            <span className="admin-label">Supplier/store URL</span>
            <input name="supplierUrl" className="admin-input" placeholder="https://example-store.aliexpress.com" />
          </label>
        </div>
      </section>

      <section className="admin-card p-5">
        <h2 className="text-lg font-black">2. Verified product facts</h2>
        <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <label className="lg:col-span-2"><span className="admin-label">Product title *</span><input required name="title" className="admin-input" /></label>
          <label><span className="admin-label">Custom slug</span><input name="slug" className="admin-input" placeholder="auto-generated-if-blank" /></label>
          <label className="lg:col-span-2">
            <span className="admin-label">Catalog category *</span>
            <select required name="categorySlug" className="admin-select" defaultValue="">
              <option value="" disabled>Choose an existing category</option>
              {categories.map((category) => (
                <option key={category.slug} value={category.slug}>{category.name}</option>
              ))}
            </select>
          </label>
          <p className="admin-muted self-end text-xs leading-5">
            Import never creates or renames categories. The canonical collectibles taxonomy is fixed here; any additional taxonomy change must be a deliberate separate administration decision.
          </p>
          <label><span className="admin-label">Scale (blank if not verified)</span><input name="scale" className="admin-input" placeholder="1:64" /></label>
          <label><span className="admin-label">Manufacturer (blank if not verified)</span><input name="manufacturer" className="admin-input" /></label>
          <label><span className="admin-label">Brand/IP</span><input name="brand" className="admin-input" /></label>
          <label>
            <span className="admin-label">Authenticity/IP status</span>
            <select name="authenticityStatus" className="admin-select" defaultValue="unverified">
              <option value="unverified">Unverified</option>
              <option value="genuine_evidence">Genuine evidence obtained</option>
              <option value="licensed">Licensed merchandise</option>
              <option value="not_applicable">Not applicable</option>
            </select>
          </label>
          <label className="md:col-span-2 lg:col-span-3">
            <span className="admin-label">Description (plain text or supplier HTML; HTML is stripped server-side)</span>
            <textarea name="description" rows={5} className="admin-textarea" />
          </label>
          <label className="md:col-span-2 lg:col-span-3">
            <span className="admin-label">Authenticity/licensing evidence notes</span>
            <textarea name="authenticityNotes" rows={3} className="admin-textarea" placeholder="Record what evidence was checked. Presence on AliExpress is not proof of resale rights." />
          </label>
        </div>
      </section>

      <section className="admin-card p-5">
        <h2 className="text-lg font-black">3. Private supplier economics and availability</h2>
        <p className="admin-muted mt-1 text-sm">These private values are stored only in admin-only supply records and never placed in public product DTOs.</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <label><span className="admin-label">Supplier cost *</span><input required name="supplierCost" inputMode="decimal" className="admin-input" placeholder="12.50" /></label>
          <label><span className="admin-label">Base supplier shipping *</span><input required name="supplierShipping" inputMode="decimal" className="admin-input" placeholder="3.00" /></label>
          <label><span className="admin-label">Other costs</span><input name="otherCost" inputMode="decimal" className="admin-input" placeholder="0.00" /></label>
          <label>
            <span className="admin-label">Currency</span>
            <select name="costCurrency" className="admin-select" defaultValue="USD"><option>USD</option><option>LKR</option></select>
          </label>
          <label>
            <span className="admin-label">Availability</span>
            <select name="availabilityState" className="admin-select" defaultValue="unknown">
              <option value="unknown">Unknown</option><option value="available">Available</option><option value="low_stock">Low stock</option><option value="out_of_stock">Out of stock</option><option value="discontinued">Discontinued</option>
            </select>
          </label>
          <label><span className="admin-label">Verified stock quantity</span><input name="stockQuantity" inputMode="numeric" className="admin-input" placeholder="blank if unknown" /></label>
          <label><span className="admin-label">General delivery min days</span><input name="deliveryMinDays" inputMode="numeric" className="admin-input" /></label>
          <label><span className="admin-label">General delivery max days</span><input name="deliveryMaxDays" inputMode="numeric" className="admin-input" /></label>
          <label className="md:col-span-2 lg:col-span-4"><span className="admin-label">Verified ship-to country codes</span><input name="shipsTo" className="admin-input" placeholder="LK US GB AU" /></label>
        </div>
      </section>

      <section className="admin-card p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black">4. Destination-specific verification</h2>
            <p className="admin-muted mt-1 text-sm">Add only destinations you verified. Unsupported or unverified countries fail closed.</p>
          </div>
          <button type="button" className="admin-button admin-button-secondary" onClick={() => setDestinationCount((count) => count + 1)}>Add destination</button>
        </div>
        <div className="mt-4 space-y-3">
          {Array.from({ length: destinationCount }, (_, index) => (
            <div key={index} className="grid gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-3 md:grid-cols-6">
              <label><span className="admin-label">Country</span><input name={`destinationCountry${index}`} className="admin-input" placeholder="LK" maxLength={2} /></label>
              <label><span className="admin-label">Shipping</span><input name={`destinationShipping${index}`} className="admin-input" placeholder="4.50" /></label>
              <label><span className="admin-label">Min days</span><input name={`destinationMinDays${index}`} className="admin-input" inputMode="numeric" /></label>
              <label><span className="admin-label">Max days</span><input name={`destinationMaxDays${index}`} className="admin-input" inputMode="numeric" /></label>
              <label className="md:col-span-2"><span className="admin-label">Evidence/notes</span><input name={`destinationNotes${index}`} className="admin-input" /></label>
            </div>
          ))}
        </div>
      </section>

      <section className="admin-card p-5">
        <h2 className="text-lg font-black">5. Images, variants and specifications</h2>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <label>
            <span className="admin-label">Image URLs/paths, one per line: URL|alt text</span>
            <textarea name="imagesText" rows={7} className="admin-textarea" placeholder={"/uploads/products/licensed-image.jpg|Front view"} value={imagesText} onChange={(event) => setImagesText(event.target.value)} />
            <input type="file" accept="image/jpeg,image/png,image/webp" className="admin-input mt-2" onChange={(event) => void uploadProductImage(event.target.files?.[0])} />
            <p className="admin-muted mt-1 text-xs">Do not copy supplier images unless AliExpress/supplier authorization or licensing permits it. Publication remains blocked until rights are approved.</p>
          </label>
          <label>
            <span className="admin-label">Variants, one per line</span>
            <textarea name="variantsText" rows={7} className="admin-textarea" placeholder={"RED-164|Red|supplier-red|color=red|in_stock|8.00|2.50"} />
            <p className="admin-muted mt-1 text-xs">Format: SKU|Display name|supplier variant id|key=value,color=blue|stock status|exact supplier cost|exact supplier shipping. The final two fields are optional but must be supplied together when SKU economics differ. Leave variants blank when the supplier product genuinely has no variants; the system will not invent a default variant.</p>
          </label>
          <label className="lg:col-span-2">
            <span className="admin-label">Specifications, one per line: Name=value</span>
            <textarea name="specificationsText" rows={4} className="admin-textarea" placeholder={"Scale=1:64\nMaterial=Diecast metal"} />
          </label>
        </div>
      </section>

      <section className="admin-card p-5">
        <h2 className="text-lg font-black">6. Verification statement</h2>
        <label>
          <span className="admin-label">Verification notes *</span>
          <textarea required name="verificationNotes" rows={4} className="admin-textarea" placeholder="State exactly how and when you verified title, variants, price, shipping, destinations, stock and delivery estimates. Do not claim unverified facts." />
        </label>
        <button disabled={pending || uploadingCount > 0} className="admin-button mt-5">{pending ? "Creating pending draft…" : uploadingCount > 0 ? "Waiting for image upload…" : "Create pending approval draft"}</button>
      </section>
    </form>
  );
}
