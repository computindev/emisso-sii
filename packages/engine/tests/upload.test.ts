// Synthetic upload receipts follow Yugoxc/dte-chile tests/fixtures/sii (MIT, LICENSE.dte-chile).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import net from "node:net";
import { uploadDte, SiiTransportError, SiiUploadResponseSchema, type SiiTransport } from "../src";

const token = { token: "dummy-secret", expiresAt: new Date("2099-01-01") };
const input = {
  rutEnvia: "60.803.000-k", rutEmisor: "76.222.222-1",
  envioXml: Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><EnvioDTE>Diseño Ñandú</EnvioDTE>', "latin1"),
};
const receipt = (content: string) => `<?xml version="1.0"?><RECEPCIONDTE>${content}</RECEPCIONDTE>`;
const success = receipt("<STATUS>0</STATUS><TRACKID>0009007199254740993</TRACKID>");

function reply(xml: string | Buffer, status = 200) {
  const transport = vi.fn<SiiTransport>().mockResolvedValue({ status, body: Buffer.from(xml) });
  return { env: "certification" as const, transport };
}

beforeEach(() => {
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(() => { throw new Error("Network blocked"); });
});
afterEach(() => vi.restoreAllMocks());

it("posts the original Latin-1 bytes as a multipart upload and keeps Track ID as text", async () => {
  const options = reply(success);
  const result = await uploadDte(input, token, options);
  expect(result).toEqual({ trackId: "0009007199254740993" });
  expect(SiiUploadResponseSchema.parse(result)).toEqual(result);
  expect(options.transport).toHaveBeenCalledTimes(1);
  const [{ url, body, headers, signal }] = options.transport.mock.calls[0];
  expect(url).toBe("https://maullin.sii.cl/cgi_dte/UPL/DTEUpload");
  expect(signal.aborted).toBe(false);
  expect(headers.cookie).toBe("TOKEN=dummy-secret");
  expect(headers["user-agent"]).toContain("PROG 1.0");
  expect(headers["content-length"]).toBe(String(body.length));
  const boundary = /^multipart\/form-data; boundary=([A-Za-z0-9-]+)$/.exec(headers["content-type"])![1];
  expect(body).toEqual(Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="rutSender"\r\n\r\n60803000\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="dvSender"\r\n\r\nK\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="rutCompany"\r\n\r\n76222222\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="dvCompany"\r\n\r\n1\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="archivo"; filename="envio.xml"\r\n` +
      "Content-Type: application/octet-stream\r\nContent-Transfer-Encoding: binary\r\n\r\n",
    ),
    input.envioXml,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]));
});

it("matches any receipt identities before returning a track or a rejection", async () => {
  const ids = "<RUTCOMPANY>76222222-1</RUTCOMPANY><RUTSENDER>60803000-K</RUTSENDER>";
  const ok = success.replace("<STATUS>", ids + "<STATUS>");
  await expect(uploadDte(input, token, reply(ok))).resolves.toEqual({ trackId: "0009007199254740993" });
  for (const xml of [ok.replace("76222222-1", "76123456-0"), ok.replace("60803000-K", "11111111-1"),
    ok.replace(ids, ids + ids), receipt("<RUTCOMPANY>76123456-0</RUTCOMPANY><STATUS>7</STATUS>")]) {
    await expect(uploadDte(input, token, reply(xml))).rejects.toMatchObject({ code: "UNKNOWN" });
  }
});

it("accepts a declared Latin-1 upload receipt", async () => {
  const xml = receipt("<STATUS>0</STATUS><FILE>envío.xml</FILE><TRACKID>39</TRACKID>")
    .replace('version="1.0"', 'version="1.0" encoding="ISO-8859-1"');
  await expect(uploadDte(input, token, reply(Buffer.from(xml, "latin1")))).resolves.toEqual({ trackId: "39" });
});

it.each(["1", "2", "3", "6", "7", "8"])("treats a complete upload STATUS %s as definitive", async (code) => {
  const options = reply(receipt(`<STATUS>${code}</STATUS><DETAIL>dummy-secret</DETAIL>`), 400);
  await expect(uploadDte(input, token, options)).rejects.toMatchObject({
    name: "SiiTransportError", code: "REJECTED", message: "SII explicitly rejected the upload",
  });
  expect(options.transport).toHaveBeenCalledTimes(1);
});

it.each<[string | Buffer, number, string]>([
  [receipt("<STATUS>5</STATUS>"), 200, "TOKEN_EXPIRED"],
  [receipt("<STATUS>9</STATUS>"), 200, "UNKNOWN"],
  [receipt("<STATUS>17</STATUS>"), 200, "UNKNOWN"],
  ["<html>not authorized</html>", 401, "UNKNOWN"],
  [success, 302, "UNKNOWN"],
  [success, 503, "UNKNOWN"],
  [receipt("<STATUS>7</STATUS>"), 503, "UNKNOWN"],
  [receipt("<STATUS>7</STATUS>").slice(0, -4), 400, "UNKNOWN"],
  [receipt("<STATUS>0</STATUS>"), 200, "INCOMPLETE"],
  [receipt("<STATUS>0</STATUS><TRACKID>0</TRACKID>"), 200, "INCOMPLETE"],
  [receipt("<STATUS>0</STATUS><TRACKID>123</TRACKID><TRACKID>456</TRACKID>"), 200, "INCOMPLETE"],
  [receipt("<STATUS>0</STATUS><STATUS>7</STATUS><TRACKID>123</TRACKID>"), 200, "INCOMPLETE"],
  [success.slice(0, -1), 200, "INCOMPLETE"],
  [success + "<extra/>", 200, "INCOMPLETE"],
  [success.replace("<STATUS>", "\u0000<STATUS>"), 200, "INCOMPLETE"],
  ['<!DOCTYPE RECEPCIONDTE [<!ENTITY ok "0">]><RECEPCIONDTE><STATUS>&ok;</STATUS><TRACKID>39</TRACKID></RECEPCIONDTE>', 200, "INCOMPLETE"],
  [Buffer.from([0xc3]), 200, "INCOMPLETE"],
  [Buffer.alloc(256 * 1024 + 1), 200, "UNKNOWN"],
])("fails closed with non-successful or incomplete upload responses (%#)", async (xml, status, code) => {
  await expect(uploadDte(input, token, reply(xml, status))).rejects.toMatchObject({ code });
});

it("applies a deadline even when the transport ignores abort and does not retry", async () => {
  const transport = vi.fn<SiiTransport>(() => new Promise(() => {}));
  await expect(uploadDte(input, token, { env: "certification", transport, timeoutMs: 5 })).rejects.toMatchObject({ code: "TIMEOUT" });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0][0].signal.aborted).toBe(true);
});

it("sanitizes thrown transport failures and ignores transport-supplied error codes", async () => {
  const transport = vi.fn<SiiTransport>().mockRejectedValue(Object.assign(new Error("dummy-secret <EnvioDTE/>"), { code: "REJECTED" }));
  const result = uploadDte(input, token, { env: "production", transport });
  await expect(result).rejects.toBeInstanceOf(SiiTransportError);
  await expect(result).rejects.toMatchObject({ code: "UNKNOWN", message: "SII operation outcome is unknown" });
  await expect(result).rejects.not.toHaveProperty("cause");
  expect(transport).toHaveBeenCalledTimes(1);
});

it("rejects expired tokens, empty bytes, or invalid RUTs before dispatch", async () => {
  const options = reply(success);
  await expect(uploadDte(input, { ...token, expiresAt: new Date(0) }, options)).rejects.toMatchObject({ code: "TOKEN_EXPIRED" });
  await expect(uploadDte({ ...input, envioXml: Buffer.alloc(0) }, token, options)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(uploadDte({ ...input, rutEmisor: "76222222-2" }, token, options)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(options.transport).not.toHaveBeenCalled();
});
