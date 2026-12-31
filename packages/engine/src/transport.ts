import { XMLParser, XMLValidator } from "fast-xml-parser";
import { z } from "zod";
import type { SiiToken } from "./auth";
import { SiiEnvSchema, type SiiEnv } from "./types";
import { getSiiBaseUrl } from "./utils";

/** Sends one POST with these exact bytes and returns the complete response, without redirects or retries. */
export type SiiTransport = (request: {
  url: string;
  headers: Record<string, string>;
  body: Buffer;
  signal: AbortSignal;
}) => Promise<{ status: number; body: Buffer }>;

export interface SiiTransportOptions {
  env: SiiEnv;
  transport: SiiTransport;
  /** Deadline in milliseconds, including receipt of the body. Default: 30,000. */
  timeoutMs?: number;
}

const messages = {
  REJECTED: "SII explicitly rejected the upload",
  TOKEN_EXPIRED: "SII token is expired or invalidated",
  TIMEOUT: "SII transport deadline exceeded",
  INCOMPLETE: "SII response is missing or incomplete",
  INVALID_INPUT: "Invalid SII transport input",
  UNKNOWN: "SII operation outcome is unknown",
} as const;
export type SiiTransportErrorCode = keyof typeof messages;

export class SiiTransportError extends Error {
  constructor(public readonly code: SiiTransportErrorCode) {
    super(messages[code]);
    this.name = "SiiTransportError";
  }
}

export function checked<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  try {
    return schema.parse(input);
  } catch {
    throw new SiiTransportError("INVALID_INPUT");
  }
}

const optionsSchema = z.object({
  env: SiiEnvSchema,
  transport: z.custom<SiiTransport>((value) => typeof value === "function"),
  timeoutMs: z.number().int().min(1).max(2_147_483_647).default(30_000),
});
const tokenSchema = z.object({
  token: z.string().regex(/^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]{1,4096}$/),
  expiresAt: z.date(),
});

export function siiRequest(path: string, token: SiiToken, options: SiiTransportOptions) {
  const { env, transport, timeoutMs } = checked(optionsSchema, options);
  const session = checked(tokenSchema, token);
  if (session.expiresAt.getTime() <= Date.now()) throw new SiiTransportError("TOKEN_EXPIRED");
  const url = getSiiBaseUrl(env) + path;
  return {
    url,
    token: session.token,
    async post(body: Buffer, headers: Record<string, string>) {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new SiiTransportError("TIMEOUT"));
            controller.abort();
          }, timeoutMs);
        });
        const response = Promise.resolve().then(() => transport({
          url, body, signal: controller.signal,
          headers: { ...headers, cookie: `TOKEN=${session.token}`, "content-length": String(body.length) },
        })).then(({ status, body }) => {
          if (!Number.isInteger(status) || status < 100 || status > 599 || !Buffer.isBuffer(body)) {
            throw new SiiTransportError("UNKNOWN");
          }
          return { status, body };
        }).catch(() => { throw new SiiTransportError("UNKNOWN"); });
        const { status, body: bytes } = await Promise.race([deadline, response]);
        if (bytes.length > 256 * 1024) throw new SiiTransportError("UNKNOWN");
        let xml: string;
        try {
          const latin1 = /^<\?xml\s+[^?]*\bencoding\s*=\s*["']ISO-8859-1["']/i.test(bytes.subarray(0, 256).toString("latin1"));
          xml = latin1 ? bytes.toString("latin1") : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          throw new SiiTransportError("INCOMPLETE");
        }
        return { status, xml, ok: status >= 200 && status < 300 };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

const parser = new XMLParser({
  removeNSPrefix: true, ignoreDeclaration: true, ignorePiTags: true,
  parseTagValue: false, maxNestedTags: 32,
});

export function xmlNode(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value) && !("#text" in value)) {
    return value as Record<string, unknown>;
  }
}

const qualified = new XMLParser({
  ignoreAttributes: false, ignoreDeclaration: true, ignorePiTags: true,
  parseTagValue: false, maxNestedTags: 32,
});

// Validate namespace bindings before the normal parser removes prefixes.
function soapEnvelope(xml: string) {
  const roots = qualified.parse(xml);
  const [name] = Object.keys(roots);
  const envelope = xmlNode(roots[name]);
  if (!envelope || !/^(?:[^:]+:)?Envelope$/.test(name)) return false;
  const bodies = Object.keys(envelope).filter(k => /^(?:[^:]+:)?Body$/.test(k) && !k.startsWith("@_"));
  if (bodies.length !== 1) return false;
  const body = xmlNode(envelope[bodies[0]]);
  const binding = (tag: string) => tag.includes(":") ? "@_xmlns:" + tag.split(":")[0] : "@_xmlns";
  const ns = "http://schemas.xmlsoap.org/soap/envelope/";
  const key = binding(bodies[0]);
  return body && envelope[binding(name)] === ns && (body[key] ?? envelope[key]) === ns;
}

export function xmlRoot(xml: string, name: string) {
  try {
    if (!/<!DOCTYPE|[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(xml) && XMLValidator.validate(xml) === true) {
      if (name === "Envelope" && !soapEnvelope(xml)) return;
      const roots = parser.parse(xml);
      if (Object.keys(roots).length === 1 && Object.hasOwn(roots, name)) return xmlNode(roots[name]);
    }
  } catch {
    // Never pass through parser errors: they may include XML, tax data, or credentials.
  }
}

export const trackIdSchema = z.string().regex(/^\d{1,32}$/).refine((value) => /[1-9]/.test(value));
