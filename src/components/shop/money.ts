export interface ClientMoney {
  amountMinor: number;
  currency: string;
}

export function formatClientMoney(money: ClientMoney | null | undefined): string {
  if (!money) return "Price unavailable";
  const value = money.amountMinor / 100;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: money.currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${money.currency} ${value.toFixed(2)}`;
  }
}
