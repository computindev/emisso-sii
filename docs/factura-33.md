# Factura electrónica tipo 33

El motor prepara en memoria un DTE y un sobre firmado para el SII. La preparación no asigna folios ni hace llamadas de red. El envío y las consultas son pasos separados que requieren un transporte inyectado. Los paquetes publicados por el proyecto original pueden diferir de este fork.

## Prueba reproducible sin credenciales

Desde la raíz, con Node 20 o superior y pnpm 9, ejecutar:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @emisso/sii exec vitest run tests/dte.test.ts tests/folios.test.ts tests/upload.test.ts tests/estado.test.ts
```

Para una comprobación independiente se necesitan Python 3, `lxml`, `xmlsec` y los [XSD publicados por el SII](https://www.sii.cl/factura_electronica/factura_mercado/schema_dte.zip) extraídos en una carpeta. También se pueden usar las [copias de referencia](https://github.com/Yugoxc/dte-chile/tree/d54687f4feaccda9199cb8e2a66e552bd870d6a1/esquemas).

```sh
pnpm exec tsx examples/basic.ts | python3 scripts/verify-factura33.py /ruta/a/esquemas
```

El ejemplo genera un CAF ficticio y un certificado autofirmado. El script comprueba ambos XSD y las firmas de `Documento` y `SetDTE` con XMLSec. Las pruebas Vitest comprueban el timbre sobre los bytes de DD. Estas pruebas no acreditan al contribuyente ni validan la firma de autorización de un CAF real.

## Validación local antes de reservar

```ts
import {
  validateFactura33Draft, validateFactura33Material,
  type Factura33Draft, type Factura33Options,
} from "@emisso/sii";

export function comprobar(datos: Factura33Draft, pruebas: Factura33Options) {
  const borrador = validateFactura33Draft(datos);
  const caf = validateFactura33Material(borrador, pruebas);
  return { borrador, caf };
}
```

Ambas funciones son síncronas. El borrador exige los datos de `DteDocument` salvo `folio`, que debe omitirse por completo. El motor normaliza RUT y textos, comprueba cada `montoItem` y el `montoTotal` informado y devuelve `montoNeto`, `montoExento`, `iva` y `montoTotal` calculados. Para generar XML sigue siendo obligatorio un folio reservado.

La comprobación de material revisa el borrador, la carátula, el certificado y su correspondencia con la clave privada, y la coherencia interna del CAF (emisor, tipo y fecha inicial). Solo devuelve `rutEmisor`, `tipoDte`, `rangoDesde`, `rangoHasta` y `fechaAutorizacion`. No elige folio, no firma y no verifica `FRMA`. Las pruebas usan exclusivamente material sintético.

**F33-03 sigue abierto.** Para certificación real y producción, quien integra el SDK debe verificar el origen y la firma del CAF con una fuente de confianza del SII, confirmar su vigencia y alcance para el emisor y ambiente elegidos, y acreditar la identidad y facultades del firmante. El motor no infiere ambiente, alcance, vigencia del CAF ni autorización a partir del XML, la resolución o las fechas del certificado.

## Contrato del motor

```ts
import { prepareFactura33, type DteDocument, type Factura33Options } from "@emisso/sii";

