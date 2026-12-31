import { describe, it, expect } from "vitest";
import { verify, X509Certificate } from "node:crypto";
import { SignedXml } from "xml-crypto";
import { applyTimbre, buildDteXml, signDte, prepareFactura33 } from "../src/dte";
import { validateFactura33Draft, validateFactura33Material } from "../src";
import { loadCertFromBase64 } from "../src/cert";
import { generateTestP12 } from "./helpers/cert";
import { factura, testCaf } from "./helpers/factura33";

describe("factura 33", () => {
  const caf = testCaf();
  const certificate = loadCertFromBase64(generateTestP12("test"), "test");
  const options = {
    cafXml: caf.xml, certificate, rutEnvia: "33.333.333-3", numeroResolucion: 0,
    fechaResolucion: "2026-01-01", signedAt: new Date(),
  };

  const { folio, ...input } = factura;

  it("normalizes and computes totals synchronously before reserving a folio", async () => {
    const draft = validateFactura33Draft({
      ...input, items: [{ nombre: " A ", cantidad: 1.005, precioUnitario: 100, montoItem: 101 }],
      montoTotal: 120,
    });
    expect(draft).toMatchObject({
      emisor: { rut: "11111111-1" }, items: [{ nombre: "A" }],
      montoNeto: 101, montoExento: 0, iva: 19, montoTotal: 120,
    });
    expect(draft).not.toHaveProperty("folio");
    expect(() => validateFactura33Draft(factura)).toThrow();
    expect(() => validateFactura33Draft({ ...input, montoTotal: 1191 })).toThrow("montoTotal");
    // @ts-expect-error The XML builder still requires a folio.
    await expect(buildDteXml(draft)).rejects.toThrow();
    expect(await buildDteXml({ ...draft, folio })).toContain("<Folio>12</Folio>");
  });

  it("enforces GiroRecep (40) and GiroEmis (80) without truncating accented text", async () => {
    const emisor = { ...input.emisor, giro: "É".repeat(80) };
    const receptor = { ...input.receptor, giro: "Ñ".repeat(40) };
    const draft = validateFactura33Draft({ ...input, emisor, receptor });
    const { dteXml } = await prepareFactura33({ ...draft, folio }, options);
    expect(dteXml).toContain(`<GiroRecep>${receptor.giro}</GiroRecep>`);
    expect(dteXml).toContain(`<GiroEmis>${emisor.giro}</GiroEmis>`);
    for (const invalid of [
      { ...draft, receptor: { ...receptor, giro: "Ñ".repeat(41) } },
      { ...draft, receptor: { ...receptor, giro: "Ñ".repeat(80) } },
      { ...draft, emisor: { ...emisor, giro: "É".repeat(81) } },
    ]) {
      expect(() => validateFactura33Draft(invalid)).toThrow("Invalid factura 33 draft");
      await expect(prepareFactura33({ ...invalid, folio }, options)).rejects.toThrow();
    }
  });

  it("returns only CAF metadata without selecting a folio or asserting origin", () => {
    const cafXml = caf.xml.replace("<D>12</D>", "<D>18</D>").replace("dGVzdA==", "YWJj");
    expect(validateFactura33Material(input, { ...options, cafXml })).toEqual({
      rutEmisor: "11111111-1", tipoDte: "33", rangoDesde: 18, rangoHasta: 20,
      fechaAutorizacion: "2026-03-01",
    });
  });

  it("checks certificate dates, cover and CAF coherence before reservation", () => {
    const signedAt = new Date(certificate.certificate.validity.notAfter.getTime() + 1000);
    expect(() => validateFactura33Material(input, { ...options, signedAt })).toThrow(/Certificate/);
    expect(() => validateFactura33Material(input, { ...options, numeroResolucion: -1 })).toThrow();
    const other = loadCertFromBase64(generateTestP12("test"), "test");
    expect(() => validateFactura33Material(input, {
      ...options, certificate: { ...certificate, privateKey: other.privateKey },
    })).toThrow(/Certificate and private key do not match/);
    for (const cafXml of [
      caf.xml.replace("11111111-1", "22222222-2"), caf.xml.replace("<TD>33", "<TD>34"),
      caf.xml.replace("2026-03-01", "2026-03-15"),
    ]) {
      expect(() => validateFactura33Material(input, { ...options, cafXml })).toThrow(/CAF/);
    }
  });

  it("does not echo secrets from malformed inputs", () => {
    const secret = "RSASK_PRIVATE_SENTINEL";
    expect(() => validateFactura33Draft({ ...input, [secret]: true })).toThrow(/^Invalid factura 33 draft$/);
    expect(() => validateFactura33Material(input, { ...options, cafXml: secret }))
      .toThrow(/^Invalid CAF structure, range or RSA key pair$/);
    expect(() => validateFactura33Material(input, {
      ...options, get certificate() { throw new Error(secret); },
    })).toThrow(/^Invalid factura 33 material$/);
  });

  it("builds a draft from net amounts, escaping XML once", async () => {
    const xml = await buildDteXml(factura);
    expect(xml).toContain('<Documento ID="T33F12">');
    expect(xml).toContain("<RUTEmisor>11111111-1</RUTEmisor>");
    expect(xml).toContain("<NmbItem>Diseño &amp; &lt;soporte&gt;</NmbItem>");
    expect(xml).toContain("<MntNeto>1000</MntNeto><TasaIVA>19</TasaIVA><IVA>190</IVA><MntTotal>1190</MntTotal>");
    await expect(signDte(xml, certificate)).rejects.toThrow("stamped");
  });

  it("rounds lines half up, then taxes the sum, excluding exempt lines", async () => {
    const xml = await buildDteXml({
      ...factura, items: [
        { nombre: "A", cantidad: 1.005, precioUnitario: 100, montoItem: 101 },
        { nombre: "B", cantidad: 1, precioUnitario: 49, montoItem: 49 },
        { nombre: "C", cantidad: 1, precioUnitario: 77, montoItem: 77, exento: true },
      ],
      montoTotal: 256,
      referencias: [{ tipoDteRef: "52", folioRef: 3, fechaRef: "2026-03-10", razonRef: "A & B" }],
    });
    expect(xml).toContain("<MntNeto>150</MntNeto><MntExe>77</MntExe><TasaIVA>19</TasaIVA><IVA>29</IVA>");
    expect(xml).toContain("<IndExe>1</IndExe>");
    expect(xml).toContain("<RazonRef>A &amp; B</RazonRef>");
  });

  it("refuses the one-peso drift caused by taxing two lines separately", async () => {
    // round(103 × 1.19) × 2 = 246, but round(206 × 1.19) = 245.
    const line = { nombre: "Unidad", cantidad: 1, precioUnitario: 103, montoItem: 103 };
    const doc = { ...factura, items: [line, line] };
    await expect(buildDteXml({ ...doc, montoTotal: 246 })).rejects.toThrow("montoTotal");
    expect(await buildDteXml({ ...doc, montoTotal: 245 })).toContain("<IVA>39</IVA>");
  });

  it("rejects inconsistent totals, invalid parties and unsupported inputs", async () => {
    const item = factura.items[0];
    for (const changes of [
      { montoNeto: 999 }, { iva: 0 }, { montoExento: 5 }, { montoTotal: 1189 },
      { folio: 1.5 }, { fechaEmision: "2026-02-29" }, { tipoDte: "34" as const },
      { receptor: { ...factura.receptor, giro: undefined } },
      { emisor: { ...factura.emisor, rut: "11111111-2" } },
      { items: [{ ...item, nombre: "✉" }] }, { items: [{ ...item, montoItem: 1 }] },
      { items: [{ ...item, exento: true }], montoTotal: 1000 },
      { items: [{ ...item, precioUnitario: 500.00001 }] },
      { items: Array(61).fill(item) },
    ]) {
      await expect(buildDteXml({ ...factura, ...changes })).rejects.toThrow();
    }
  });

  it("checks CAF ownership, type, date and both range endpoints", async () => {
    const draft = await buildDteXml(factura);
    for (const invalid of [
      caf.xml.replace("11111111-1", "44444444-4"), caf.xml.replace("<TD>33", "<TD>34"),
      caf.xml.replace("<FA>2026-03-01", "<FA>2026-03-15"),
    ]) {
      await expect(applyTimbre(draft, invalid)).rejects.toThrow(/CAF/);
    }
    for (const folio of [11, 21]) {
      const outside = await buildDteXml({ ...factura, folio });
      await expect(applyTimbre(outside, caf.xml)).rejects.toThrow(/folio/);
    }
    const last = await buildDteXml({ ...factura, folio: 20 });
    expect(await applyTimbre(last, caf.xml)).toContain("<F>20</F>");
  });

  it("verifies the TED on exact Latin-1 bytes and uses Chilean local time", async () => {
    const xml = await applyTimbre(await buildDteXml(factura), caf.xml, new Date("2026-03-15T01:00:00Z"));
    const dd = xml.match(/<DD>.*<\/DD>/)![0];
    expect(dd).toContain("<TSTED>2026-03-14T22:00:00</TSTED>");
    expect(dd).toContain("<IT1>Diseño &amp; &lt;soporte&gt;</IT1>");
    const signature = Buffer.from(xml.match(/<FRMT [^>]+>([^<]+)/)![1], "base64");
    expect(verify("RSA-SHA1", Buffer.from(dd, "latin1"), caf.publicKey, signature)).toBe(true);
    await expect(applyTimbre(xml, caf.xml)).rejects.toThrow();
  });

  it("binds both XML signatures to their targets, even inside EnvioDTE", async () => {
    const { dteXml, envioXml } = await prepareFactura33(factura, options);
    const envelope = envioXml.toString("latin1");
    expect(envelope).toContain(dteXml);
    expect(envelope).toContain("<RutEnvia>33333333-3</RutEnvia>");
    expect(envelope).toContain("<RutReceptor>60803000-K</RutReceptor>");
    expect(envelope).toContain("Ñuñoa");
    expect(envelope).not.toMatch(/PRIVATE KEY|RSASK|RSAPUBK/);
    const signatures = envelope.match(/<Signature [\s\S]*?<\/Signature>/g)!;
    expect(signatures).toHaveLength(2);
    const publicCert = new X509Certificate(Buffer.from(certificate.certDerB64, "base64")).toString();
    const check = (xml: string, signature: string) => {
      const verifier = new SignedXml({ publicCert, getCertFromKeyInfo: () => null });
      verifier.loadSignature(signature);
      return verifier.checkSignature(xml);
    };
    expect(signatures[0]).toContain('URI="#T33F12"');
    expect(signatures[1]).toContain('URI="#SetDoc"');
    expect(check(dteXml, signatures[0])).toBe(true);
    for (const signature of signatures) {
      expect(check(envelope, signature)).toBe(true);
      expect(check(envelope.replace("Ñuñoa", "Otra"), signature)).toBe(false);
    }
    await expect(signDte(dteXml, certificate)).rejects.toThrow();
  });

  it("rejects expired certificates and invalid resolution data", async () => {
    const expired = new Date(certificate.certificate.validity.notAfter.getTime() + 1000);
    await expect(prepareFactura33(factura, { ...options, signedAt: expired })).rejects.toThrow(/Certificate/);
    await expect(prepareFactura33(factura, { ...options, numeroResolucion: -1 })).rejects.toThrow();
  });
});
