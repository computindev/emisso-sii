/**
 * Offline example. Run pnpm build first. Generates only synthetic data and
 * writes a signed Latin-1 EnvioDTE to stdout. Never submit this fixture.
 */
import { loadCertFromBase64, prepareFactura33 } from "../packages/engine/dist/index.js";
import { generateTestP12 } from "../packages/engine/tests/helpers/cert";
import { factura, testCaf } from "../packages/engine/tests/helpers/factura33";

async function main() {
  const certificate = loadCertFromBase64(generateTestP12("test"), "test");
  const { envioXml } = await prepareFactura33(factura, {
    certificate,
    cafXml: testCaf().xml,
    rutEnvia: "33333333-3",
    fechaResolucion: "2026-01-01",
    numeroResolucion: 0,
  });
  process.stdout.write(envioXml);
}

main().catch(() => {
  console.error("Could not prepare the synthetic invoice");
  process.exitCode = 1;
});
