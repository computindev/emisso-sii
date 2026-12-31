// Adapted from Yugoxc/dte-chile src/sii/envio.ts (MIT). See LICENSE.dte-chile.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { SiiToken } from "../auth";
import type { SiiUploadResponse } from "../types";
import { checked, siiRequest, SiiTransportError, trackIdSchema, xmlRoot, type SiiTransportOptions } from "../transport";
import { splitRut } from "../utils";
import { rut } from "./xml";

export interface SiiUploadInput {
  /** Original signed ISO-8859-1 EnvioDTE bytes; never reserialized. */
  envioXml: Buffer;
  rutEnvia: string;
  rutEmisor: string;
}

const uploadSchema = z.object({
  envioXml: z.custom<Buffer>((value) => Buffer.isBuffer(value) && value.length > 0),
  rutEnvia: rut,
  rutEmisor: rut,
});
const rejected = new Set(["1", "2", "3", "6", "7", "8"]);

/** Submits a signed envelope once. A Track ID confirms receipt, not acceptance. */
export async function uploadDte(input: SiiUploadInput, token: SiiToken, options: SiiTransportOptions): Promise<SiiUploadResponse> {
  const { envioXml, rutEnvia, rutEmisor } = checked(uploadSchema, input);
  const request = siiRequest("/cgi_dte/UPL/DTEUpload", token, options);
  const sender = splitRut(rutEnvia);
  const company = splitRut(rutEmisor);
  let boundary: string;
  do {
    boundary = `----sii${randomBytes(12).toString("hex")}`;
  } while (envioXml.includes(boundary));
  const fields = { rutSender: sender.rutBody, dvSender: sender.dv, rutCompany: company.rutBody, dvCompany: company.dv };
  const parts = Object.entries(fields).map(([name, value]) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join("");
  const body = Buffer.concat([
    Buffer.from(parts + `--${boundary}\r\nContent-Disposition: form-data; name="archivo"; filename="envio.xml"\r\n` +
      "Content-Type: application/octet-stream\r\nContent-Transfer-Encoding: binary\r\n\r\n"),
    envioXml,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await request.post(body, {
    accept: "text/xml,*/*",
    // PROG 1.0 requests the XML rather than the HTML receipt.
    "user-agent": "Mozilla/4.0 (compatible; PROG 1.0; Windows NT 5.0; YComp 5.0.2.4)",
    "content-type": `multipart/form-data; boundary=${boundary}`,
  });
  const receipt = xmlRoot(response.xml, "RECEPCIONDTE");
  for (const [value, expected] of [[receipt?.RUTSENDER, rutEnvia], [receipt?.RUTCOMPANY, rutEmisor]]) {
    if (value !== undefined && rut.safeParse(value).data !== expected) throw new SiiTransportError("UNKNOWN");
  }
  const status = receipt?.STATUS;
  if ((response.ok || response.status === 400) && typeof status === "string" && rejected.has(status)) {
    throw new SiiTransportError("REJECTED");
  }
  if (status === "5") throw new SiiTransportError("TOKEN_EXPIRED");
  if (!response.ok) throw new SiiTransportError("UNKNOWN");
  if (typeof status !== "string" || !status) throw new SiiTransportError("INCOMPLETE");
  if (status !== "0") throw new SiiTransportError("UNKNOWN");
  const trackId = trackIdSchema.safeParse(receipt?.TRACKID);
  if (!trackId.success) throw new SiiTransportError("INCOMPLETE");
  return { trackId: trackId.data };
}
