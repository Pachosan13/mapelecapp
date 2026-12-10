// Seguimiento de recomendaciones (pedido de William e Ing. Cárdenas, 9-dic-2026): ver en un
// solo lugar lo que los técnicos recomiendan en cada mantenimiento y cerrar el ciclo:
// revisada por William → el informe le llegó al cliente → cotizada → aprobada.
// Pura, sin imports, para probarla sin base (como lib/envios).

/**
 * ¿La observación dice «todo bien»? Esas no son recomendaciones y William quiere filtrarlas
 * («hay edificios que generalmente no tienen recomendaciones, todo en orden»).
 *
 * Se decide renglón por renglón: la observación es «sin novedad» solo si TODOS sus renglones
 * lo son. «Todos los pisos abiertos / Colgador suelto en estacionamiento» trae una
 * recomendación en el segundo renglón y no se esconde.
 *
 * Si se equivoca, que sea mostrando de más: un renglón que no reconoce cuenta como
 * recomendación. (El filtro viejo de Hallazgos hacía lo contrario —solo mostraba lo que decía
 * «recomienda / cambiar / reemplazar»— y dejaba fuera «Bomba #2 fuera de servicio» o
 * «Liqueo en sello mecánico», que son trabajo vendible.)
 */
export function esSinNovedad(texto: string | null | undefined): boolean {
  const renglones = normalizar(texto ?? "")
    .split(/\n|\s\/\s|;/)
    .map((r) => r.replace(/^[\s\-–—•>=.*·]+|[\s.!,;:)]+$/g, "").trim())
    .filter(Boolean);
  return renglones.every(renglonSinNovedad);
}

// Palabras que delatan un problema aunque el renglón empiece con «todo…».
const PROBLEMA =
  /\b(no\b|sin senal|falta|faltan|pendiente|revisar|danad|dano|liqueo|fuga|falla|fuera de servicio|apagad|suelt|roto|rota|cambi|reemplaz|remplaz|recomien|mal estado|malo|malos|oxidad|corroid|bota|gotea|goteo|cotiz)/;

const OK_INICIO =
  /^(sin novedad(es)?|sin observacion(es)?|sin comentario(s)?|ninguna?o?|nada|ok|n\/?a|normal|operativo|todo|todos|todas)\b/;

const OK_EN_MEDIO = /\b(todo (ok|bien|operativo|en orden|normal|funcionando)|sin novedad)\b/;

function renglonSinNovedad(renglon: string): boolean {
  if (!/[a-z0-9]/.test(renglon)) return true; // «.», «-», solo emojis
  if (PROBLEMA.test(renglon)) return false;
  return OK_INICIO.test(renglon) || OK_EN_MEDIO.test(renglon);
}

function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\r\n?/g, "\n");
}

export type EstadoEnvio = "enviado" | "fallo" | "sin_enviar";
export type Semaforo = "verde" | "amarillo" | "rojo";

/**
 * El color del ciclo, como lo pidió William: verde = ya la revisé Y el cliente la tiene;
 * rojo = todavía no le llega al cliente. Amarillo = el cliente ya la tiene pero William no
 * la ha marcado como revisada (desde el 5-dic los informes salen solos a las 6 p. m., así
 * que este caso va a ser el más común).
 */
export function semaforo(revisada: boolean, envio: EstadoEnvio): Semaforo {
  if (envio !== "enviado") return "rojo";
  return revisada ? "verde" : "amarillo";
}

/**
 * Filtro por tipo (William, 10-dic: que Pineda vea las de red húmeda). Sigue la categoría
 * de la plantilla, la misma que reparte el remitente del envío automático: `pump` = bombas
 * (William) · `fire` = red húmeda, rociadores, recorrido y escaleras (Pineda).
 */
export type TipoReco = "todo" | "bombas" | "incendio";

export function leerTipo(valor: string | null | undefined): TipoReco {
  return valor === "bombas" || valor === "incendio" ? valor : "todo";
}

export function coincideTipo(categoria: string | null | undefined, tipo: TipoReco): boolean {
  if (tipo === "bombas") return categoria === "pump";
  if (tipo === "incendio") return categoria === "fire";
  return true;
}
