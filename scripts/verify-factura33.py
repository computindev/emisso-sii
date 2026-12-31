"""Offline interoperability check for the synthetic example only.

Pipe the output of examples/factura-33.ts into this script and pass the directory
containing the SII XSD files. Requires lxml and xmlsec. The self-signed fixture
does not establish trust in the signer or in the CAF authority.
"""
import base64
import sys
from pathlib import Path

import xmlsec
from lxml import etree

DS = "{http://www.w3.org/2000/09/xmldsig#}"
SII = "{http://www.sii.cl/SiiDte}"


def check(root, directory, name, targets):
    schema = etree.XMLSchema(etree.parse(str(directory / f"{name}_v10.xsd")))
    schema.assertValid(root)
    xmlsec.tree.add_ids(root, ["ID"])
    signatures = root.findall(f".//{DS}Signature")
    refs = [s.find(f"{DS}SignedInfo/{DS}Reference").get("URI") for s in signatures]
    if refs != targets:
        raise ValueError(f"Unexpected {name} references")
    for signature in signatures:
        cert = base64.b64decode(signature.findtext(f".//{DS}X509Certificate"))
        ctx = xmlsec.SignatureContext()
        ctx.key = xmlsec.Key.from_memory(cert, xmlsec.constants.KeyDataFormatCertDer, None)
        ctx.verify(signature)
    print(name, "XSD + XMLDSig OK")


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    parser = etree.XMLParser(resolve_entities=False, no_network=True)
    envelope = etree.fromstring(sys.stdin.buffer.read(), parser)
    check(envelope, directory, "EnvioDTE", ["#T33F12", "#SetDoc"])
    dte = envelope.find(f"{SII}SetDTE/{SII}DTE")
    if dte is None:
        raise ValueError("Missing DTE in SetDTE")
    check(etree.fromstring(etree.tostring(dte), parser), directory, "DTE", ["#T33F12"])
