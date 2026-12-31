import type { DteDocument } from "../types";

export { buildDteXml, validateFactura33Draft, type Factura33Draft } from "./factura33";
export { applyTimbre } from "./timbre";
export { signDte } from "./signature";
export { prepareFactura33, validateFactura33Material, type Factura33Options } from "./prepare";

export { uploadDte, type SiiUploadInput } from "./upload";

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
