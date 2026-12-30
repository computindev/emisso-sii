// Adapted from Yugoxc/dte-chile src/sii/ted.ts (MIT). See LICENSE.dte-chile.
import { sign } from "node:crypto";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { z } from "zod";
import { readCaf } from "../folios/caf";
import { dteRoot } from "./factura33";
import { date, el, latin1, rut, text, timestamp } from "./xml";

const parser = new XMLParser({
  parseTagValue: false, ignoreAttributes: false,
  isArray: (_, path) => path === "DTE.Documento.Detalle",
});
const draft = z.object({
  "@_ID": z.string(),
  Encabezado: z.object({
    IdDoc: z.object({ TipoDTE: z.literal("33"), Folio: z.string().regex(/^[1-9]\d{0,9}$/), FchEmis: date }),
    Emisor: z.object({ RUTEmisor: rut }),
    Receptor: z.object({ RUTRecep: rut, RznSocRecep: text(100) }),
    Totales: z.object({ MntTotal: z.string().regex(/^[1-9]\d*$/) }),
  }),
  Detalle: z.array(z.object({ NmbItem: text(80) })).min(1),
  Referencia: z.unknown().optional(),
}).strict();

/** Stamp only drafts from buildDteXml. The entire AUTORIZACION is required. */
export async function applyTimbre(xml: string, cafXml: string, now = new Date()): Promise<string> {
  if (!xml.startsWith(dteRoot) || xml.includes("<!") || xml.includes("<Signature") ||
      XMLValidator.validate(xml) !== true) {
    throw new Error("Expected unsigned DTE draft");
  }
  const doc = draft.parse(parser.parse(xml).DTE?.Documento);
  const { IdDoc, Emisor, Receptor, Totales } = doc.Encabezado;
  const { metadata: caf, privateKey, publicXml } = readCaf(cafXml);
  if (caf.tipoDte !== IdDoc.TipoDTE || caf.rutEmisor !== Emisor.RUTEmisor) {
    throw new Error("CAF does not match DTE type or issuer");
  }
  const folio = Number(IdDoc.Folio);
  if (doc["@_ID"] !== `T33F${folio}` || folio < caf.rangoDesde || folio > caf.rangoHasta) {
    throw new Error("Invalid folio for CAF or document ID");
  }
  const time = timestamp(now);
  if (IdDoc.FchEmis < caf.fechaAutorizacion || time.slice(0, 10) < caf.fechaAutorizacion) {
    throw new Error("Date precedes CAF authorization");
  }
  // DD is signed over its original Latin-1 bytes, before any XML canonicalization.
  const dd = el("DD", [
    el("RE", Emisor.RUTEmisor), el("TD", IdDoc.TipoDTE), el("F", folio), el("FE", IdDoc.FchEmis),
    el("RR", Receptor.RUTRecep), el("RSR", Receptor.RznSocRecep.slice(0, 40)),
    el("MNT", Totales.MntTotal), el("IT1", doc.Detalle[0].NmbItem.slice(0, 40)),
    publicXml, el("TSTED", time),
  ]);
  const frmt = sign("RSA-SHA1", latin1(dd), privateKey).toString("base64");
  const ted = `<TED version="1.0">${dd}<FRMT algoritmo="SHA1withRSA">${frmt}</FRMT></TED>`;
  return xml.replace("</Documento>", () => `${ted}\n${el("TmstFirma", time)}\n</Documento>`);
}
