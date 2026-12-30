import { describe, it, expect } from "vitest";
import { mkdtemp, writeFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCafFromFile, parseCaf } from "../src/folios";
import { testCaf } from "./helpers/factura33";

describe("CAF", () => {
  const { xml } = testCaf();
  const metadata = {
    rutEmisor: "11111111-1", tipoDte: "33", rangoDesde: 12, rangoHasta: 20, fechaAutorizacion: "2026-03-01",
  };

  it("returns metadata only, including from Latin-1 files", async () => {
    expect(await parseCaf(xml)).toEqual(metadata);
    const dir = await mkdtemp(join(tmpdir(), "sii-"));
    const path = join(dir, "synthetic.xml");
    try {
      await writeFile(path, xml.replace("Prueba", "Ñandú"), { encoding: "latin1", mode: 0o600 });
      expect(await loadCafFromFile(path)).toEqual(metadata);
    } finally {
      await unlink(path);
      await rmdir(dir);
    }
  });

  it("rejects malformed, incomplete or inconsistent authorizations", async () => {
    for (const input of [
      "<CAF/>", xml.replace("<H>20", "<H>11"), xml.replace("11111111-1", "11111111-2"),
      xml.replace("<FA>2026-03-01", "<FA>2026-02-30"),
      xml.replace(/<E>.*?<\/E>/, "<E>Aw==</E>"),
      xml.replace(/<FRMA.*?<\/FRMA>/, ""),
      xml.replace(/<RSASK>[\s\S]*?<\/RSASK>/, () => testCaf().xml.match(/<RSASK>[\s\S]*?<\/RSASK>/)![0]),
    ]) {
      await expect(parseCaf(input)).rejects.toThrow(/^Invalid CAF structure, range or RSA key pair$/);
    }
  });
});
