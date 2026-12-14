// Filtro dinámico del checklist de bombas por edificio (feedback William 1-jul / ONIX 5-jul).
// El formato de bombas debe reflejar el inventario REAL del edificio, no una plantilla fija.
// Se apoya en la precarga de equipos (tabla `equipment`, columnas `name`, `system`, `kind`):
//   - Bombas principales y reforzadoras → una unidad "Bomba N" por cada bomba (kind='bomba')
//     del sistema; se ocultan las unidades sobrantes de la plantilla.
//   - Bombas sumergibles → solo los SUBTIPOS (Foso elevador / Sistema pluvial / Sistema
//     sanitario / freático) cuyo sistema esté precargado.
//   - Grupos gatillados por la EXISTENCIA del equipo (Tablero, Jockey, contra incendio, planta).
//   - Grupos generales/administrativos (Datos generales, Entrega) → SIEMPRE.
//
// ⚠️ Fuente ÚNICA de la lógica: la usan el render + el guardado (app/tech/visits/[id]/page.tsx)
// Y el PDF (lib/reports/serviceReport.ts). No duplicar; editar solo aquí.

// Fila mínima de `equipment` que el filtro necesita. `name` es obligatorio: sin él no se
// distingue una bomba jockey de una bomba normal, ni se detecta un panel mal tipado.
// Si un consumidor no lo trae en su `select`, TypeScript lo rechaza aquí.
export type EquipmentRow = {
  name: string | null;
  system: string | null;
  kind?: string | null;
  // Dónde está el equipo ("Cuarto de bombas", "Estacionamientos"). Para las bombas
  // pluviales es lo único que dice a qué FOSO pertenece cada una — ver pluvialBombasPorFoso.
  location?: string | null;
  // `specs.verificado === false` marca inventario que entró por lectura automática de
  // las hojas de mantenimiento (28-jul) y que SEMCO todavía no revisó.
  specs?: unknown;
};

// Un equipo está sin verificar solo si lo dice explícitamente. Los que William cargó a
// mano no traen la marca y cuentan como buenos: la ausencia no es sospecha.
export const equipoSinVerificar = (row: EquipmentRow): boolean =>
  typeof row.specs === "object" &&
  row.specs !== null &&
  (row.specs as { verificado?: unknown }).verificado === false;

// Normaliza texto para comparar grupos/subtipos sin que un acento o una mayúscula
// descuadre el filtro. El template real de prod trae AMBAS grafías del mismo grupo
// ("Planta electrica" Y "Planta eléctrica") como grupos distintos — sin esto la variante
// acentuada nunca casa su requisito y la sección se muestra aunque el edificio no tenga
// el equipo (bug reportado por William, Belview Towers 300, 13-jul-2026).
const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

// ¿Es la plantilla "Mantenimiento – Bombas"? Único lugar donde se decide: lo consultan el
// render del técnico, el PDF y el reporte de ops. Antes vivía duplicado en cada uno.
export const isBombasTemplate = (
  templateName?: string | null,
  templateCategory?: string | null
) => {
  const name = (templateName ?? "").trim().toLowerCase();
  const category = (templateCategory ?? "").trim().toLowerCase();
  return (
    name === "mantenimiento – bombas" || // guion largo
    name === "mantenimiento - bombas" || // guion corto
    category === "bombas"
  );
};

// ¿Es la plantilla de presurización de escaleras? Trae "Ventilador 1..4" fijos y hay que
// recortarlos al nº real de ventiladores del edificio (Metro View tiene 1 por torre y le
// salían los 4 — feedback William 27-jul). Se detecta por NOMBRE, no por categoría: su
// categoría es `fire`, la misma que las plantillas NFPA de rociadores/bomba, que NO se
// filtran por inventario (decisión 15-jul: sus bloques siempre salen).
export const isPresurizacionTemplate = (templateName?: string | null) =>
  norm(templateName ?? "").includes("presurizacion");

// Sistemas de bomba contra incendios. Una bomba no normada se inspecciona igual que
// una normada (voltajes, presiones); lo que cambia es la clasificación/etiqueta, no
// el mantenimiento base. Los ítems de panel/jockey ya se filtran por su cuenta.
// Fuente ÚNICA — la usan el filtro del checklist y equipmentTypeFor (equipment_type=fire).
export const FIRE_SYSTEMS = new Set<string>([
  "contra_incendios",
  "contra_incendios_no_normada",
]);

export const isFireSystem = (system: string | null | undefined): boolean =>
  system != null && FIRE_SYSTEMS.has(system);

// ¿Es una bomba contra incendio con motor DIÉSEL? Se marca en `specs.combustible`
// (camino A, decidido por Pacho el 5-sep-2026): el inventario es quien sabe el
// combustible, no el técnico contestando en cada visita.
//
// El dato lo dictó William por WhatsApp el 8-sep-2026 y quedó con `combustible_fuente`
// dentro de las mismas specs. Eso importa para la excepción de `buildBuildingScope`:
// NO viene de la lectura automática de hojas, así que no le aplica la cuarentena de
// `equipoSinVerificar`.
export const esBombaIncendioDiesel = (row: EquipmentRow): boolean => {
  if (!isFireSystem(row.system)) return false;
  if (classifyEquipment(row) !== "bomba") return false;
  const specs = row.specs;
  return (
    typeof specs === "object" &&
    specs !== null &&
    norm(String((specs as { combustible?: unknown }).combustible ?? "")) === "diesel"
  );
};

// ¿Es una bomba contra incendio ELÉCTRICA confirmada? Espejo de `esBombaIncendioDiesel`:
// solo cuenta con marca positiva (`specs.combustible = "electrico"`), nunca por ausencia de
// la marca de diésel. Nace del caso Luna (29-sep-2026): William, con captura, mostró la
// sección "IPM · Sistema de bombas diésel" saliendo en un edificio de bomba eléctrica.
export const esBombaIncendioElectrica = (row: EquipmentRow): boolean => {
  if (!isFireSystem(row.system)) return false;
  if (classifyEquipment(row) !== "bomba") return false;
  const specs = row.specs;
  return (
    typeof specs === "object" &&
    specs !== null &&
    norm(String((specs as { combustible?: unknown }).combustible ?? "")) === "electrico"
  );
};

