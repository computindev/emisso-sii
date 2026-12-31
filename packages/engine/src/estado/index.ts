// Adapted from Yugoxc/dte-chile src/sii/estado.ts and soap.ts (MIT). See LICENSE.dte-chile.
import { z } from "zod";
import type { SiiToken } from "../auth";
import { date, rut } from "../dte/xml";
import type { SiiStatusResponse } from "../types";
import { checked, siiRequest, SiiTransportError, trackIdSchema, xmlNode, xmlRoot, type SiiTransportOptions } from "../transport";
import { splitRut } from "../utils";

export interface SiiUploadStatusInput {
  trackId: string;
  rutEmisor: string;
}

export interface SiiDteStatusInput {
  rutConsultante: string;
  rutEmisor: string;
  rutReceptor: string;
  tipoDte: "33";
  folio: number;
  /** Calendar date as YYYY-MM-DD. */
  fechaEmision: string;
  /** Total in whole Chilean pesos. */
  montoTotal: number;
}

const uploadStatusSchema = z.object({ trackId: trackIdSchema, rutEmisor: rut });
const dteStatusSchema = z.object({
  rutConsultante: rut, rutEmisor: rut, rutReceptor: rut,
  tipoDte: z.literal("33"), folio: z.number().int().min(1).max(9_999_999_999),
  fechaEmision: date, montoTotal: z.number().int().safe().positive(),
});
const expired = new Set(["001", "002", "003"]);
const pending = new Set(["REC", "SOK", "SDK", "CRT", "FOK", "PDR"]);
const rejected = new Set(["RSC", "RFR", "RCT"]);
const countsSchema = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().safe());
const summarySchema = z.object({
  INFORMADOS: countsSchema, ACEPTADOS: countsSchema, RECHAZADOS: countsSchema, REPAROS: countsSchema,
});
const unknown = (): SiiStatusResponse => ({ status: "unknown" });

async function query(method: "getEstUp" | "getEstDte", fields: Record<string, string>, token: SiiToken, options: SiiTransportOptions) {
  const request = siiRequest(`/DTEWS/${method === "getEstUp" ? "QueryEstUp" : "QueryEstDte"}.jws`, token, options);
  const args = Object.entries({ ...fields, Token: request.token }).map(([name, value]) => {
    const escaped = value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<${name} xsi:type="xsd:string">${escaped}</${name}>`;
  }).join("");
  const body = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>' +
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" ' +
    'soapenv:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<soapenv:Body><m:${method} xmlns:m="${request.url}">${args}</m:${method}></soapenv:Body></soapenv:Envelope>`);
  const response = await request.post(body, { "content-type": "text/xml; charset=UTF-8", soapaction: '""' });
  const soapBody = xmlNode(xmlRoot(response.xml, "Envelope")?.Body);
  const wrapper = soapBody && Object.keys(soapBody).length === 1 && xmlNode(soapBody[`${method}Response`]);
  const inner = wrapper && Object.keys(wrapper).length === 1 && wrapper[`${method}Return`];
  const payload = typeof inner === "string" && xmlRoot(inner, "RESPUESTA");
  const header = payload ? xmlNode(payload.RESP_HDR) : undefined;
  const state = header?.ESTADO;
  if (typeof state === "string" && expired.has(state)) throw new SiiTransportError("TOKEN_EXPIRED");
  if (!response.ok) throw new SiiTransportError("UNKNOWN");
  if (!payload || !header || typeof state !== "string" || !state) throw new SiiTransportError("INCOMPLETE");
  return { state, header, summary: payload.RESP_BODY };
}

/** Queries the envelope by Track ID. Does not imply acceptance of any specific DTE. */
export async function queryEnvioStatus(input: SiiUploadStatusInput, token: SiiToken, options: SiiTransportOptions): Promise<SiiStatusResponse> {
  const { trackId, rutEmisor } = checked(uploadStatusSchema, input);
  const issuer = splitRut(rutEmisor);
  const { state, header, summary } = await query("getEstUp", {
    RutCompania: issuer.rutBody, DvCompania: issuer.dv, TrackId: trackId,
  }, token, options);
  if (header.TRACKID !== undefined && header.TRACKID !== trackId) return unknown();
  if (pending.has(state)) return { status: "pending" };
  if (rejected.has(state)) return { status: "rejected" };
  if (state !== "EPR") return unknown();
  const counts = summarySchema.safeParse(xmlNode(summary));
  if (!counts.success) return unknown();
  const { INFORMADOS: total, ACEPTADOS: accepted, RECHAZADOS: failed, REPAROS: repaired } = counts.data;
  if (!total || accepted > total - failed || repaired > total - failed || repaired < total - failed - accepted) return unknown();
  // SII may count repairs inside ACEPTADOS; prioritize them over plain acceptance.
  return { status: failed ? "rejected" : repaired ? "repair" : "accepted" };
}

/** Alias for queryEnvioStatus: both use QueryEstUp. */
export const queryUploadStatus = queryEnvioStatus;

/** Looks up an individual type 33 DTE with the identity and amounts originally submitted. */
export async function queryDteStatus(input: SiiDteStatusInput, token: SiiToken, options: SiiTransportOptions): Promise<SiiStatusResponse> {
  const data = checked(dteStatusSchema, input);
  const c = splitRut(data.rutConsultante);
  const e = splitRut(data.rutEmisor);
  const r = splitRut(data.rutReceptor);
  const [year, month, day] = data.fechaEmision.split("-");
  const { state } = await query("getEstDte", {
    RutConsultante: c.rutBody, DvConsultante: c.dv, RutCompania: e.rutBody, DvCompania: e.dv,
    RutReceptor: r.rutBody, DvReceptor: r.dv, TipoDte: data.tipoDte, FolioDte: String(data.folio),
    FechaEmisionDte: `${day}${month}${year}`, MontoDte: String(data.montoTotal),
  }, token, options);
  if (state === "DOK") return { status: "accepted" };
  if (state === "FAU") return { status: "pending" };
  if (state === "FNA" || state === "EMP") return { status: "rejected" };
  return unknown();
}
