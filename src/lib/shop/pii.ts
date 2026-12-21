import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";
const AUTH_DATA = "fragforge-shop-order-address-v1";

function encryptionKey(): { key: Buffer; keyId: string } | null {
  const configured = process.env.SHOP_DATA_ENCRYPTION_KEY?.trim();
  if (!configured) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("SHOP_DATA_ENCRYPTION_KEY is required before storing customer addresses in production");
    }
    return null;
  }
  let key: Buffer | null = null;
  if (/^[a-f0-9]{64}$/i.test(configured)) key = Buffer.from(configured, "hex");
  else {
    const decoded = Buffer.from(configured, "base64");
    if (decoded.length === 32) key = decoded;
  }
  if (!key || key.length !== 32) {
    throw new Error("SHOP_DATA_ENCRYPTION_KEY must be a 32-byte key encoded as hex or base64");
  }
  return {
    key,
    keyId: createHash("sha256").update(key).digest("hex").slice(0, 16),
  };
}

/** Returns null when no encryption key is configured; callers must not claim encryption. */
export function encryptJsonForStorage(value: unknown): { ciphertext: string; keyId: string } | null {
  const material = encryptionKey();
  if (!material) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, material.key, iv);
  cipher.setAAD(Buffer.from(AUTH_DATA, "utf8"));
  const plaintext = Buffer.from(JSON.stringify(value), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: [VERSION, iv.toString("base64"), tag.toString("base64"), encrypted.toString("base64")].join("."),
    keyId: material.keyId,
  };
}

export function decryptJsonFromStorage<T>(ciphertext: string): T {
  const material = encryptionKey();
  if (!material) throw new Error("SHOP_DATA_ENCRYPTION_KEY is required to decrypt stored address data");
  const [version, ivValue, tagValue, encryptedValue] = ciphertext.split(".");
  if (version !== VERSION || !ivValue || !tagValue || !encryptedValue) {
    throw new Error("Encrypted payload has an unsupported format");
  }
  const decipher = createDecipheriv(ALGORITHM, material.key, Buffer.from(ivValue, "base64"));
  decipher.setAAD(Buffer.from(AUTH_DATA, "utf8"));
  decipher.setAuthTag(Buffer.from(tagValue, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(encryptedValue, "base64")),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(plaintext) as T;
}

export function addressEncryptionConfigured(): boolean {
  return Boolean(process.env.SHOP_DATA_ENCRYPTION_KEY?.trim());
}