// ¿Es una bomba pluvial MONOFÁSICA de 110 V, enchufada a un tomacorriente? Se marca en
// `specs.alimentacion = "110v"` desde la ficha del equipo (casilla del gerente).
//
// Pedido de William, 12-dic-2026, con audio del técnico desde PASEO DRIVE: *"son tres bombas
// sumergibles, pero son 110 las tres… van conectadas directamente a un tomacorriente… nada
// más tienen check valve y la plomería, no tienen sensor de nivel ni de desborde"*. Como las
// del foso del elevador (25-sep), dan UN voltaje y UN amperaje; y no tienen contactor,
// térmica, sensores ni panel. Solo cuenta con marca positiva, nunca por ausencia.
export const esBombaPluvial110 = (row: EquipmentRow): boolean =>
  row.system === "achique_pluvial" && esBombaMonofasica110(row);

// Sistemas cuyas bombas el gerente puede marcar monofásicas de 110 V. William, 14-dic-2026,
// con un técnico en SOFÍA TOWER: *"las bombas reforzadoras son monofásicas 110 también… si
// son trifásicas que me mantenga el mismo formato… pero si son monofásicas… solamente con dos
// líneas"*, y por escrito: *"en todos los sistemas: transferencia, reforzadora, sanitario,
// pluvial"*. Una monofásica da UN voltaje y UN amperaje: fuera L2-L3 y L1-L3.
export const SISTEMAS_MONOFASICA = new Set<string>([
  "transferencia_agua_potable",
  "reforzador_agua_potable",
  "sanitario",
  "achique_pluvial",
]);

export const esBombaMonofasica110 = (row: EquipmentRow): boolean => {
  if (!row.system || !SISTEMAS_MONOFASICA.has(row.system)) return false;
  if (classifyEquipment(row) !== "bomba") return false;
  const specs = row.specs;
  return (
    typeof specs === "object" &&
    specs !== null &&
    norm(String((specs as { alimentacion?: unknown }).alimentacion ?? "")) === "110v"
  );
};

export type EquipmentClass =
  | "panel"
  | "jockey"
  | "generador"
  | "ventilador"
  | "bomba";

/**
 * Clasifica un equipo para decidir qué grupos del checklist activa.
 *
 * `kind` es la fuente de verdad, pero el inventario llega con el tipo equivocado más
 * seguido de lo que parece, y el costo de creerle es que una sección entera del formulario
 * no aparece — sin error, sin aviso, y el técnico no tiene cómo saber que falta.
 *
 * Dos correcciones por nombre/sistema, las dos nacidas de casos reales:
 *
 * - **Paneles guardados como bomba** (ej. "Panel de Control de Bomba Contra Incendios" en
 *   Evergreen Torre A). Contarlos como bombas infla las unidades y activa grupos que el
 *   edificio no tiene.
 * - **Plantas de emergencia guardadas como bomba** (9-sep-2026). William cargó cuatro y
 *   tres quedaron con `kind='bomba'`; como la sección de planta se activa por
 *   `hasGenerator`, no le salía: *"aquí tengo añadido planta de emergencia pero no sale
 *   reflejado en el formato"*. El sistema `planta_diesel` y un nombre que empieza por
 *   "Planta" son señales más fuertes que un `kind` que el formulario deja en "Bomba" por
 *   defecto.
 *
 * El orden importa: "Panel de Control de la Bomba Jockey" es un panel, no una jockey, y
 * "Panel de Control de la Planta" es un panel, no un generador — por eso el chequeo de
 * panel va antes que el de planta.
 */
export const classifyEquipment = (row: EquipmentRow): EquipmentClass => {
  const name = (row.name ?? "").trim();
  if (row.kind === "generador") return "generador";
  if (row.kind === "ventilador") return "ventilador";
  if (row.kind === "panel_control" || /^panel\b/i.test(name)) return "panel";
  if (row.system === "planta_diesel" || /^planta\b/i.test(name)) return "generador";
  if (/\bjockey\b/i.test(name)) return "jockey";
  return "bomba";
};

// Subtipo de sumergible (2º segmento del label) → sistema que lo activa. Ej.:
// "Bombas sumergibles - Sistema pluvial - Pluvial 1 - Bomba 1 - ..." → achique_pluvial.
const SUBMERSIBLE_SUBTYPE_TO_SYSTEM: Record<string, string> = {
  "Foso elevador": "achique_elevador",
  "Sistema pluvial": "achique_pluvial",
  "Sistema freático": "achique_freatico",
  "Sistema freatico": "achique_freatico",
  "Sistema sanitario": "sanitario",
};

// Versión normalizada (sin acentos/mayúsculas) del mapa de subtipos → sistema.
// Se busca por `norm(subtipo)` para que "Sistema freático" y "Sistema freatico"
// (y cualquier variante de mayúsculas) caigan en la misma entrada.
const SUBMERSIBLE_SUBTYPE_TO_SYSTEM_NORM: Record<string, string> =
  Object.fromEntries(
    Object.entries(SUBMERSIBLE_SUBTYPE_TO_SYSTEM).map(([k, v]) => [norm(k), v])
  );

// Nombre del grupo = prefijo del label antes del primer " - " (los ítems se llaman
// "Bombas principales - Bomba 1 - Voltaje L1-L2"). Sin " - " → "Datos generales".
export const groupOf = (label: string) => {
  const i = label.indexOf(" - ");
  return i > 0 ? label.slice(0, i).trim() : "Datos generales";
};

// 2º segmento del label (subtipo de sumergible). "" si no existe.
const subtypeOf = (label: string) => {
  const parts = label.split(" - ");
  return parts.length >= 2 ? parts[1].trim() : "";
};

// Nº de unidad de una bomba principal: "Bombas principales - Bomba N - ...". null si no lo trae.
const principalUnitOf = (label: string) => {
  const m = label.match(/^Bombas principales - Bomba (\d+) -/i);
  return m ? Number(m[1]) : null;
};

// Nº de unidad de una reforzadora: grupo "Bomba reforzadora N". null si no aplica.
const reforzadoraUnitOf = (groupName: string) => {
  const m = groupName.match(/^Bomba reforzadora (\d+)$/i);
  return m ? Number(m[1]) : null;
};

// Nº de unidad de una bomba contra incendio NORMADA: grupo "Bomba contra incendio N".
// null si no aplica. Antes había una sola sección "Bomba contra incendio" (por presencia);
// se volvió por unidad el 29-jul porque un edificio con 2 bombas normadas (Colores: Sótano 4
// + Azotea) solo veía una — feedback William. El regex EXIGE el número al final, así que NO
// casa "Bomba contra incendio (no normada)" (esa sigue siendo sección única) ni el label
// viejo sin numerar "Bomba contra incendio" (que se sigue tratando por presencia mientras la
// migración no lo renumere — deploy va antes que la migración).
const fireUnitOf = (groupName: string) => {
  const m = groupName.match(/^Bomba contra incendio (\d+)$/i);
  return m ? Number(m[1]) : null;
};

