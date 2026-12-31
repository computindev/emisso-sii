# Offline Factura Electrónica (33)

Use this flow for a single taxable invoice with **net** CLP prices. The SDK
neither allocates folios nor sends documents to the SII.

```ts
import {
  prepareFactura33, validateFactura33Draft, validateFactura33Material,
  type Factura33Draft, type Factura33Options,
} from "@emisso/sii";

async function prepare(
  input: Factura33Draft,
  options: Factura33Options,
  reserve: (first: number, last: number) => Promise<number>,
) {
  const draft = validateFactura33Draft(input);
  const caf = validateFactura33Material(draft, options);
  const folio = await reserve(caf.rangoDesde, caf.rangoHasta);
  return prepareFactura33({ ...draft, folio }, options);
}
```

The caller must authenticate the CAF and signer and reserve a unique folio for
that issuer, environment and document type. Both validators are synchronous.
Omit `folio` entirely during validation. Preparation checks the range again and
returns `dteXml` (a signed XML string) and `envioXml` (a signed ISO-8859-1 Buffer).
Keep the original bytes. Reserializing XML can invalidate the signatures.

## Inputs

- See the [synthetic invoice](../packages/engine/tests/helpers/factura33.ts) for required issuer, recipient and line fields. Use printable Latin-1 text and valid Chilean RUTs. The issuer’s `giro` allows 80 characters and the recipient’s 40.
- Supply 1–60 lines. Multiply quantity (up to six decimal places) by net unit price (up to four) and round half up to whole pesos for each `montoItem`. Compute 19% IVA once on the taxable subtotal. For example, two net lines of 103 yield 206 + 39 = 245. The SDK rejects a total of 246 instead of adjusting a line. Exempt lines are allowed alongside taxable lines. Discounts and surcharges are not supported.
- Pass the full Latin-1 `AUTORIZACION` as `cafXml`, a loaded `certificate`, `rutEnvia`, `fechaResolucion` and `numeroResolucion`. Never log the options: they contain private keys. Timestamps use America/Santiago. Tests can pass a fixed `signedAt`.
- Material validation checks the CAF structure, issuer, type, start date and RSA key pair, plus the signing certificate's validity dates and key match. It returns only public CAF metadata. It **does not** verify the SII's `FRMA`, certificate chain or revocation, environment, CAF expiry, or the signer's authority to act for the issuer.

## Reproduce without credentials

From the repository root, run `pnpm install --frozen-lockfile` and `pnpm build`.
The [example](../examples/factura-33.ts) creates a synthetic CAF and self-signed
certificate in memory. Never submit its output.

```sh
pnpm --filter @emisso/sii exec vitest run tests/factura33.test.ts
pnpm exec tsx examples/factura-33.ts | python3 scripts/verify-factura33.py /path/to/schemas
```

The second command requires Python 3, `lxml`, `xmlsec` and the extracted
[SII schemas](https://www.sii.cl/factura_electronica/factura_mercado/schema_dte.zip).
It checks the DTE and EnvioDTE schemas and XML signatures independently of the
SDK. Vitest also verifies the TED over the original Latin-1 bytes. These checks
do not demonstrate SII acceptance.

The amount, XML, CAF, TED, signature, envelope and test fixture code adapts
[dte-chile at d54687f](https://github.com/Yugoxc/dte-chile/tree/d54687f4feaccda9199cb8e2a66e552bd870d6a1)
under its [MIT license](../packages/engine/LICENSE.dte-chile).
