// «Equipo del mes»: lo que hizo cada técnico en un mes, para el gerente de mantenimiento
// (12-dic-2026). Funciones puras, sin imports, para probarlas sin base como el resto de lib/.
//
// El tiempo se mide por DÍA, no por visita: los técnicos abren varias visitas a la vez
// (en dic-2026, 41 de 91 completadas se cruzan con otra del mismo técnico: Edgar abrió 3
// entre 9:19 y 9:51 y las cerró juntas a la 1:52). Por visita, eso infla el tiempo.

export type VisitaEquipo = {
  id: string;
  status: string;
  scheduled_for: string;
  started_at: string | null;
  completed_at: string | null;
  completed_by: string | null;
  assigned_tech_user_id: string | null;
  assigned_crew_id: string | null;
  cancel_reason: string | null;
  template_name: string | null;
};

/** Visitas abiertas más de esto (se quedaron iniciadas de un día para otro) no cuentan para el tiempo. */
export const MAX_MINUTOS_EN_SITIO = 12 * 60;

export function tipoDeSistema(templateName: string | null | undefined): string {
  const n = (templateName ?? "").toLowerCase();
  if (n.includes("bomba")) return "Bombas";
  if (n.includes("incendio") || n.includes("rociador") || n.includes("red h")) return "Incendio";
  if (n.includes("presuriz")) return "Presurización";
  return "Otros";
}

