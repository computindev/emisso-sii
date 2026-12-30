import type { DteDocument, SiiConfig, SiiUploadResponse } from "../types";
import type { SiiToken } from "../auth";

export { buildDteXml, validateFactura33Draft, type Factura33Draft } from "./factura33";
export { applyTimbre } from "./timbre";
export { signDte } from "./signature";
export { prepareFactura33, validateFactura33Material, type Factura33Options } from "./prepare";

/**
 * Sends a signed DTE to SII for processing.
 * Returns a tracking ID for status queries.
 */
export async function uploadDte(
  _signedXml: string,
  _token: SiiToken,
  _config: SiiConfig
): Promise<SiiUploadResponse> {
  // TODO: POST signed XML to SII upload endpoint
  throw new Error("Not implemented");
}

/**
 * Generates the PDF representation of a DTE (thermal or letter format).
 */
export async function generateDtePdf(
  _document: DteDocument,
  _options?: { format?: "thermal" | "letter" }
): Promise<Buffer> {
  // TODO: Generate PDF with barcode (PDF417 for timbre)
  throw new Error("Not implemented");
}
