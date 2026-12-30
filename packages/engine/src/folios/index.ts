import { readFile } from "node:fs/promises";
import { readCaf } from "./caf";
import type { DteType, FolioRange, SiiConfig } from "../types";
import type { SiiToken } from "../auth";

export type CafMetadata = Omit<FolioRange, "privateKey" | "publicKey"> & { rutEmisor: string };

/** Returns only public metadata. Keep the full authorization in protected storage. */
export async function parseCaf(cafXml: string): Promise<CafMetadata> {
  return readCaf(cafXml).metadata;
}

export async function loadCafFromFile(filePath: string): Promise<CafMetadata> {
  return parseCaf(await readFile(filePath, "latin1"));
}

/**
 * Requests a new folio range from SII.
 * Requires authentication and an authorized company.
 */
export async function requestFolios(
  _tipoDte: DteType,
  _cantidad: number,
  _token: SiiToken,
  _config: SiiConfig
): Promise<FolioRange> {
  // TODO: POST folio request to SII
  throw new Error("Not implemented");
}

/**
 * Checks the remaining available folios for a given DTE type.
 */
export async function checkFolioAvailability(
  _tipoDte: DteType,
  _token: SiiToken,
  _config: SiiConfig
): Promise<{ remaining: number; rangeStart: number; rangeEnd: number }> {
  // TODO: Query SII for current folio status
  throw new Error("Not implemented");
}
