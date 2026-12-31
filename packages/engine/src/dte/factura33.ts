// Adapted from dte-chile's emision/montos.ts and sii/dte.ts (MIT). See LICENSE.dte-chile.
import { z } from "zod";
import { DteDocumentSchema, DteItemSchema, type DteDocument } from "../types";
import { date, el, rut, text } from "./xml";

const pesos = z.number().int().safe().nonnegative();
const folio = pesos.min(1).max(9_999_999_999);
const party = {
  rut, razonSocial: text(100), direccion: text(70),
  comuna: text(20), ciudad: text(20).optional(),
};

const invoice = DteDocumentSchema.extend({
  tipoDte: z.literal("33"),
  fechaEmision: date,
  folio,
  emisor: z.object({ ...party, giro: text(80), actividadEconomica: z.number().int().min(1).max(999999) }).strict(),
  receptor: z.object({ ...party, giro: text(40) }).strict(),
  items: z.array(DteItemSchema.extend({
    nombre: text(80),
    cantidad: z.number().positive().lt(1e12),
    precioUnitario: z.number().positive().lt(1e12),
    montoItem: pesos,
  }).strict()).min(1).max(60),
  montoNeto: pesos.optional(),
  montoExento: pesos.optional(),
  iva: pesos.optional(),
  montoTotal: pesos.positive(),
  referencias: z.array(DteDocumentSchema.shape.referencias.unwrap().element.extend({
    folioRef: folio, fechaRef: date, razonRef: text(90).optional(),
  }).strict()).max(40).optional(),
}).strict();

// Use the decimal representation that goes on the wire. Reject excess precision
// rather than rounding the inputs and silently changing the price.
function scaled(n: number, places: number): bigint {
  const parts = String(n).split(".");
  const fraction = parts[1] ?? "";
  if (String(n).includes("e") || fraction.length > places) {
    throw new Error(`Expected at most ${places} decimal places`);
  }
  return BigInt(parts[0] + fraction.padEnd(places, "0"));
}

function roundClp(num: bigint, den: bigint): number {
  return pesos.parse(Number((num * 2n + den) / (2n * den)));
}

export type Factura33Draft = Omit<DteDocument, "folio">;
const draft = invoice.omit({ folio: true });

/** Strict local preflight, without allocating or substituting a folio. */
export function validateFactura33Draft(input: Factura33Draft) {
  let doc: z.infer<typeof draft>;
  try {
    doc = draft.parse(input);
  } catch {
    // Strict schema errors may include caller-controlled keys and literal values.
    throw new Error("Invalid factura 33 draft");
  }
  return { ...doc, ...validateAmounts(doc) };
}

function validateAmounts(doc: Factura33Draft) {
  let montoNeto = 0;
  let montoExento = 0;
  for (const [i, item] of doc.items.entries()) {
    const amount = roundClp(scaled(item.cantidad, 6) * scaled(item.precioUnitario, 4), 10n ** 10n);
    if (item.montoItem !== amount) throw new Error(`Incorrect items[${i}].montoItem`);
    if (item.exento) montoExento += amount;
    else montoNeto += amount;
  }
  if (!montoNeto) throw new Error("Factura 33 requires a taxable amount");
  const iva = roundClp(BigInt(pesos.parse(montoNeto)) * 19n, 100n);
  const montoTotal = pesos.parse(montoNeto + montoExento + iva);
  const totals = { montoNeto, montoExento, iva, montoTotal };
  for (const key of Object.keys(totals) as (keyof typeof totals)[]) {
    if (doc[key] !== undefined && doc[key] !== totals[key]) throw new Error(`Incorrect ${key}`);
  }
  return totals;
}

export const dteRoot = '<DTE xmlns="http://www.sii.cl/SiiDte" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" version="1.0">';

/** Local type 33 draft. A TED and a signature are still required. */
export async function buildDteXml(document: DteDocument): Promise<string> {
  const doc = invoice.parse(document);
  const { emisor: e, receptor: r } = doc;
  const totals = validateAmounts(doc);
  const header = [
    el("IdDoc", [el("TipoDTE", doc.tipoDte), el("Folio", doc.folio), el("FchEmis", doc.fechaEmision)]),
    el("Emisor", [
      el("RUTEmisor", e.rut), el("RznSoc", e.razonSocial), el("GiroEmis", e.giro),
      el("Acteco", e.actividadEconomica), el("DirOrigen", e.direccion),
      el("CmnaOrigen", e.comuna), el("CiudadOrigen", e.ciudad),
    ]),
    el("Receptor", [
      el("RUTRecep", r.rut), el("RznSocRecep", r.razonSocial), el("GiroRecep", r.giro),
      el("DirRecep", r.direccion), el("CmnaRecep", r.comuna), el("CiudadRecep", r.ciudad),
    ]),
    el("Totales", [
      el("MntNeto", totals.montoNeto), el("MntExe", totals.montoExento || undefined),
      el("TasaIVA", 19), el("IVA", totals.iva), el("MntTotal", totals.montoTotal),
    ]),
  ];
  const items = doc.items.map((item, i) => el("Detalle", [
    el("NroLinDet", i + 1), el("IndExe", item.exento ? 1 : undefined),
    el("NmbItem", item.nombre), el("QtyItem", item.cantidad),
    el("PrcItem", item.precioUnitario), el("MontoItem", item.montoItem),
  ]));
  const refs = (doc.referencias ?? []).map((ref, i) => el("Referencia", [
    el("NroLinRef", i + 1), el("TpoDocRef", ref.tipoDteRef), el("FolioRef", ref.folioRef),
    el("FchRef", ref.fechaRef), el("CodRef", ref.codigoRef), el("RazonRef", ref.razonRef),
  ]));
  return [
    dteRoot, `<Documento ID="T33F${doc.folio}">`, "<Encabezado>",
    ...header, "</Encabezado>", ...items, ...refs, "</Documento>", "</DTE>",
  ].join("\n");
}
