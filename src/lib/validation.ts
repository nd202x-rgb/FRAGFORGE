import { z } from "zod";

/** Single-line customer/administrative text must not contain CR/LF or other control characters. */
export function singleLineString(max: number) {
  return z
    .string()
    .max(max)
    .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), {
      message: "Control characters and line breaks are not allowed in this field",
    });
}

export function requiredSingleLineString(min: number, max: number) {
  return z
    .string()
    .min(min)
    .max(max)
    .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), {
      message: "Control characters and line breaks are not allowed in this field",
    });
}