export async function preparar(documento: DteDocument, opciones: Factura33Options) {
  const { dteXml, envioXml } = await prepareFactura33(documento, opciones);
  // dteXml es el DTE firmado sin declaración XML.
  // envioXml es un Buffer con el sobre firmado en ISO-8859-1.
  return { dteXml, envioXml };
}
```

- Usar `tipoDte: "33"`, un folio ya reservado, fecha local, RUT con guion y dígito verificador, razón social, giro, dirección y comuna. El emisor requiere código de actividad. `GiroEmis` admite hasta 80 caracteres y `GiroRecep` hasta 40, incluidos los acentos Latin-1. No se truncan: rebasar el límite falla en la validación del borrador y en la preparación. Ver [datos sintéticos](../packages/engine/tests/helpers/factura33.ts).
- Indicar cantidades con hasta seis decimales y precios unitarios netos con hasta cuatro. Se admiten entre 1 y 60 líneas y hasta 40 referencias del modelo del SDK. El total afecto debe ser positivo. No se implementaron descuentos ni recargos.
- Cada monto de línea se redondea al peso más próximo, con las mitades hacia arriba. El IVA del 19 % se calcula sobre la suma de las líneas afectas. Si los montos entregados no cuadran, la preparación falla. No ajustar el cobro automáticamente.
- Entregar `cafXml` con el contenido íntegro de AUTORIZACION leído como Latin-1, `certificate` cargado con el SDK, `rutEnvia` del titular, `fechaResolucion` y `numeroResolucion`. El reloj opcional `signedAt` permite pruebas reproducibles. La hora se representa en America/Santiago.
- La API de bajo nivel sigue el orden `buildDteXml(documento)`, `applyTimbre(borrador, cafXml, fecha)` y `signDte(timbrado, certificado)`. Usar únicamente XML recién generado por el motor. No exponer las funciones de firma como endpoints para XML arbitrario.
- `parseCaf` y `loadCafFromFile` devuelven metadatos públicos. El motor comprueba el rango, la fecha inicial, el tipo, el RUT y la correspondencia de las llaves. No registrar las opciones, el certificado privado ni la autorización completa. Conservar los bytes originales del sobre sin volver a serializarlos.

## Envío y consultas con transporte inyectado

```ts
import {
  uploadDte, queryUploadStatus, queryEnvioStatus, queryDteStatus,
  type SiiUploadInput, type SiiUploadStatusInput, type SiiDteStatusInput,
  type SiiToken, type SiiTransport, type SiiTransportOptions,
  type SiiUploadResponse, type SiiStatusResponse,
  SiiTransportError, type SiiTransportErrorCode,
} from "@emisso/sii";