// Nº de unidad de una bomba contra incendio DIÉSEL: grupo "Bomba contra incendio diésel N".
// Acepta con y sin tilde porque el template de prod trae ambas grafías del mismo grupo
// (mismo motivo que `norm`: "Planta electrica" / "Planta eléctrica" conviven).
const dieselFireUnitOf = (groupName: string) => {
  const m = norm(groupName).match(/^bomba contra incendio diesel (\d+)$/);
  return m ? Number(m[1]) : null;
};

// Nº de unidad de una bomba jockey: grupo "Bomba Jockey N". null si no aplica. Igual que la
// bomba de incendio: pasó de sección única a por-unidad el 29-jul (Colores tiene jockey en
// Sótano 4 y en Azotea, y William confirmó que la de azotea lleva su propio checklist). El
// label viejo sin numerar "Bomba Jockey" cae por presencia (hasJockey) hasta que la migración
// lo renumere.
const jockeyUnitOf = (groupName: string) => {
  const m = groupName.match(/^Bomba Jockey (\d+)$/i);
  return m ? Number(m[1]) : null;
};

// Nº de unidad de un TABLERO. Los cuatro pasaron de sección única a por-unidad el
// 7-ago-2026: un edificio puede tener dos paneles del mismo sistema y con una sola sección
// el segundo se perdía. Devuelve 1 para el label viejo SIN numerar, para que el formato no
// cambie de comportamiento entre el deploy y la migración que renumera.
//
// El orden importa: "Tablero reforzador" se prueba ANTES que "Tablero", porque el regex de
// "Tablero" con \d opcional también casaría el prefijo del otro si se probara primero.
const panelUnitOf = (groupName: string, base: string) => {
  const re = new RegExp(`^${base}(?:\\s+(\\d+))?$`, "i");
  const m = groupName.match(re);
  if (!m) return null;
  return m[1] ? Number(m[1]) : 1;
};

// Nº de unidad de una bomba de riego: grupo "Bomba de riego N". null si no aplica.
// El riego se inspecciona en tres puntos (William, 21-ago-2026): el tanque de presión, la
// bomba (que "la mayoría de las veces es una") y el contactor/térmica. No lleva sección de
// tablero aparte — el contactor/térmica va dentro de la bomba, que es donde él lo mira.
const riegoUnitOf = (groupName: string) => {
  const m = groupName.match(/^Bomba de riego (\d+)$/i);
  return m ? Number(m[1]) : null;
};

// Nº de unidad de una bomba de piscina: grupo "Bomba de piscina N". null si no aplica.
// Lo que se le revisa, dictado por William el 8-sep-2026: *"se revisa voltajes L1-L2 L2-L3
// L1-L3, amperaje L1-L2 L2-L3 L1-L3"* y *"limpieza general"*. Es una bomba eléctrica de
// superficie: no lleva presiones de arranque/parada ni tanque, a diferencia del riego.
const piscinaUnitOf = (groupName: string) => {
  const m = groupName.match(/^Bomba de piscina (\d+)$/i);
  return m ? Number(m[1]) : null;
};

// Nº de unidad de una bomba de pozo: grupo "Bomba de pozo N". null si no aplica.
// Lo que se le revisa, dictado por William el 17-nov-2026: estado, voltaje y amperaje con
// la bomba en marcha, alarmas del controlador y arranque automático por demanda de llenado.
const pozoUnitOf = (groupName: string) => {
  const m = groupName.match(/^Bomba de pozo (\d+)$/i);
  return m ? Number(m[1]) : null;
};

// Nº de unidad de una planta de emergencia: "Planta de Emergencia N - campo". Se mira la
// ETIQUETA, no el grupo, porque el template traía labels sin espacio antes del guion
// ("Planta de Emergencia- Modelo") que `groupOf` manda a "Datos generales". Devuelve 1 para
// el label viejo SIN numerar, así el formato no cambia entre el deploy y la migración que
// renumera (mismo truco que los tableros). null si no es un ítem de planta.
const plantaUnitOf = (label: string) => {
  const m = norm(label).match(/^planta (?:de emergencia|electrica)\s*(\d+)?\s*-/);
  if (!m) return null;
  return m[1] ? Number(m[1]) : 1;
};

// Nº de unidad de un ventilador de presurización: grupo "Ventilador N". null si no aplica.
// La plantilla de presurización de escaleras trae "Ventilador 1..12" sembrados (se extendió
// de 4 a 12 el 29-jul: edificios con más de 4 ventiladores, pregunta de William). Metro View
// tiene 1 por torre; el filtro recorta al nº real de cada edificio (`fanCount`).
const ventiladorUnitOf = (groupName: string) => {
  const m = groupName.match(/^Ventilador (\d+)$/i);
  return m ? Number(m[1]) : null;
};

// Cuántos ventiladores mostrar cuando el edificio TODAVÍA no registró los suyos (fanCount=0
// = "no sabemos", no "no tiene"). Es el default histórico: antes de extender la plantilla a
// 12 se mostraban "todos", y todos eran 4. Se conserva 4 a propósito — si mostráramos las 12
// unidades sembradas, cada edificio sin inventariar arrastraría 372 casillas de ventilador.
const DEFAULT_FAN_UNITS = 4;

// Bombas que la plantilla "Mantenimiento – Bombas" siembra por cada foso pluvial
// (migración 20260729130000_pluvial_4_fosos_4_bombas.sql: 4 fosos × 4 bombas). Es el techo
// de lo que cabe en UN foso; por encima de eso el edificio necesita más fosos para que sus
// bombas tengan dónde registrarse.
const PLUVIAL_BOMBAS_SEMBRADAS_POR_FOSO = 4;

