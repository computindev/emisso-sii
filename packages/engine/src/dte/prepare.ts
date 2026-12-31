// Adapted from Yugoxc/dte-chile src/sii/envio.ts (MIT). See LICENSE.dte-chile.
import { z } from "zod";
import type { CertificateData } from "../cert";
import type { DteDocument } from "../types";
import { buildDteXml, validateFactura33Draft, type Factura33Draft } from "./factura33";
import { checkedSigningKey, signDte, signReference } from "./signature";
import { applyTimbre, checkFactura33Caf } from "./timbre";
import { date, el, latin1, rut, timestamp } from "./xml";

export interface Factura33Options {
  /** Full AUTORIZACION, including RSASK. Never log these options. */
  cafXml: string;
  certificate: CertificateData;
  rutEnvia: string;
  fechaResolucion: string;
  numeroResolucion: number;
  signedAt?: Date;
}

const cover = z.object({
  rutEmisor: rut,
  rutEnvia: rut,
  fechaResolucion: date,
  numeroResolucion: z.number().int().min(0).max(999999),
});

function checkCover(document: Factura33Draft, options: Factura33Options) {
  const now = z.date().parse(options.signedAt ?? new Date());
  const { certificate, cafXml, rutEnvia, fechaResolucion, numeroResolucion } = options;
  const c = cover.parse({ rutEmisor: document.emisor?.rut, rutEnvia, fechaResolucion, numeroResolucion });
  return { c, now, certificate, cafXml };
}

function signingMaterial(document: Factura33Draft, options: Factura33Options) {
  let material: ReturnType<typeof checkCover>;
  try {
    material = checkCover(document, options);
  } catch {
    throw new Error("Invalid factura 33 material");
  }
  const { c, now, certificate, cafXml } = material;
  let signingKey: ReturnType<typeof checkedSigningKey>;
  try {
    signingKey = checkedSigningKey(certificate);
  } catch {
    throw new Error("Certificate and private key do not match or are invalid");
  }
  // Check the DER embedded in both signatures, not mutable forge metadata.
  const { validFrom, validTo } = signingKey.x509;
  if (!(Date.parse(validFrom) <= now.getTime() && now.getTime() <= Date.parse(validTo))) {
    throw new Error("Certificate not valid at signing time");
  }
  return { c, now, cafXml, signingKey };
}

/** Checks coherence only. Does not verify SII origin, environment or signer authority. */
export function validateFactura33Material(document: Factura33Draft, options: Factura33Options) {
  const draft = validateFactura33Draft(document);
  const { c, now, cafXml } = signingMaterial(draft, options);
  return checkFactura33Caf(cafXml, c.rutEmisor, draft.fechaEmision, timestamp(now)).metadata;
}

/** No network or persistence. The caller must own a reservation for this folio. */
export async function prepareFactura33(document: DteDocument, options: Factura33Options) {
  const { c, now, signingKey, cafXml } = signingMaterial(document, options);
  const draft = await buildDteXml(document);
  const stamped = await applyTimbre(draft, cafXml, now);
  const dteXml = await signDte(stamped, signingKey);

  const envelope = [
    '<EnvioDTE xmlns="http://www.sii.cl/SiiDte" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
      'xsi:schemaLocation="http://www.sii.cl/SiiDte EnvioDTE_v10.xsd" version="1.0">',
    '<SetDTE ID="SetDoc">', '<Caratula version="1.0">',
    el("RutEmisor", c.rutEmisor), el("RutEnvia", c.rutEnvia), el("RutReceptor", "60803000-K"),
    el("FchResol", c.fechaResolucion), el("NroResol", c.numeroResolucion),
    el("TmstFirmaEnv", timestamp(now)),
    el("SubTotDTE", [el("TpoDTE", 33), el("NroDTE", 1)]),
    "</Caratula>", dteXml, "</SetDTE>", "</EnvioDTE>",
  ].join("\n");
  const signed = signReference(envelope, "SetDoc", signingKey);
  const envioXml = latin1('<?xml version="1.0" encoding="ISO-8859-1"?>\n' + signed);
  return { dteXml, envioXml };
}
