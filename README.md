# @emisso/sii

TypeScript SDK for Chile's SII (Servicio de Impuestos Internos).

> **Computin fork:** [Factura 33 — example, limitations and backlog](docs/factura-33.md).
> This checkout prepares **one signed type 33 invoice and envelope locally**.
> It does not allocate folios, submit invoices, poll the SII or generate PDFs.
> The npm packages below refer to upstream and may differ from this checkout.

## Packages

| Package | Description | Install |
|---------|-------------|---------|
| `@emisso/sii` | Core engine — auth, DTE, certificates (zero DB) | `npm install @emisso/sii` |
| `@emisso/sii-api` | Full-stack API layer (Drizzle + Effect) | `npm install @emisso/sii-api` |
| `@emisso/sii-cli` | Command-line interface | `npm install -g @emisso/sii-cli` |

## Quick Start — Engine

```bash
npm install @emisso/sii
```

### Authenticate with SII

```typescript
import { authenticate, loadConfigFromEnv } from "@emisso/sii";

const token = await authenticate(loadConfigFromEnv());
```

### List Invoices (RCV)

```typescript
import { listInvoices, portalLogin } from "@emisso/sii";

const rut = process.env.SII_RUT!;
const session = await portalLogin({ rut, claveTributaria: process.env.SII_CLAVE!, env: "certification" });
const invoices = await listInvoices(session, {
  rut,
  period: { year: 2026, month: 3 },
  issueType: "received",
});
```

### Prepare a local type 33 invoice from this checkout

Run the [offline example](examples/basic.ts) from the repository root. It generates a
synthetic certificate and CAF. Do not submit the resulting test envelope.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm exec tsx examples/basic.ts > synthetic-envio.xml
```

See [the integration guide](docs/factura-33.md) for the inputs to `prepareFactura33`,
independent XSD and XMLSec verification, optional submission and status queries via
an injected transport, and outstanding work before certification.

## Quick Start — Self-Hosted API

The current Next.js adapter handles authentication and RCV synchronization only.

```bash
npm install @emisso/sii-api
```

**1. Set environment variables:**

```bash
# .env.local
EMISSO_DATABASE_URL=postgresql://user:pass@localhost:5432/mydb
```

**2. Run migrations:**

```bash
npx @emisso/sii-api migrate
```

**3. Mount in your Next.js app:**

```typescript
// app/api/sii/[...path]/route.ts
import { createSiiRouter } from "@emisso/sii-api/next";

export const { GET, POST, PUT, DELETE } = createSiiRouter({
  databaseUrl: process.env.EMISSO_DATABASE_URL!,
  basePath: "/api/sii",
  resolveTenantId: async (req) => {
    const session = await getSession(req); // your auth
    return session.tenantId;
  },
});
```

The document types in the SDK schema are also used for RCV. Only type 33 has a local builder.

## API Reference

### Engine Exports (`@emisso/sii`)

| Export | Description |
|--------|-------------|
| `authenticate(config)` | SOAP-based auth, returns SII token |
| `loadCertFromFile(path, password)` | Load .p12/.pfx certificate |
| `prepareFactura33(document, options)` | Return signed DTE text and Latin-1 envelope bytes |
| `parseCaf(cafXml)` | Validate CAF structure and keys and return public metadata |
| `buildDteXml(document)` | Build an unsigned type 33 draft |
| `applyTimbre(xml, cafXml, now)` | Stamp a local draft with the full CAF authorization |
| `signDte(xml, cert)` | Sign a stamped DTE |
| `listInvoices(session, options)` | Fetch RCV invoice listing from SII |
| `fetchRcvResumen(session, options)` | Fetch RCV summary by period |
| `downloadRcvCsv(session, options)` | Download RCV as CSV |
| `portalLogin(config)` | Web portal session login |

### API Endpoints (`@emisso/sii-api`)

```
PUT    /auth
GET    /auth
DELETE /auth
POST   /auth/test
GET    /invoices
POST   /invoices/sync
GET    /invoices/sync
```

## Configuration

| Variable | Description | Default |
|----------|-------------|---------|
| `SII_CERT_PATH` | Path to .p12/.pfx certificate | — |
| `SII_CERT_PASSWORD` | Certificate password | — |
| `SII_ENV` | `certification` or `production` | `certification` |
| `EMISSO_DATABASE_URL` | PostgreSQL connection (API only) | — |

## CLI

```bash
npm install -g @emisso/sii-cli
```

### Commands

| Command | Description |
|---------|-------------|
| `sii auth login --cert cert.p12 --password ****` | Authenticate with SII, print token |
| `sii auth test --cert cert.p12 --password ****` | Verify token is still valid |
| `sii cert info --cert cert.p12 --password ****` | Show certificate subject, issuer, expiry |
| `sii cert verify --cert cert.p12 --password ****` | Validate .p12 certificate file |
| `sii invoices list --rut 76123456-7 --clave **** --period 2026-03` | List invoices from SII RCV |
| `sii invoices download --rut 76123456-7 --clave **** --period 2026-03 -o invoices.csv` | Download RCV as CSV |
| `sii rut validate 12345678-5` | Validate Chilean RUT |
| `sii rut format 123456785` | Format RUT with dash |
| `sii doctor` | Check system health and dependencies |

### Configuration

CLI flags take precedence over environment variables:

| Flag | Environment Variable | Description |
|------|---------------------|-------------|
| `--cert` | `SII_CERT_PATH` | Path to .p12 certificate |
| `--password` | `SII_CERT_PASSWORD` | Certificate password |
| `--env` | `SII_ENV` | `certification` or `production` |
| `--rut` | `SII_RUT` | Company RUT (for invoice commands) |
| `--clave` | `SII_CLAVE` | Clave tributaria (for portal login) |

### Output Formats

All commands support `--format table|csv|json` and `--json` shorthand. Defaults to table for TTY, CSV for pipes.

```bash
sii invoices list --rut 76123456-7 --clave **** --period 2026-03 --json
sii cert info --cert cert.p12 --password **** --format csv
```

## Development

```bash
pnpm install
pnpm build          # Build all packages
pnpm test           # Run all tests
pnpm lint           # Typecheck all packages
```

## FAQ

**Can I submit a type 33 invoice?**

Only local preparation is implemented. See the [backlog](docs/factura-33.md).

**Can I read invoices from SII in TypeScript?**
Yes. Use `listInvoices()` to fetch received or issued invoices from SII's RCV (Registro de Compras y Ventas). You can also use `fetchRcvResumen()` for summaries and `downloadRcvCsv()` for CSV exports.

**Does this work with Supabase / Next.js?**
The `@emisso/sii-api` package provides a full REST API with Drizzle ORM (PostgreSQL) and a Next.js adapter. Mount it with `createSiiRouter()` in your App Router catch-all route.

**Which DTE types can be signed?**

Only individual type 33 invoices for local testing. This flow has not been verified against the live SII.

## License

MIT — [Emisso](https://emisso.ai)

The type 33 code adapts portions of [dte-chile](https://github.com/Yugoxc/dte-chile) under [its MIT license](packages/engine/LICENSE.dte-chile).