// Alcance del edificio derivado de la precarga: sistemas presentes, nº de BOMBAS reales por
// sistema (excluye paneles, jockeys y generadores) y presencia de cada equipo gatillo.
export type BuildingScope = {
  systems: Set<string>;
  pumpCounts: Map<string, number>;
  // Cada tablero del formulario se gatilla por el panel de SU sistema (feedback William
  // 14-jul): antes bastaba "hay panel" para una sola sección "Tablero"; ahora cada sistema
  // con panel muestra el suyo (principales, reforzador, contra incendios, jockey).
  hasPrincipalesPanel: boolean; // panel del sistema de transferencia (bombas principales)
  hasReforzadorPanel: boolean; // panel del sistema reforzador de presión
  hasBciPanel: boolean; // panel de la bomba principal contra incendios (NFPA, normada)
  hasJockeyPanel: boolean; // panel de la bomba jockey (dentro de contra incendios normado)
  // Los mismos cuatro, contados. Un edificio puede tener MÁS DE UN tablero por sistema y
  // con el booleano solo salía una sección: el segundo panel no tenía dónde registrarse.
  // Elite 400 tiene 4 bombas de transferencia con un panel por par (1-2 y 3-4); Elite 500
  // tiene panel de incendios y de jockey en Azotea Y en Planta Baja — feedback William
  // 7-ago-2026: "el formato me descarta algunos como incendio Planta baja jockey Planta baja".
  principalesPanelCount: number;
  reforzadorPanelCount: number;
  bciPanelCount: number;
  jockeyPanelCount: number;
  hasPluvialPanel: boolean; // panel de control de las bombas sumergibles pluviales
  // Nº de paneles pluviales = nº de FOSOS pluviales. William confirmó (29-jul) que cada foso
  // tiene su propio panel de control (que maneja sus 2-3 bombas). Es lo único que deja saber
  // cuántos fosos hay: el inventario guarda bombas sueltas, no fosos.
  pluvialPanelCount: number;
  // Bombas pluviales agrupadas por UBICACIÓN, en orden alfabético: [2, 2] = dos fosos de dos
  // bombas. Es la única fuente que dice de verdad qué bomba va en qué foso; el nº de paneles
  // solo dice CUÁNTOS fosos hay, y solo si el levantamiento registró uno por foso.
  // Vacío = "no sabemos" (ninguna bomba trae ubicación, o alguna ubicación tiene más bombas
  // de las que la plantilla siembra por foso) → se cae a paneles + capacidad.
  pluvialBombasPorFoso: number[];
  hasSanitarioPanel: boolean; // panel de control de las bombas sumergibles sanitarias
  hasJockey: boolean;
  jockeyCount: number; // nº de bombas jockey (Sótano, Azotea…) para la sección por unidad
  hasFirePump: boolean; // bomba contra incendios NORMADA (NFPA)
  hasFireNoNormada: boolean; // bomba contra incendios NO normada (checklist propio)
  // Nº de bombas contra incendio con motor DIÉSEL, para la sección por unidad
  // "Bomba contra incendio diésel N" (manual Clarke: filtro de aire, banda, mangueras,
  // combustible, baterías…). Las jockey NO cuentan: son eléctricas incluso en un sistema
  // con principal diésel — confirmado por William y visible en la hoja 16845 de Victory
  // Wellness, donde la jockey trae voltajes medidos y la principal los trae tachados.
  //
  // ⚠️ Este contador SOBREVIVE a la cuarentena de inventario sin verificar. Ver la nota
  // en buildBuildingScope.
  dieselFireCount: number;
  hasGenerator: boolean;
  // Nº de plantas de emergencia, para la sección por unidad "Planta de Emergencia N".
  // Aquapoint tiene dos (Área Social y Apartamentos) y con el booleano solo salía una —
  // feedback William 24-sep-2026.
  generatorCount: number;
  // TODAS las bombas contra incendio del edificio (sin jockeys) son diésel. Esconde el
  // bloque "IPM · Sistema de bombas eléctricas" del formato de RED HÚMEDA — ver
  // ipmAplicaAlEdificio. Como `dieselFireCount`, SOBREVIVE a la cuarentena.
  soloIncendioDiesel: boolean;
  // Espejo: TODAS las bombas contra incendio del edificio (sin jockeys) están marcadas
  // eléctricas. Esconde el bloque "IPM · Sistema de bombas diésel". También sobrevive a la
  // cuarentena.
  soloIncendioElectrico: boolean;
  // TODAS las bombas pluviales del edificio están marcadas monofásicas de 110 V
  // (`esBombaPluvial110`). El formato pluvial se reduce a un voltaje, un amperaje, check
  // valve y estado del foso. Si solo algunas están marcadas, sale el formato completo: no hay
  // cómo saber qué casilla del formulario es cuál bomba, y mostrar de más se ignora.
  pluvialMonofasica: boolean;
  // Sistemas (de SISTEMAS_MONOFASICA) con TODAS sus bombas marcadas monofásicas de 110 V.
  // En esos, cada bomba pide un solo voltaje y un solo amperaje. Mismo criterio que la
  // pluvial: mixto = formato completo, porque la "Bomba N" del formulario no está atada a
  // una bomba concreta del inventario.
  sistemasMonofasicos: Set<string>;
  // Ventiladores de presurización de escaleras registrados en el edificio.
  // 0 significa "no sabemos", NO "no tiene" — ver la regla en itemAppliesToBuilding.
  fanCount: number;
};

// Alcance vacío = "no filtrar". Los consumidores lo usan en vez de construirlo a mano,
// así agregar un campo a BuildingScope no obliga a tocar cada call site.
export const EMPTY_SCOPE: BuildingScope = {
  systems: new Set(),
  pumpCounts: new Map(),
  hasPrincipalesPanel: false,
  hasReforzadorPanel: false,
  hasBciPanel: false,
  hasJockeyPanel: false,
  principalesPanelCount: 0,
  reforzadorPanelCount: 0,
  bciPanelCount: 0,
  jockeyPanelCount: 0,
  hasPluvialPanel: false,
  pluvialPanelCount: 0,
  pluvialBombasPorFoso: [],
  hasSanitarioPanel: false,
  hasJockey: false,
  jockeyCount: 0,
  hasFirePump: false,
  hasFireNoNormada: false,
  dieselFireCount: 0,
  hasGenerator: false,
  generatorCount: 0,
  soloIncendioDiesel: false,
  soloIncendioElectrico: false,
  pluvialMonofasica: false,
  sistemasMonofasicos: new Set(),
  fanCount: 0,
};

