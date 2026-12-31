// Adapted from Yugoxc/dte-chile src/sii/caf.ts (MIT). See LICENSE.dte-chile.
import { createPrivateKey, createPublicKey } from "node:crypto";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { z } from "zod";
import { DteTypeSchema } from "../types";
import { date, el, rut, text } from "../dte/xml";

const folio = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number);
const base64 = z.string().min(1).base64();
const authorization = z.object({
  CAF: z.object({
    "@_version": z.literal("1.0"),
    DA: z.object({
      RE: rut, RS: text(40), TD: DteTypeSchema,
      RNG: z.object({ D: folio, H: folio }).strict(),
      FA: date,
      RSAPK: z.object({ M: base64, E: base64 }).strict(),
      IDK: z.string().regex(/^\d+$/),
    }).strict(),
    FRMA: z.object({ "@_algoritmo": z.literal("SHA1withRSA"), "#text": base64 }).strict(),
  }).strict(),
  RSASK: z.string().min(1),
  RSAPUBK: z.string().min(1),
}).strict();

const parser = new XMLParser({
  ignoreAttributes: false, ignoreDeclaration: true, parseTagValue: false, trimValues: true,
});

/** Checks internal consistency. Trust in the issuing authority is a separate check. */
export function readCaf(xml: string) {
  // Never surface parser/key errors or raw input to logs.
  try {
    if (xml.length > 65536 || xml.includes("<!") || XMLValidator.validate(xml) !== true) {
      throw new Error();
    }
    const { AUTORIZACION: auth } = z.object({ AUTORIZACION: authorization }).strict().parse(parser.parse(xml));
    const { DA: da, FRMA: signature } = auth.CAF;
    if (da.RNG.D > da.RNG.H) throw new Error();

    const privateKey = createPrivateKey(auth.RSASK);
    const publicKey = createPublicKey(auth.RSAPUBK);
    const { n, e } = publicKey.export({ format: "jwk" });
    if (privateKey.asymmetricKeyType !== "rsa" || !createPublicKey(privateKey).equals(publicKey) ||
        Buffer.from(da.RSAPK.M, "base64").toString("base64url") !== n ||
        Buffer.from(da.RSAPK.E, "base64").toString("base64url") !== e) {
      throw new Error();
    }

    // Only the public CAF belongs inside TED. Preserve the signed DA exactly,
    // rejecting input that would have to be rewritten to fit the supported form.
    const data = el("DA", [
      el("RE", da.RE), el("RS", da.RS), el("TD", da.TD),
      el("RNG", [el("D", da.RNG.D), el("H", da.RNG.H)]), el("FA", da.FA),
      el("RSAPK", [el("M", da.RSAPK.M), el("E", da.RSAPK.E)]), el("IDK", da.IDK),
    ]);
    const publicXml = `<CAF version="1.0">${data}<FRMA algoritmo="SHA1withRSA">${signature["#text"]}</FRMA></CAF>`;
    if (!xml.replace(/>\s+</g, "><").includes(publicXml)) throw new Error();
    return {
      publicXml, privateKey,
      metadata: {
        rutEmisor: da.RE, tipoDte: da.TD, rangoDesde: da.RNG.D, rangoHasta: da.RNG.H,
        fechaAutorizacion: da.FA,
      },
    };
  } catch {
    throw new Error("Invalid CAF structure, range or RSA key pair");
  }
}
