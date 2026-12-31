// Synthetic SOAP fixtures follow Yugoxc/dte-chile tests/fixtures/sii (MIT, LICENSE.dte-chile).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import net from "node:net";
import {
  queryDteStatus, queryEnvioStatus, queryUploadStatus, SiiStatusResponseSchema, SiiTransportError,
  type SiiTransport, type SiiTransportOptions,
} from "../src";

const token = { token: "dummy&token", expiresAt: new Date("2099-01-01") };
const envelope = { rutEmisor: "76.222.222-1", trackId: "53292" };
const dte = {
  rutConsultante: "11.111.111-1", rutEmisor: envelope.rutEmisor, rutReceptor: "76123456-0",
  tipoDte: "33" as const, folio: 5, fechaEmision: "2026-12-06", montoTotal: 119000,
};

function soap(method: "getEstUp" | "getEstDte", state: string, extra = "", header = "") {
  const inner = `<?xml version="1.0"?><SII:RESPUESTA xmlns:SII="http://www.sii.cl/XMLSchema">` +
    `<SII:RESP_HDR><ESTADO>${state}</ESTADO>${header}</SII:RESP_HDR>${extra}</SII:RESPUESTA>`;
  const escaped = inner.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">` +
    `<soapenv:Body><m:${method}Response xmlns:m="urn:synthetic">` +
    `<${method}Return>${escaped}</${method}Return></m:${method}Response></soapenv:Body></soapenv:Envelope>`;
}

function reply(xml: string, status = 200) {
  const transport = vi.fn<SiiTransport>().mockResolvedValue({ status, body: Buffer.from(xml) });
  return { env: "certification" as const, transport };
}

function counts(accepted: number, rejected: number, repairs: number, total = 1) {
  return `<SII:RESP_BODY><TIPO_DOCTO>33</TIPO_DOCTO><INFORMADOS>${total}</INFORMADOS>` +
    `<ACEPTADOS>${accepted}</ACEPTADOS><RECHAZADOS>${rejected}</RECHAZADOS><REPAROS>${repairs}</REPAROS></SII:RESP_BODY>`;
}

beforeEach(() => {
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(() => { throw new Error("Network blocked"); });
});
afterEach(() => vi.restoreAllMocks());

describe("QueryEstUp", () => {
  it("sends both aliases to the same certification endpoint with RPC parameters and cookie", async () => {
    const options = reply(soap("getEstUp", "PDR", "", "<TRACKID>53292</TRACKID>"));
    for (const query of [queryEnvioStatus, queryUploadStatus]) {
      expect(await query(envelope, token, options)).toEqual({ status: "pending" });
    }
    expect(options.transport).toHaveBeenCalledTimes(2);
    for (const [req] of options.transport.mock.calls) {
      expect(req.url).toBe("https://maullin.sii.cl/DTEWS/QueryEstUp.jws");
      expect(req.headers).toMatchObject({ cookie: "TOKEN=dummy&token", soapaction: '""', "content-type": "text/xml; charset=UTF-8" });
      expect(req.body.toString()).toContain(`<m:getEstUp xmlns:m="${req.url}">`);
      for (const [name, value] of Object.entries({ RutCompania: "76222222", DvCompania: "1", TrackId: "53292", Token: "dummy&amp;token" })) {
        expect(req.body.toString()).toContain(`<${name} xsi:type="xsd:string">${value}</${name}>`);
      }
    }
  });

  it.each([
    ["EPR", counts(1, 0, 0), "accepted"], ["EPR", counts(1, 0, 1), "repair"],
    ["EPR", counts(0, 0, 1), "repair"], ["EPR", counts(0, 1, 0), "rejected"],
    ["EPR", counts(0, 1, 1, 2), "rejected"], ["RSC", "", "rejected"],
    ["RFR", "", "rejected"], ["RCT", "", "rejected"], ["REC", "", "pending"],
    ["EPR", "", "unknown"], ["EPR", counts(0, 0, 0, 0), "unknown"],
    ["EPR", counts(1, 0, 0, 2), "unknown"], ["EPR", counts(2, 0, 0), "unknown"],
    ["EPR", counts(1, -1, 0), "unknown"], ["EPR", counts(1, 0, 0).repeat(2), "unknown"],
    ["new-state", "", "unknown"], ["-11", "", "unknown"],
  ])("maps %s (%s) to %s", async (state, summary, expected) => {
    const result = await queryUploadStatus(envelope, token, reply(soap("getEstUp", state, summary)));
    expect(SiiStatusResponseSchema.parse(result)).toEqual({ status: expected });
  });

  it("does not accept a mismatched Track ID", async () => {
    const options = reply(soap("getEstUp", "EPR", counts(1, 0, 0), "<TRACKID>123</TRACKID>"));
    await expect(queryEnvioStatus(envelope, token, options)).resolves.toEqual({ status: "unknown" });
  });
});