export const buildBuildingScope = (rows: EquipmentRow[]): BuildingScope => {
  // Mientras el edificio tenga UN equipo sin verificar, no se filtra nada: sale la
  // plantilla completa.
  //
  // Por qué (28-jul-2026): hasta hoy un edificio sin inventario mostraba el formulario
  // entero — el default seguro. Al cargar 97 edificios leídos de las hojas escaneadas,
  // esos formularios pasarían a filtrarse contra un inventario que nadie confirmó, y una
  // bomba que la lectura se comió le BORRARÍA la sección al técnico en campo. Mostrar de
  // más se ignora; mostrar de menos se pierde. El filtro se activa cuando William
  // termina de revisar el edificio.
  //
  // 🔑 EXCEPCIÓN (8-sep-2026): el marcador de bomba diésel SÍ atraviesa la cuarentena.
  //
  // La cuarentena existe porque el inventario entró por lectura automática de hojas y nadie
  // lo revisó. `specs.combustible` no salió de ahí: lo dictó William, el gerente de
  // operaciones, por WhatsApp, y queda con `combustible_fuente` al lado.
  //
  // Sin esta excepción, los 59 edificios con inventario sin verificar tendrían
  // dieselFireCount = 0 y su sección diésel NO saldría — mostrar de MENOS, que es lo que
  // esta misma función declara inaceptable. (Medido: EMPTY_SCOPE no "muestra la plantilla
  // entera" como sugiere la nota de arriba; oculta todo lo que va por conteo o presencia,
  // incluida esta sección. El riesgo aquí es perder la sección, no repetirla.)
  //
  // En sentido contrario no hay riesgo: un edificio sin verificar y sin marca sigue con
  // dieselFireCount = 0 y no ve nada. La excepción solo puede mostrar de más si alguien
  // marcó esa bomba a mano.
  const dieselFireCount = rows.filter(esBombaIncendioDiesel).length;
  const bombasIncendio = rows.filter(
    (r) => isFireSystem(r.system) && classifyEquipment(r) === "bomba"
  );
  const soloIncendioDiesel =
    bombasIncendio.length > 0 && bombasIncendio.every(esBombaIncendioDiesel);
  const soloIncendioElectrico =
    bombasIncendio.length > 0 && bombasIncendio.every(esBombaIncendioElectrica);

  if (rows.some(equipoSinVerificar)) {
    return { ...EMPTY_SCOPE, dieselFireCount, soloIncendioDiesel, soloIncendioElectrico };
  }

  const systems = new Set<string>();
  const pumpCounts = new Map<string, number>();
  let hasPrincipalesPanel = false;
  let hasReforzadorPanel = false;
  let hasBciPanel = false;
  let hasJockeyPanel = false;
  let principalesPanelCount = 0;
  let reforzadorPanelCount = 0;
  let bciPanelCount = 0;
  let jockeyPanelCount = 0;
  let hasPluvialPanel = false;
  let pluvialPanelCount = 0;
  const pluvialPorUbicacion = new Map<string, number>();
  let hasSanitarioPanel = false;
  let hasJockey = false;
  let jockeyCount = 0;
  let hasFirePump = false;
  let hasFireNoNormada = false;
  let hasGenerator = false;
  let generatorCount = 0;
  let fanCount = 0;

  for (const r of rows) {
    if (!r.system) continue;
    systems.add(r.system);

    switch (classifyEquipment(r)) {
      case "panel": {
        // El panel gatilla el tablero de su sistema. Dentro de contra incendios normado
        // hay dos: el de la bomba principal y el de la jockey — se distinguen por el nombre
        // (mismo criterio que classifyEquipment usa para no confundir panel con jockey).
        const nm = norm(r.name ?? "");
        if (r.system === "reforzador_agua_potable") {
          hasReforzadorPanel = true;
          reforzadorPanelCount += 1;
        } else if (r.system === "transferencia_agua_potable") {
          hasPrincipalesPanel = true;
          principalesPanelCount += 1;
        }
        else if (r.system === "contra_incendios") {
          if (/\bjockey\b/.test(nm)) {
            hasJockeyPanel = true;
            jockeyPanelCount += 1;
          } else {
            hasBciPanel = true;
            bciPanelCount += 1;
          }
        }
        // Sumergibles pluvial/sanitario a veces traen su propio panel de control
        // (contactor/térmica, supervisor de voltaje, luces piloto, alternador) —
        // feedback William 15-jul. Gatillan su sección solo si el edificio lo registra.
        else if (r.system === "achique_pluvial") {
          hasPluvialPanel = true;
          pluvialPanelCount += 1;
        }
        else if (r.system === "sanitario") hasSanitarioPanel = true;
        break;
      }
      case "jockey":
        hasJockey = true;
        jockeyCount += 1;
        break;
      case "generador":
        hasGenerator = true;
        generatorCount += 1;
        break;
      case "ventilador":
        fanCount += 1;
        break;
      case "bomba":
        pumpCounts.set(r.system, (pumpCounts.get(r.system) ?? 0) + 1);
        // Las pluviales se agrupan además por ubicación = foso. Sin ubicación caen todas
        // en la misma llave "", que es exactamente lo que significa: no sabemos separarlas.
        if (r.system === "achique_pluvial") {
          const ubi = norm(r.location ?? "");
          pluvialPorUbicacion.set(ubi, (pluvialPorUbicacion.get(ubi) ?? 0) + 1);
        }
        // Normada y no normada tienen secciones de checklist distintas.
        if (r.system === "contra_incendios") hasFirePump = true;
        if (r.system === "contra_incendios_no_normada") hasFireNoNormada = true;
        break;
    }
  }

  // Los fosos, deducidos de las ubicaciones. Se descarta la señal (→ []) cuando:
  //  * ninguna bomba trae ubicación (una sola llave "" = un montón indistinguible), o
  //  * algún foso tiene más bombas de las que la plantilla siembra por foso — ahí agrupar
  //    ESCONDERÍA bombas, y la red de capacidad (abrir más fosos) las salva mejor.
  const ubicaciones = [...pluvialPorUbicacion.entries()].sort(([a], [b]) => a.localeCompare(b));
  const hayUbicacionReal = ubicaciones.some(([u]) => u !== "");
  const conteos = ubicaciones.map(([, n]) => n);
  const pluvialBombasPorFoso =
    hayUbicacionReal && conteos.every((n) => n <= PLUVIAL_BOMBAS_SEMBRADAS_POR_FOSO)
      ? conteos
      : [];

  const sistemasMonofasicos = new Set<string>();
  for (const sys of SISTEMAS_MONOFASICA) {
    const bombas = rows.filter((r) => r.system === sys && classifyEquipment(r) === "bomba");
    if (bombas.length > 0 && bombas.every(esBombaMonofasica110)) sistemasMonofasicos.add(sys);
  }
  const pluvialMonofasica = sistemasMonofasicos.has("achique_pluvial");

  return {
    systems,
    pumpCounts,
    hasPrincipalesPanel,
    hasReforzadorPanel,
    hasBciPanel,
    hasJockeyPanel,
    principalesPanelCount,
    reforzadorPanelCount,
    bciPanelCount,
    jockeyPanelCount,
    hasPluvialPanel,
    pluvialPanelCount,
    pluvialBombasPorFoso,
    hasSanitarioPanel,
    hasJockey,
    jockeyCount,
    hasFirePump,
    hasFireNoNormada,
    dieselFireCount,
    hasGenerator,
    generatorCount,
    soloIncendioDiesel,
    soloIncendioElectrico,
    pluvialMonofasica,
    sistemasMonofasicos,
    fanCount,
  };
};