/** Primer y último día (AAAA-MM-DD) de un mes AAAA-MM. null si el mes no es válido. */
export function rangoDelMes(mes: string | null | undefined): { desde: string; hasta: string } | null {
  if (!mes || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return null;
  const [a, m] = mes.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimo).padStart(2, "0")}` };
}

export function mesVecino(mes: string, delta: number): string {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function minutosEnSitio(inicio: string | null, fin: string | null): number | null {
  if (!inicio || !fin) return null;
  const min = (Date.parse(fin) - Date.parse(inicio)) / 60_000;
  if (!Number.isFinite(min) || min <= 0 || min > MAX_MINUTOS_EN_SITIO) return null;
  return min;
}

export function mediana(valores: number[]): number | null {
  if (valores.length === 0) return null;
  const s = [...valores].sort((a, b) => a - b);
  const mitad = Math.floor(s.length / 2);
  return s.length % 2 ? s[mitad] : (s[mitad - 1] + s[mitad]) / 2;
}

export type TipoResumen = { tipo: string; visitas: number };

export type TecnicoResumen = {
  userId: string;
  completadas: number;
  dias: number;
  porTipo: TipoResumen[];
  /** Mediana de minutos en sitio por día trabajado (null si ningún día tiene horas válidas). */
  minutosPorDia: number | null;
  abiertas: number;
};

function resumirTipos(visitas: VisitaEquipo[]): TipoResumen[] {
  const grupos = new Map<string, number>();
  for (const v of visitas) {
    const t = tipoDeSistema(v.template_name);
    grupos.set(t, (grupos.get(t) ?? 0) + 1);
  }
  return Array.from(grupos, ([tipo, visitas]) => ({ tipo, visitas })).sort(
    (a, b) => b.visitas - a.visitas
  );
}

/**
 * Minutos en sitio de UN técnico, por día: une los intervalos Iniciar→Completar de sus visitas
 * de ese día, para que las horas que se cruzan cuenten una sola vez. Los intervalos sin sentido
 * (ver minutosEnSitio) se ignoran; un día sin ninguno válido no aparece.
 */
export function minutosPorDia(visitas: VisitaEquipo[]): Map<string, number> {
  const porDia = new Map<string, Array<[number, number]>>();
  for (const v of visitas) {
    if (minutosEnSitio(v.started_at, v.completed_at) === null) continue;
    const tramo: [number, number] = [Date.parse(v.started_at!), Date.parse(v.completed_at!)];
    porDia.set(v.scheduled_for, [...(porDia.get(v.scheduled_for) ?? []), tramo]);
  }
  const out = new Map<string, number>();
  for (const [dia, tramos] of porDia) {
    tramos.sort((a, b) => a[0] - b[0]);
    let total = 0;
    let [ini, fin] = tramos[0];
    for (const [a, b] of tramos.slice(1)) {
      if (a <= fin) fin = Math.max(fin, b);
      else {
        total += fin - ini;
        [ini, fin] = [a, b];
      }
    }
    total += fin - ini;
    out.set(dia, total / 60_000);
  }
  return out;
}

/**
 * Por técnico: las completadas cuentan para quien la cerró (`completed_by`); las abiertas, para
 * quien la tiene asignada. Ordenado por completadas, de más a menos.
 */
export function resumirPorTecnico(visitas: VisitaEquipo[]): TecnicoResumen[] {
  const completadas = new Map<string, VisitaEquipo[]>();
  const abiertas = new Map<string, number>();
  for (const v of visitas) {
    if (v.status === "completed" && v.completed_by) {
      completadas.set(v.completed_by, [...(completadas.get(v.completed_by) ?? []), v]);
    } else if (v.status === "in_progress" && v.assigned_tech_user_id) {
      abiertas.set(v.assigned_tech_user_id, (abiertas.get(v.assigned_tech_user_id) ?? 0) + 1);
    }
  }
  const ids = new Set([...completadas.keys(), ...abiertas.keys()]);
  return Array.from(ids, (userId) => {
    const vs = completadas.get(userId) ?? [];
    return {
      userId,
      completadas: vs.length,
      dias: new Set(vs.map((v) => v.scheduled_for)).size,
      porTipo: resumirTipos(vs),
      minutosPorDia: mediana(Array.from(minutosPorDia(vs).values())),
      abiertas: abiertas.get(userId) ?? 0,
    };
  }).sort((a, b) => b.completadas - a.completadas || b.abiertas - a.abiertas);
}

/** Referencia del equipo: mediana de minutos en sitio de todos los días-técnico del mes. */
export function referenciaMinutosPorDia(visitas: VisitaEquipo[]): number | null {
  const porTecnico = new Map<string, VisitaEquipo[]>();
  for (const v of visitas) {
    if (v.status !== "completed" || !v.completed_by) continue;
    porTecnico.set(v.completed_by, [...(porTecnico.get(v.completed_by) ?? []), v]);
  }
  return mediana(
    Array.from(porTecnico.values()).flatMap((vs) => Array.from(minutosPorDia(vs).values()))
  );
}

export const MOTIVO_SIN_ABRIR = "Nadie la abrió (se descartó sola a las 6 p. m.)";

/** Agrupa motivos que solo cambian en mayúsculas, espacios o puntuación. */
export function motivoAgrupado(motivo: string | null | undefined): string {
  const limpio = (motivo ?? "").trim();
  if (!limpio) return "Sin motivo";
  if (limpio.toLowerCase().startsWith("descartada sola a las 6")) return MOTIVO_SIN_ABRIR;
  if (limpio.toLowerCase().startsWith("cancelada en bloque")) return "Vencida sin datos (cancelada en bloque)";
  const base = limpio.replace(/\s+/g, " ").replace(/\s*([,.;:])\s*/g, "$1 ").replace(/[\s,.;:]+$/, "");
  return base.charAt(0).toUpperCase() + base.slice(1).toLowerCase();
}

export type GrupoCaidas = { motivo: string; visitas: VisitaEquipo[] };

/** Las canceladas del mes, agrupadas por motivo, de más a menos. */
export function agruparCaidas(visitas: VisitaEquipo[]): GrupoCaidas[] {
  const grupos = new Map<string, VisitaEquipo[]>();
  for (const v of visitas) {
    if (v.status !== "cancelled") continue;
    const m = motivoAgrupado(v.cancel_reason);
    grupos.set(m, [...(grupos.get(m) ?? []), v]);
  }
  return Array.from(grupos, ([motivo, vs]) => ({
    motivo,
    visitas: vs.sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for)),
  })).sort((a, b) => b.visitas.length - a.visitas.length);
}
