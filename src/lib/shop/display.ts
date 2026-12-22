import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { getDb } from "../db";
import { convertMinorAmount } from "./pricing-core";
import type { PublicDisplayMoneyDTO, PublicMoneyDTO } from "./types";

function minorUnits(db: DatabaseSync, currency: string): number {
  const row = db
    .prepare("SELECT minor_units FROM shop_currencies WHERE code = ?")
    .get(currency) as { minor_units: number } | undefined;
  return row?.minor_units ?? 2;
}

export function formatPublicMoney(
  money: PublicMoneyDTO,
  db: DatabaseSync = getDb(),
  locale = "en-US",
): string {
  const units = minorUnits(db, money.currency);
  const value = money.amountMinor / 10 ** units;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: money.currency,
      minimumFractionDigits: units,
      maximumFractionDigits: units,
    }).format(value);
  } catch {
    return `${money.currency} ${value.toFixed(units)}`;
  }
}

function activeFxRow(
  db: DatabaseSync,
  sourceCurrency: string,
  targetCurrency: string,
): { rate: string } | null {
  const row = db
    .prepare(
      `SELECT rate FROM shop_fx_rates
       WHERE base_currency = ? AND target_currency = ? AND active = 1
       ORDER BY fetched_at DESC, id DESC LIMIT 1`,
    )
    .get(sourceCurrency, targetCurrency) as { rate: string } | undefined;
  return row ?? null;
}

/**
 * Converts only final customer-visible selling amounts. If no auditable FX
 * rate exists it explicitly falls back to the original selling currency instead
 * of inventing an exchange rate.
 */
export function displayPublicMoney(
  money: PublicMoneyDTO | null,
  targetCurrency: string | null | undefined,
  db: DatabaseSync = getDb(),
): PublicDisplayMoneyDTO | null {
  if (!money) return null;
  const requested = (targetCurrency || money.currency).toUpperCase();
  if (requested === money.currency) {
    return {
      amountMinor: money.amountMinor,
      currency: money.currency,
      formatted: formatPublicMoney(money, db),
      sourceAmountMinor: money.amountMinor,
      sourceCurrency: money.currency,
      conversionApplied: false,
      conversionAvailable: true,
    };
  }

  const fx = activeFxRow(db, money.currency, requested);
  if (!fx) {
    return {
      amountMinor: money.amountMinor,
      currency: money.currency,
      formatted: formatPublicMoney(money, db),
      sourceAmountMinor: money.amountMinor,
      sourceCurrency: money.currency,
      conversionApplied: false,
      conversionAvailable: false,
    };
  }

  const converted = {
    amountMinor: convertMinorAmount(money.amountMinor, fx.rate),
    currency: requested,
  };
  return {
    amountMinor: converted.amountMinor,
    currency: converted.currency,
    formatted: formatPublicMoney(converted, db),
    sourceAmountMinor: money.amountMinor,
    sourceCurrency: money.currency,
    conversionApplied: true,
    conversionAvailable: true,
  };
}