// Sistema al que pertenece el ítem de una BOMBA, para la regla de monofásicas. null si el
// ítem no es de transferencia, reforzadora o sumergible.
const sistemaDelItem = (label: string): string | null => {
  const g = norm(groupOf(label));
  if (g === "bombas principales") return "transferencia_agua_potable";
  if (reforzadoraUnitOf(groupOf(label)) !== null) return "reforzador_agua_potable";
  if (g === "bombas sumergibles") return SUBMERSIBLE_SUBTYPE_TO_SYSTEM_NORM[norm(subtypeOf(label))] ?? null;
  return null;
};

// Último segmento del label: el campo ("Voltaje L2-L3 (V)").
const campoDe = (label: string) => {
  const parts = label.split(" - ");
  return parts[parts.length - 1].trim();
};

// ¿Es una línea de fase (L2-L3 / L1-L3) de una bomba que el inventario marca monofásica?
const lineaDeFaseSobrante = (label: string, scope: BuildingScope): boolean => {
  const sys = sistemaDelItem(label);
  if (!sys || !scope.sistemasMonofasicos.has(sys)) return false;
  return /^(voltaje|amperaje) l(2-l3|1-l3)( \((v|a)\))?$/.test(norm(campoDe(label)));
};

// Lo que SÍ se le pide a una pluvial monofásica de 110 V (ver `esBombaPluvial110`): por
// bomba, un voltaje y un amperaje (los ítems L1-L2, como en el foso del elevador) y el check
// valve; por foso, el estado del foso. Fuera: L2-L3, L1-L3, contactor, térmica, sensores de
// nivel y desborde, y el panel de control (van directo al tomacorriente).
// `parts` es el label partido por " - ": [Bombas sumergibles, Sistema pluvial, Pluvial N, …].
const campoDePluvial110 = (parts: string[]): boolean => {
  const resto = norm(parts.slice(3).join(" - "));
  if (resto === "estado del foso") return true;
  return /^bomba \d+ - (voltaje l1-l2|amperaje l1-l2|check valve)\b/.test(resto);
};

// Grupos que dependen de que el edificio TENGA ese equipo, no de que tenga el sistema.
// Un edificio con bomba contra incendios no normada (sin panel, sin jockey) ya no arrastra
// las secciones de Tablero ni de Jockey. — pregunta de William, 10-jul.
// Los cuatro tableros (principales, reforzador, contra incendios y jockey) YA NO viven acá:
// pasaron a por-unidad el 7-ago-2026 y se resuelven por conteo en `itemAppliesToBuilding`,
// antes de llegar a este mapa. Lo que queda son los grupos que siguen siendo de presencia.
const GROUP_TO_REQUIREMENT: Record<string, (s: BuildingScope) => boolean> = {
  "Panel pluvial": (s) => s.hasPluvialPanel,
  "Panel sanitario": (s) => s.hasSanitarioPanel,
  "Bomba Jockey": (s) => s.hasJockey,
  "Bomba contra incendio": (s) => s.hasFirePump,
  "Bomba contra incendio (no normada)": (s) => s.hasFireNoNormada,
  "Planta electrica": (s) => s.hasGenerator,
};

// Versión normalizada del mapa de requisitos. El template de prod trae el MISMO grupo
// con dos grafías ("Planta electrica" y "Planta eléctrica"); sin normalizar, la acentuada
// no casaba y la sección se mostraba siempre. Se busca por `norm(group)`.
const GROUP_TO_REQUIREMENT_NORM: Record<
  string,
  (s: BuildingScope) => boolean
> = Object.fromEntries(
  Object.entries(GROUP_TO_REQUIREMENT).map(([k, v]) => [norm(k), v])
);

