// Synthetic authorization adapted from dte-chile tests/ayudas (MIT, LICENSE.dte-chile).
import { generateKeyPairSync } from "node:crypto";
import type { DteDocument } from "../../src/types";

export const factura: DteDocument = {
  tipoDte: "33", folio: 12, fechaEmision: "2026-03-14",
  emisor: {
    rut: "11.111.111-1", razonSocial: "Emisor de Prueba", giro: "Software",
    actividadEconomica: 620200, direccion: "Calle Uno", comuna: "Santiago",
  },
  receptor: {
    rut: "22222222-2", razonSocial: "Prueba Ñ & Asociados", giro: "Comercio",
    direccion: "Calle Dos", comuna: "Ñuñoa",
  },
  items: [{ nombre: "Diseño & <soporte>", cantidad: 2, precioUnitario: 500, montoItem: 1000 }],
  montoTotal: 1190,
};

export function testCaf() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
  const jwk = publicKey.export({ format: "jwk" });
  const b64 = (field: string) => Buffer.from(field, "base64url").toString("base64");
  const xml = `<?xml version="1.0" encoding="ISO-8859-1"?>
<AUTORIZACION>
<CAF version="1.0">
<DA><RE>11111111-1</RE><RS>Prueba</RS><TD>33</TD>
<RNG><D>12</D><H>20</H></RNG><FA>2026-03-01</FA>
<RSAPK><M>${b64(jwk.n!)}</M><E>${b64(jwk.e!)}</E></RSAPK><IDK>100</IDK></DA>
<FRMA algoritmo="SHA1withRSA">dGVzdA==</FRMA>
</CAF>
<RSASK>${privateKey.export({ type: "pkcs1", format: "pem" })}</RSASK>
<RSAPUBK>${publicKey.export({ type: "spki", format: "pem" })}</RSAPUBK>
</AUTORIZACION>`;
  return { xml, publicKey };
}
