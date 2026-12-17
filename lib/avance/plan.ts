// «Avance del mes» (12-dic-2026, pedido del señor Ulloa vía William): cuántos mantenimientos
// tocan, cuántos van, cuántos faltan, si se va al día, y el calendario por día. El plan vive en
// `plan_mantenimiento` (cargado del Excel de control de William). Funciones puras, sin imports.

export type PlanFila = {
  building_id: string;
  building_name: string;
  activo: boolean;
  frecuencia: string;
  meses: number[] | null;
  dia: number | null;
  tecnico: string | null;
};

export type VisitaMes = {
  building_id: string | null;
  status: string;
  scheduled_for: string;
};

export type Estado = "hecho" | "en_curso" | "atrasado" | "pendiente" | "no_se_hizo";

export type Programado = PlanFila & {
  diaDelMes: number;
  estado: Estado;
  /** Día (AAAA-MM-DD) de la primera visita completada del mes (o del registro en papel). */
  hechoEl: string | null;
  /** Hecho solo en papel: no hay visita completada en la app ese mes. */
  enPapel: boolean;
};

/** Mantenimiento hecho en hoja de papel que el gerente marcó en el Avance (17-dic-2026). */
export type EnPapel = { building_id: string; fecha: string };

export function tocaEnMes(p: Pick<PlanFila, "activo" | "meses">, mesNumero: number): boolean {
  return p.activo && (p.meses === null || p.meses.length === 0 || p.meses.includes(mesNumero));
}

function ultimoDia(mes: string): number {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
}

/**
 * Cruza el plan con las visitas del mes. `hoy` (AAAA-MM-DD) decide qué va atrasado: en un mes
 * pasado lo que no se hizo es «no se hizo»; en el mes en curso, «atrasado» si su día ya pasó;
 * en uno futuro todo está pendiente. Un edificio sin día se programa al último del mes.
 * Lo marcado en papel cuenta como hecho, igual que una visita completada.
 */
export function programarMes(
  plan: PlanFila[],
  visitas: VisitaMes[],
  mes: string,
  hoy: string,
  papel: EnPapel[] = []
): Programado[] {
  const mesNumero = Number(mes.slice(5, 7));
  const fin = ultimoDia(mes);
  const hechoEl = new Map<string, string>();
  const enCurso = new Set<string>();
  const marcar = (id: string, dia: string) => {
    const previo = hechoEl.get(id);
    if (!previo || dia < previo) hechoEl.set(id, dia);
  };
  const enApp = new Set<string>();
  for (const v of visitas) {
    if (!v.building_id || v.scheduled_for.slice(0, 7) !== mes) continue;
    if (v.status === "completed") {
      marcar(v.building_id, v.scheduled_for);
      enApp.add(v.building_id);
    } else if (v.status === "in_progress") {
      enCurso.add(v.building_id);
    }
  }
  for (const p of papel) {
    if (p.fecha.slice(0, 7) === mes) marcar(p.building_id, p.fecha);
  }
  const mesDeHoy = hoy.slice(0, 7);
  const diaDeHoy = Number(hoy.slice(8, 10));
  return plan
    .filter((p) => tocaEnMes(p, mesNumero))
    .map((p) => {
      const diaDelMes = Math.min(p.dia ?? fin, fin);
      const hecho = hechoEl.get(p.building_id) ?? null;
      let estado: Estado;
      if (hecho) estado = "hecho";
      else if (enCurso.has(p.building_id)) estado = "en_curso";
      else if (mes < mesDeHoy) estado = "no_se_hizo";
      else if (mes === mesDeHoy && diaDelMes < diaDeHoy) estado = "atrasado";
      else estado = "pendiente";
      return { ...p, diaDelMes, estado, hechoEl: hecho, enPapel: hecho !== null && !enApp.has(p.building_id) };
    })
    .sort((a, b) => a.diaDelMes - b.diaDelMes || a.building_name.localeCompare(b.building_name, "es"));
}

export type Avance = {
  tocan: number;
  hechos: number;
  faltan: number;
  porcentaje: number;
  /** Los que, por su día, ya deberían estar hechos a hoy (todos, en un mes pasado). */
  deberianIr: number;
  /** De los que ya tocaban a hoy, cuántos faltan (en un mes pasado: los que no se hicieron). */
  atrasados: number;
  /** Hechos antes de su día (solo en el mes en curso). */
  adelantados: number;
  enCurso: number;
};

export function resumirAvance(programados: Programado[], mes: string, hoy: string): Avance {
  const tocan = programados.length;
  const hechos = programados.filter((p) => p.estado === "hecho").length;
  const mesDeHoy = hoy.slice(0, 7);
  const diaDeHoy = Number(hoy.slice(8, 10));
  const deberianIr =
    mes < mesDeHoy ? tocan : mes > mesDeHoy ? 0 : programados.filter((p) => p.diaDelMes < diaDeHoy).length;
  return {
    tocan,
    hechos,
    faltan: tocan - hechos,
    porcentaje: tocan ? Math.round((hechos / tocan) * 100) : 0,
    deberianIr,
    atrasados: programados.filter((p) => p.estado === "atrasado" || p.estado === "no_se_hizo").length,
    adelantados:
      mes === mesDeHoy ? programados.filter((p) => p.estado === "hecho" && p.diaDelMes >= diaDeHoy).length : 0,
    enCurso: programados.filter((p) => p.estado === "en_curso").length,
  };
}

export type PorTecnico = { tecnico: string; tocan: number; hechos: number; atrasados: number };

/** Avance por el técnico que el plan le asigna a cada edificio (nombre del Excel de William). */
export function avancePorTecnico(programados: Programado[]): PorTecnico[] {
  const m = new Map<string, PorTecnico>();
  for (const p of programados) {
    const t = p.tecnico?.trim() || "Sin asignar";
    const fila = m.get(t) ?? { tecnico: t, tocan: 0, hechos: 0, atrasados: 0 };
    fila.tocan += 1;
    if (p.estado === "hecho") fila.hechos += 1;
    if (p.estado === "atrasado" || p.estado === "no_se_hizo") fila.atrasados += 1;
    m.set(t, fila);
  }
  return Array.from(m.values()).sort((a, b) => b.tocan - a.tocan);
}

/** Agrupa por día del mes, en orden: es la «secuencia» de William. */
export function calendario(programados: Programado[]): Array<{ dia: number; edificios: Programado[] }> {
  const m = new Map<number, Programado[]>();
  for (const p of programados) m.set(p.diaDelMes, [...(m.get(p.diaDelMes) ?? []), p]);
  return Array.from(m, ([dia, edificios]) => ({ dia, edificios })).sort((a, b) => a.dia - b.dia);
}

/** Edificios con mantenimiento completado en el mes que no estaban en el plan de ese mes. */
export function fueraDelPlan(programados: Programado[], visitas: VisitaMes[], mes: string): string[] {
  const enPlan = new Set(programados.map((p) => p.building_id));
  const ids = new Set<string>();
  for (const v of visitas) {
    if (v.status === "completed" && v.building_id && v.scheduled_for.slice(0, 7) === mes && !enPlan.has(v.building_id)) {
      ids.add(v.building_id);
    }
  }
  return Array.from(ids);
}