// El integrador proporciona los bytes firmados, el token y su transporte.
async function enviar(input: SiiUploadInput, token: SiiToken, transport: SiiTransport) {
  const options: SiiTransportOptions = { env: "certification", transport };
  return uploadDte(input, token, options); // { trackId: string }, no confirma aceptación
}
```

| Operación | Entrada (más `token: SiiToken` y `options: SiiTransportOptions`) | Resultado |
|---|---|---|
| `uploadDte` | `SiiUploadInput`: `{ envioXml: Buffer; rutEnvia: string; rutEmisor: string }` | `Promise<SiiUploadResponse>`: `{ trackId: string }`. Guardar el identificador como texto, sin conversión numérica. |
| `queryUploadStatus`, `queryEnvioStatus` (alias) | `SiiUploadStatusInput`: `{ trackId: string; rutEmisor: string }` | `Promise<SiiStatusResponse>`; consulta el sobre (`QueryEstUp`). |
| `queryDteStatus` | `SiiDteStatusInput`: `{ rutConsultante: string; rutEmisor: string; rutReceptor: string; tipoDte: "33"; folio: number; fechaEmision: string; montoTotal: number }` | `Promise<SiiStatusResponse>`; consulta un documento (`QueryEstDte`). Usar la fecha `YYYY-MM-DD` y el total en pesos enteros del DTE enviado. |

`SiiToken` conserva `{ token: string; expiresAt: Date }`. El integrador debe usar un token válido del mismo ambiente, sin renovación automática. `SiiTransportOptions` exige `env: "certification" | "production"` (`maullin` o `palena`), `transport`, y acepta `timeoutMs` (30 000 ms por defecto).

El transporte recibe `{ url: string; headers: Record<string, string>; body: Buffer; signal: AbortSignal }` y devuelve `Promise<{ status: number; body: Buffer }>`. Debe hacer un **POST** con esos bytes y cabeceras a la URL dada, respetar `signal`, limitar la lectura de la respuesta a 256 KiB y devolver el cuerpo completo (rechazar si se corta). No seguir redirecciones, reintentar ni registrar cabeceras o cuerpos: pueden contener el token o datos tributarios. El SDK descarta respuestas mayores de 256 KiB, pero solo el transporte puede limitar la memoria **antes** de materializar el `Buffer`. No hay cliente por defecto. Esto no cambia el transporte de `authenticate` ni el de RCV. Usar certificación para validar la integración antes de habilitar tráfico real; el SDK no valida el XSD ni firma de nuevo en el envío.

`SiiStatusResponse` devuelve solo `{ status: "pending" | "accepted" | "repair" | "rejected" | "unknown" }`. Un `EPR` necesita conteos coherentes para producir un resultado; los rechazos tienen prioridad sobre los reparos. `DOK` confirma que los datos consultados coinciden con los del SII. `DNK` y los estados no reconocidos dan `unknown`, no un rechazo ni permiso para emitir de nuevo. Ejemplos sintéticos: `STATUS=0` y `TRACKID=39` → `{ trackId: "39" }`; `PDR` → `pending`; `EPR` con un aceptado → `accepted`, con un reparo → `repair`, con un rechazado → `rejected`.

`SiiTransportError.code` distingue `REJECTED` (solo un rechazo explícito del upload, por ejemplo `STATUS=7` con HTTP 400), `TOKEN_EXPIRED` (vencimiento local o código explícito de token del SII), `TIMEOUT`, `INCOMPLETE` (respuesta ausente, truncada, inesperada o sin identificador válido), `INVALID_INPUT` y `UNKNOWN` (fallo de transporte o resultado indeterminado). Un HTTP 4xx/5xx por sí solo no confirma rechazo ni vencimiento. Si se perdió la respuesta de subida, no asumir que el documento no llegó: reconciliar con la información persistida antes de considerar un nuevo envío.

**Compatibilidad:** estas funciones reemplazan stubs sin comportamiento. Las firmas anteriores (XML como texto, argumentos posicionales o `SiiConfig`) ya no aplican. `SiiUploadResponse.timestamp` queda opcional y obsoleto; el SDK no lo devuelve. `SiiStatusResponse` y su esquema ya no devuelven códigos crudos, `glosa` ni `numAtencion`; `DteStatus`/`DteStatusSchema` se conservan para consumidores que usaban esos tipos directamente.

## Backlog de emisión

Cada fila define un resultado comprobable. Las tareas abiertas son requisitos del flujo propuesto antes de migrar tráfico real.

| ID | Estado | Depende de | Entrega y criterio de aceptación |
|---|---|---|---|
| F33-01 | Hecho | — | Validar identidad, fechas, montos y XML. Rechazar diferencias de un peso y documentos totalmente exentos. |
| F33-02 | Hecho | 01 | Leer CAF y firmar TED, DTE y sobre. Verificar las dos firmas, los XSD y una alteración del XML con material ficticio. |
| F33-03 | Parcial · P0 | 02 | Emisso: preflight de coherencia. Integrador: validar origen y vigencia del CAF, identidad y autorización del firmante por emisor y ambiente, y proteger claves en almacenamiento. Probar rechazo por empresa, ambiente, vencimiento o firma inválidos. |
| F33-04 | P0 | 01 | Asignar un folio y persistir la operación en una transacción. Clave única por emisor, ambiente, tipo y folio. Probar concurrencia por el último folio, repetición con igual contenido y conflicto con contenido distinto. |
| F33-05 | P0 | 01 | Adaptar órdenes brutas a netos antes de reservar. Conservar la suma cobrada. Resolver o derivar a revisión los casos donde redondear por línea cambia el total. |
| F33-06 | Parcial · P0 | 03, 04, 05 | SDK: generar multipart y distinguir rechazo, caída y pérdida de respuesta en pruebas sintéticas. Integrador: aplicar XSD al artefacto final, persistir sus bytes, verificar el envío en certificación y guardar el Track ID cuando exista. |
| F33-07 | Parcial · P0 | 06 | SDK: consultar sobre y DTE y normalizar sus estados. Integrador: probar en certificación y reconciliar operaciones inciertas sin volver a emitir ni cambiar de proveedor. |
| F33-08 | P1 | 02 | Generar PDF y copia cedible. Recuperar el mismo TED con lector PDF417 y verificar glosas y totales. |
| F33-09 | P1 | 07, 08 | Entregar el XML de intercambio y los acuses. Completar set, simulación, intercambio y muestras aplicables al contribuyente. Registrar evidencias sin datos reales en el repositorio. |
| F33-10 | P1 | 09 | Piloto por emisor con folios exclusivos, conciliación y reversión para operaciones nuevas. Mantener el proveedor original en documentos en curso. |

## Procedencia

Adaptación bajo [licencia MIT](../packages/engine/LICENSE.dte-chile) de [Yugoxc/dte-chile, revisión d54687f](https://github.com/Yugoxc/dte-chile/tree/d54687f4feaccda9199cb8e2a66e552bd870d6a1). Se adaptaron las rutinas de montos, XML, CAF, TED, firma, sobre, multipart y las consultas SOAP, así como ejemplos de respuestas sintéticas. Este motor usa los tipos, certificados y validación de RUT de Emisso, sin incorporar la base de datos, los trabajadores ni el cliente de red del servicio de origen.