// ¿Este ítem aplica al edificio? Combina conteo por unidad (principales/reforzadoras),
// filtro por subtipo (sumergibles) y presencia del equipo (resto). Debe usarse igual en el
// render, el guardado y el PDF para que no se desincronicen.
export const itemAppliesToBuilding = (label: string, scope: BuildingScope) => {
  // Bomba monofásica de 110 V (transferencia, reforzadora, sanitario o pluvial): una sola
  // línea de voltaje y de amperaje. Ver SISTEMAS_MONOFASICA.
  if (lineaDeFaseSobrante(label, scope)) return false;

  const group = groupOf(label);
  const groupNorm = norm(group);

  // Principales: una "Bomba N" por cada bomba de transferencia. Sin bombas → grupo oculto.
  if (groupNorm === "bombas principales") {
    const count = scope.pumpCounts.get("transferencia_agua_potable") ?? 0;
    if (count === 0) return false;
    const unit = principalUnitOf(label);
    return unit === null ? true : unit <= count;
  }

  // Reforzadoras: un grupo por unidad; se muestran solo hasta el nº de bombas reforzadoras.
  const refUnit = reforzadoraUnitOf(group);
  if (refUnit !== null) {
    const count = scope.pumpCounts.get("reforzador_agua_potable") ?? 0;
    return refUnit <= count;
  }

  // Bombas contra incendio DIÉSEL: una sección por cada bomba diésel del edificio, con los
  // ítems del manual Clarke. Va ANTES del bloque de incendio normado a propósito: el regex
  // de aquel es anclado (`^Bomba contra incendio (\d+)$`) y no casaría "…diésel 1", pero
  // dejarlo primero hace explícita la precedencia y evita que un cambio futuro los cruce.
  const dieselUnit = dieselFireUnitOf(group);
  if (dieselUnit !== null) {
    return dieselUnit <= scope.dieselFireCount;
  }

  // Bombas contra incendio normadas: igual que reforzadoras, una "Bomba contra incendio N"
  // por cada bomba normada del edificio. Los jockeys NO cuentan (classifyEquipment los saca
  // a "jockey", nunca entran en pumpCounts), así que el conteo son las bombas principales de
  // incendio (Sótano 4 + Azotea = 2 en Colores). El label viejo sin numerar cae abajo, en el
  // mapa por presencia (hasFirePump), hasta que la migración lo renumere a "... 1".
  const fireUnit = fireUnitOf(group);
  if (fireUnit !== null) {
    const count = scope.pumpCounts.get("contra_incendios") ?? 0;
    return fireUnit <= count;
  }

  // Bombas jockey por unidad: una "Bomba Jockey N" por cada jockey del edificio (Sótano 4 +
  // Azotea = 2 en Colores). Se cuenta aparte de las bombas (classifyEquipment las saca a
  // "jockey"), en scope.jockeyCount.
  const jockeyUnit = jockeyUnitOf(group);
  if (jockeyUnit !== null) {
    return jockeyUnit <= scope.jockeyCount;
  }

  // Tableros por unidad. Un edificio con dos paneles del mismo sistema recibe dos
  // secciones; con uno, una. "Tablero reforzador" va primero: si se probara "Tablero"
  // antes, su regex se comería el prefijo del otro y el reforzador nunca casaría.
  const tableros: Array<[string, number]> = [
    ["Tablero reforzador", scope.reforzadorPanelCount],
    ["Tablero", scope.principalesPanelCount],
    ["Panel contra incendios", scope.bciPanelCount],
    ["Panel jockey", scope.jockeyPanelCount],
  ];
  for (const [base, count] of tableros) {
    const unit = panelUnitOf(group, base);
    if (unit !== null) return unit <= count;
  }

  // Bombas de riego: una sección por unidad, recortada al nº de bombas de riego del edificio.
  const riegoUnit = riegoUnitOf(group);
  if (riegoUnit !== null) return riegoUnit <= (scope.pumpCounts.get("riego") ?? 0);

  // Bombas de piscina: una sección por unidad, recortada al nº de bombas de piscina.
  const piscinaUnit = piscinaUnitOf(group);
  if (piscinaUnit !== null) return piscinaUnit <= (scope.pumpCounts.get("piscina") ?? 0);

  // Bombas de pozo: una sección por unidad, recortada al nº de bombas de pozo.
  const pozoUnit = pozoUnitOf(group);
  if (pozoUnit !== null) return pozoUnit <= (scope.pumpCounts.get("pozo") ?? 0);

  // Ventiladores de presurización: un grupo por unidad, como las reforzadoras, PERO con
  // una regla asimétrica a propósito.
  //
  // Los ventiladores se empezaron a modelar como equipo el 27-jul; hasta entonces NINGÚN
  // edificio los tenía registrados. Si aplicáramos la regla normal (`unit <= count`), un
  // edificio con bombas cargadas pero sin ventiladores daría count=0 y escondería los 4
  // → el técnico no podría registrar ni el ventilador que sí existe. Eso es peor que el
  // problema original (a Metro View le salen 4 cuando tiene 1).
  //
  // Por eso: filtramos SOLO con evidencia positiva. fanCount === 0 significa "todavía no
  // sabemos", no "no tiene" → se muestra el default histórico (DEFAULT_FAN_UNITS = 4).
  // Antes se devolvía `true` (mostrar TODAS), pero al extender la plantilla de 4 a 12 (29-jul)
  // "todas" pasaría a ser 12 y cada edificio sin inventariar cargaría 12 ventiladores. Cuando
  // el edificio registre sus ventiladores, salen exactamente los que tiene, hasta 12.
  const fanUnit = ventiladorUnitOf(group);
  if (fanUnit !== null) {
    const cap = scope.fanCount === 0 ? DEFAULT_FAN_UNITS : scope.fanCount;
    return fanUnit <= cap;
  }

  // Sumergibles: solo los subtipos cuyo sistema esté presente, y dentro de cada subtipo,
  // solo tantas unidades como bombas tenga el edificio. El 3er segmento es la unidad
  // ("Sistema pluvial - Pluvial 2 - ...", "Foso elevador - Bomba 1 - ..."). Si no trae
  // número (ej. "Sanitario", "Estado del foso") → ítem compartido, se muestra igual.
  if (groupNorm === "bombas sumergibles") {
    const sys = SUBMERSIBLE_SUBTYPE_TO_SYSTEM_NORM[norm(subtypeOf(label))];
    if (!sys) return true;
    if (!scope.systems.has(sys)) return false;
    const parts = label.split(" - ");

    // Pluvial: modelo de dos niveles foso→bomba (29-jul, feedback William, Colores de Bella
    // Vista). El label es "… - Sistema pluvial - Pluvial N (foso) - Bomba M - campo". El nº de
    // fosos = nº de paneles pluviales (1 panel por foso). Antes se comparaba el índice de FOSO
    // contra el conteo de BOMBAS, así que 2 bombas mostraban 2 fosos (el bug que reportó).
    if (sys === "achique_pluvial") {
      const bombaCount = scope.pumpCounts.get("achique_pluvial") ?? 0;
      const porFoso = scope.pluvialBombasPorFoso;
      // Nº de fosos. Cuatro fuentes, se toma la MAYOR (nunca esconder equipo real):
      //  1. Las UBICACIONES distintas de las bombas ("Cuarto de bombas", "Estacionamientos").
      //     Es la única que dice qué bomba va en qué foso — las demás solo cuentan fosos.
      //  2. Los paneles pluviales inventariados (1 panel por foso — regla de William 29-jul),
      //     que sigue siendo el respaldo cuando nadie llenó la ubicación.
      //  3. La CAPACIDAD: el template solo siembra 4 bombas por foso, así que un edificio con
      //     más bombas que eso necesita más fosos aunque el levantamiento traiga un solo panel.
      //     Es lo que pasó en GREENWOOD PLAZA (21-ago-2026): 6 bombas pluviales cargadas y un
      //     único "Panel de Control de Bombas Sumergibles" (sin sistema asignado) → fosoCount
      //     valía 1 y salían 4 de 6. Las 2 que faltaban no tenían dónde ir.
      //  4. Si hay bombas, hay al menos 1 foso.
      const fosoCount = Math.max(
        porFoso.length,
        scope.pluvialPanelCount,
        Math.ceil(bombaCount / PLUVIAL_BOMBAS_SEMBRADAS_POR_FOSO),
        bombaCount > 0 ? 1 : 0
      );
      const foso = Number((parts[2] ?? "").trim().match(/(\d+)$/)?.[1] ?? NaN);
      if (Number.isNaN(foso)) return true;
      if (foso > fosoCount) return false; // foso gate
      if (scope.pluvialMonofasica && !campoDePluvial110(parts)) return false;
      const bombaMatch = (parts[3] ?? "").trim().match(/^Bomba (\d+)$/i);
      if (!bombaMatch) return true; // "Estado del foso" / "Panel de control" → nivel foso
      const bomba = Number(bombaMatch[1]);

      // Cuántas bombas caben en ESTE foso, en orden de qué tan buena es la evidencia:
      //  a. Ubicación: cada foso muestra exactamente las bombas que están ahí. Greenwood son
      //     2 en el cuarto de bombas y 2 en estacionamientos → Foso 1 y Foso 2 con 2 c/u.
      //     Solo se usa si las ubicaciones explican TODOS los fosos que se van a mostrar; si
      //     los paneles o la capacidad piden más, no sabemos qué va en los de más.
      //  b. Reparto parejo, cuando el total divide exacto entre los fosos (6 en 3 fosos = 2).
      //  c. Ni idea (3 bombas en 2 fosos → ¿2+1 o 1+2?): salen todos los slots sembrados y el
      //     técnico deja en blanco el que sobre. Mostrar de más se ignora, de menos se PIERDE.
      if (porFoso.length === fosoCount) return bomba <= porFoso[foso - 1];
      if (bombaCount % fosoCount === 0) return bomba <= bombaCount / fosoCount;
      return true;
    }

    // Sanitario y freático traen una capa de más: "Sistema sanitario - Sanitario - Bomba 2 - …".
    // Ahí el nº de bomba viene en el 4º segmento, no en el 3º. Antes solo se miraba el 3º
    // ("Sanitario", sin número), se tomaba como ítem compartido y salían las 2 bombas aunque el
    // edificio tuviera una (William, ICON, 11-nov-2026).
    const unitMatch =
      (parts[2] ?? "").trim().match(/(\d+)$/) ??
      (parts[3] ?? "").trim().match(/^Bomba (\d+)$/i);
    if (!unitMatch) return true;
    return Number(unitMatch[1]) <= (scope.pumpCounts.get(sys) ?? 0);
  }

  // Resto: gatillado por equipo → presencia real; general/administrativo → siempre.
  // La plantilla de prod llama al grupo "Planta de Emergencia"; el mapa solo conocía
  // "Planta electrica", así que NINGÚN edificio casaba y la sección de planta se colaba
  // en todos los formularios — la vio William el 28-jul al asignar un mantenimiento en
  // PH. NUOVO RESIDENCES, que no tiene planta. Se matchea por PREFIJO para cubrir las dos
  // grafías y los labels mal formados del template ("Planta de Emergencia- Modelo", sin
  // espacio antes del guion, que `groupOf` parte como un grupo distinto).
  // Se mira la ETIQUETA completa, no el grupo: tres ítems del template vienen como
  // "Planta de Emergencia- Modelo" (sin espacio antes del guion), y `groupOf` los manda a
  // "Datos generales", donde ningún requisito los alcanzaba.
  //
  // Desde el 24-sep-2026 es POR UNIDAD: una "Planta de Emergencia N" por cada planta del
  // edificio (Aquapoint: Área Social + Apartamentos). El label viejo sin numerar cuenta como 1.
  const plantaUnit = plantaUnitOf(label);
  if (plantaUnit !== null) {
    return plantaUnit <= scope.generatorCount;
  }

  const requirement = GROUP_TO_REQUIREMENT_NORM[groupNorm];
  return requirement ? requirement(scope) : true;
};

