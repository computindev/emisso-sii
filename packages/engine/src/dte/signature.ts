// Adapted from Yugoxc/dte-chile src/sii/firma.ts (MIT). See LICENSE.dte-chile.
import { createPrivateKey, X509Certificate } from "node:crypto";
import forge from "node-forge";
import { SignedXml } from "xml-crypto";
import { type CertificateData, loadCertFromFile } from "../cert";
import { dteRoot } from "./factura33";
import { latin1 } from "./xml";

const dsig = "http://www.w3.org/2000/09/xmldsig#";
const c14n = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";

function wrap(s: string) {
  return s.match(/.{1,76}/g)!.join("\n");
}

export function checkedSigningKey(cert: CertificateData) {
  const key = createPrivateKey(forge.pki.privateKeyToPem(cert.privateKey));
  const x509 = new X509Certificate(Buffer.from(cert.certDerB64, "base64"));
  if (key.asymmetricKeyType !== "rsa" || !x509.checkPrivateKey(key)) {
    throw new Error("Certificate and RSA private key do not match");
  }
  return { key, x509 };
}

/** Sign a generated Documento or SetDTE, preserving the original TED and inner DTE bytes. */
export function signReference(xml: string, id: string, cert: CertificateData): string {
  if (!/^(T33F[1-9]\d{0,9}|SetDoc)$/.test(id)) throw new Error("Invalid DTE reference");
  const { key, x509 } = checkedSigningKey(cert);
  const publicKey = x509.publicKey.export({ format: "jwk" });
  const modulus = Buffer.from(publicKey.n!, "base64url").toString("base64");
  const exponent = Buffer.from(publicKey.e!, "base64url").toString("base64");
  const keyInfo =
    `<KeyValue><RSAKeyValue><Modulus>${wrap(modulus)}</Modulus><Exponent>${exponent}</Exponent></RSAKeyValue></KeyValue>` +
    `<X509Data><X509Certificate>${wrap(x509.raw.toString("base64"))}</X509Certificate></X509Data>`;

  const signer = new SignedXml({
    privateKey: key,
    signatureAlgorithm: dsig + "rsa-sha1",
    canonicalizationAlgorithm: c14n,
    getKeyInfoContent: () => keyInfo,
  });
  const xpath = `/*/*[@ID='${id}']`;
  const envelope = id === "SetDoc";
  signer.addReference({
    xpath, transforms: [envelope ? c14n : dsig + "enveloped-signature"], digestAlgorithm: dsig + "sha1",
  });
  signer.computeSignature(xml, { location: { reference: xpath, action: "after" } });
  const closing = envelope ? "</SetDTE>" : "</Documento>";
  const signed = xml.replace(closing, () => closing + "\n" + signer.getSignatureXml());
  latin1(signed);
  return signed;
}

/** Only pass XML generated locally by applyTimbre. */
export async function signDte(xml: string, cert: CertificateData): Promise<string>;
export async function signDte(xml: string, certPath: string, password: string): Promise<string>;
export async function signDte(xml: string, cert: CertificateData | string, password?: string): Promise<string> {
  const id = /<Documento ID="(T33F\d+)">/.exec(xml)?.[1];
  if (!id || !xml.startsWith(dteRoot) || !xml.includes('<TED version="1.0">') ||
      !xml.includes("<TmstFirma>") || xml.includes("<Signature") || xml.includes("<!")) {
    throw new Error("Expected stamped, unsigned type 33 DTE");
  }
  return signReference(xml, id, typeof cert === "string" ? loadCertFromFile(cert, password!) : cert);
}
