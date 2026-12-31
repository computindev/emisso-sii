// Adapted from Yugoxc/dte-chile (MIT). See LICENSE.dte-chile.
import { z } from "zod";
import { formatRut, validateRut } from "../utils";

export const rut = z.string().transform((value) => formatRut(value).toUpperCase())
  .pipe(z.string().regex(/^[1-9]\d{0,7}-[\dK]$/).refine(validateRut, "Invalid RUT"));

export const date = z.string().date().refine(
  (s) => s >= "2000-01-01" && s <= "2050-12-31", "Date outside SII range"
);

export const text = (length: number) =>
  z.string().regex(/^[\x20-\x7E\xA0-\xFF]+$/, "Expected printable ISO-8859-1 text")
    .trim().min(1).max(length);

export function el(name: string, value?: string | number | string[]): string {
  if (value === undefined) return "";
  const body = Array.isArray(value) ? value.join("") :
    String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<${name}>${body}</${name}>`;
}

export function timestamp(now: Date): string {
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).format(z.date().parse(now)).replace(" ", "T");
  date.parse(local.slice(0, 10));
  return local;
}

export function latin1(xml: string): Buffer {
  if (/[^\x00-\xFF]/.test(xml) || xml.split("\n").some((line) => line.length >= 4090)) {
    throw new Error("Invalid ISO-8859-1 text or line too long for SII");
  }
  return Buffer.from(xml, "latin1");
}