// ── Formato de RED HÚMEDA / IPM (plantillas fire) ──────────────────────────────
// Esas plantillas NO se recortan por inventario (decisión 15-jul: sus bloques siempre
// salen). Única excepción, pedida por William el 24-sep-2026 con video desde P.H. VIVA
// PLAZA: *"esta no va"* señalando "IPM · Sistema de bombas eléctricas" en un edificio
// cuya bomba contra incendio es diésel.
//
// Se esconde el bloque ELÉCTRICO solo con evidencia positiva: todas las bombas contra
// incendio del edificio marcadas diésel. El bloque DIÉSEL se esconde con el mismo criterio
// en espejo (29-sep-2026, caso Luna): todas marcadas eléctricas (`combustible=electrico`).
// Nunca se esconde por AUSENCIA de marca: la lista de diésel la dictó William y no está
// completa (Gran Plaza llegó después, 23-sep); esconderlo así borraría una sección que el
// edificio sí tiene.
export const ipmAplicaAlEdificio = (label: string, scope: BuildingScope) => {
  const grupo = norm(groupOf(label));
  if (/^ipm\s*·\s*sistema de bombas electricas$/.test(grupo)) {
    return !scope.soloIncendioDiesel;
  }
  if (/^ipm\s*·\s*sistema de bombas diesel$/.test(grupo)) {
    return !scope.soloIncendioElectrico;
  }
  return true;
};

// Punto único para decidir si un ítem sale según el inventario del edificio:
// - plantilla de bombas / presurización con inventario → filtro completo por unidad;
// - cualquier otra plantilla → solo la excepción de IPM de arriba.
// Lo usan el formulario, el guardado, el informe, el PDF y la vista previa del formato.
export const itemAplicaPorInventario = (
  label: string,
  scope: BuildingScope,
  filtroCompleto: boolean
) =>
  !itemRetirado(label) &&
  (filtroCompleto
    ? itemAppliesToBuilding(label, scope)
    : ipmAplicaAlEdificio(label, scope));

// Ítems RETIRADOS del formato: ya no se piden ni salen en el PDF, pero se quedan en la
// plantilla porque tienen respuestas históricas (borrarlos arrastra `visit_responses` por
// ON DELETE CASCADE).
//
// Bombas del foso del elevador, William 25-sep-2026: *"hay que eliminar todas las líneas de
// voltaje y amperaje y sólo dejar una sola… ya que son dos datos por bomba solamente al ser
// directo del tomacorriente"*. Son monofásicas: queda el ítem L1-L2 (renombrado a "Voltaje
// (V)" / "Amperaje (A)" por la migración 20260925190000) y se retiran L2-L3 y L1-L3.
export const itemRetirado = (label: string) =>
  /^bombas sumergibles - foso elevador - bomba \d+ - (voltaje|amperaje) l(2-l3|1-l3)\b/.test(
    norm(label)
  );

// Nombre del campo como se MUESTRA, según el inventario. En una bomba monofásica de 110 V
// (`scope.sistemasMonofasicos`) no hay L1-L2: hay un solo voltaje y un solo amperaje, así que
// "Voltaje L1-L2 (V)" se lee "Voltaje (V)" y "Voltaje L1-L2" se lee "Voltaje", igual que en el
// foso del elevador. Solo cambia el último segmento: el grupo y la unidad quedan intactos para
// agrupar. Lo usan el formulario del técnico, el informe, el PDF y la vista previa del formato.
export const etiquetaSegunInventario = (label: string, scope: BuildingScope): string => {
  const sys = sistemaDelItem(label);
  if (!sys || !scope.sistemasMonofasicos.has(sys)) return label;
  return label.replace(/ - (Voltaje|Amperaje) L1-L2( \((?:V|A)\))?$/i, " - $1$2");
};