describe("QueryEstDte", () => {
  it("sends all identifiers and the date as DDMMAAAA to the production endpoint", async () => {
    const options = reply(soap("getEstDte", "DOK"));
    await expect(queryDteStatus(dte, token, { ...options, env: "production" })).resolves.toEqual({ status: "accepted" });
    const [{ url, body, headers }] = options.transport.mock.calls[0];
    expect(url).toBe("https://palena.sii.cl/DTEWS/QueryEstDte.jws");
    expect(headers.cookie).toBe("TOKEN=dummy&token");
    expect(body.toString()).toContain(`<m:getEstDte xmlns:m="${url}">`);
    for (const [name, value] of Object.entries({
      RutConsultante: "11111111", DvConsultante: "1", RutCompania: "76222222", DvCompania: "1",
      RutReceptor: "76123456", DvReceptor: "0", TipoDte: "33", FolioDte: "5", FechaEmisionDte: "06122026", MontoDte: "119000", Token: "dummy&amp;token",
    })) {
      expect(body.toString()).toContain(`<${name} xsi:type="xsd:string">${value}</${name}>`);
    }
  });

  it.each([["FAU", "pending"], ["FNA", "rejected"], ["EMP", "rejected"], ["DNK", "unknown"], ["-1", "unknown"]])(
    "maps %s to %s without forwarding SII glosa", async (state, expected) => {
      const options = reply(soap("getEstDte", state, "", "<GLOSA>private response detail</GLOSA>"));
      await expect(queryDteStatus(dte, token, options)).resolves.toEqual({ status: expected });
    },
  );
});

it.each(["001", "002", "003"])("reports token code %s from either SOAP method", async (state) => {
  await expect(queryDteStatus(dte, token, reply(soap("getEstDte", state)))).rejects.toMatchObject({ code: "TOKEN_EXPIRED" });
  await expect(queryUploadStatus(envelope, token, reply(soap("getEstUp", state)))).rejects.toMatchObject({ code: "TOKEN_EXPIRED" });
});

it.each([
  "", "<html>login</html>", soap("getEstDte", "DOK").slice(0, -8),
  soap("getEstDte", "DOK").replace("&lt;/SII:RESPUESTA&gt;", ""),
  soap("getEstDte", "DOK", "", "<ESTADO>FNA</ESTADO>"),
  soap("getEstUp", "DOK"),
])("fails closed on an incomplete or unexpected SOAP document", async (xml) => {
  await expect(queryDteStatus(dte, token, reply(xml))).rejects.toMatchObject({ code: "INCOMPLETE" });
});

it("requires SOAP 1.1 on both Envelope and Body regardless of the prefix", async () => {
  const soap11 = "http://schemas.xmlsoap.org/soap/envelope/";
  const ok = soap("getEstDte", "DOK");
  for (const xml of [ok.replaceAll("soapenv", "env"), ok.replaceAll("soapenv:", "").replace("xmlns:soapenv", "xmlns")]) {
    await expect(queryDteStatus(dte, token, reply(xml))).resolves.toEqual({status:"accepted"});
  }
  for (const xml of [ok.replace(soap11, "urn:not-soap"), ok.replace("<soapenv:Body>", '<soapenv:Body xmlns:soapenv="urn:not-soap">'), ok.replaceAll("soapenv:Body", "Body")]) {
    await expect(queryDteStatus(dte, token, reply(xml))).rejects.toMatchObject({code:"INCOMPLETE"});
  }
});

it("does not treat HTTP errors as DTE verdicts", async () => {
  await expect(queryDteStatus(dte, token, reply(soap("getEstDte", "DOK"), 503))).rejects.toMatchObject({ code: "UNKNOWN" });
});

it("rejects malformed or missing input before invoking any transport", async () => {
  const options = reply(soap("getEstDte", "DOK"));
  for (const input of [{ fechaEmision: "2026-02-29" }, { montoTotal: 1.5 }, { folio: 0 }, { rutConsultante: "11111111-2" }]) {
    await expect(queryDteStatus({ ...dte, ...input }, token, options)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }
  for (const invalid of [{ env: "other" }, { transport: undefined }, { timeoutMs: Infinity }]) {
    await expect(queryDteStatus(dte, token, { ...options, ...invalid } as SiiTransportOptions)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }
  await expect(queryUploadStatus({ ...envelope, trackId: "1&2" }, token, options)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(queryDteStatus(dte, { ...token, token: "dummy\r\nheader: injected" }, options)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(queryDteStatus(dte, { ...token, expiresAt: new Date(0) }, options)).rejects.toBeInstanceOf(SiiTransportError);
  expect(options.transport).not.toHaveBeenCalled();
});
