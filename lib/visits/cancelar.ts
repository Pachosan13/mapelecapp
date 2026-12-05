// Cuándo se puede cancelar una visita.
//
// Decisión pura, separada de la acción de servidor para probarla sin base de datos.
// Una visita se cancela solo si NADIE ha trabajado en ella: planeada, o iniciada pero sin una
// sola respuesta ni foto. Si el técnico ya dejó datos, cancelarla los dejaría huérfanos
// (y el informe saldría a medias), así que se rechaza y se explica por qué.

export type DecisionCancelar = { ok: true } | { ok: false; motivo: string };

export const MOTIVO_MAX = 200;

export function decidirCancelacion(params: {
  status: string | null | undefined;
  respuestas: number;
  fotos: number;
}): DecisionCancelar {
  const { status, respuestas, fotos } = params;

  if (status === "cancelled") {
    return { ok: false, motivo: "Esta visita ya está cancelada." };
  }
  if (status === "completed") {
    return { ok: false, motivo: "Esta visita ya está completada; su informe no se puede cancelar." };
  }
  if (status !== "planned" && status !== "in_progress") {
    return { ok: false, motivo: "Esta visita no se puede cancelar en su estado actual." };
  }
  if (respuestas > 0 || fotos > 0) {
    return {
      ok: false,
      motivo: `El técnico ya cargó datos en esta visita (${respuestas} respuestas, ${fotos} fotos). Cancelarla los dejaría sin visita.`,
    };
  }
  return { ok: true };
}

export const MOTIVO_VENCIDAS = "Cancelada en bloque: vencida y sin datos";

/**
 * Cuáles visitas se cancelan con el botón «Cancelar vencidas sin datos» (William, 4-dic-2026:
 * «hay un pocotón de los viejos»). Solo las de un día ANTERIOR a hoy y que pasen
 * `decidirCancelacion`: sin una respuesta ni una foto. Las que tienen trabajo adentro se quedan.
 */
export function elegirVencidasSinDatos(
  visitas: Array<{ id: string; status: string | null; scheduled_for: string | null }>,
  respuestasPorVisita: Map<string, number>,
  fotosPorVisita: Map<string, number>,
  hoy: string
): string[] {
  return visitas
    .filter((v) => Boolean(v.scheduled_for) && v.scheduled_for! < hoy)
    .filter(
      (v) =>
        decidirCancelacion({
          status: v.status,
          respuestas: respuestasPorVisita.get(v.id) ?? 0,
          fotos: fotosPorVisita.get(v.id) ?? 0,
        }).ok
    )
    .map((v) => v.id);
}

export const MOTIVO_DESCARTE_AUTO = "Descartada sola a las 6 p. m.: nadie la abrió ni cargó datos";

/**
 * Cuáles visitas se descartan solas a las 6 p. m. (William, 5-dic-2026: «se asignó hoy, pero el
 * técnico ni lo abrió… que el sistema las descarte y el día siguiente yo se las asigno»).
 * - De días anteriores: la misma regla del botón (`elegirVencidasSinDatos`).
 * - De hoy: solo las que siguen `planned` (nadie apretó «Iniciar», que necesita señal) y sin
 *   datos. Una de hoy ya iniciada NO se toca: el técnico puede tener respuestas guardadas en el
 *   celular sin señal que todavía no llegaron. Si mañana sigue vacía, cae por la regla de arriba.
 */
export function elegirParaDescarteAuto(
  visitas: Array<{ id: string; status: string | null; scheduled_for: string | null }>,
  respuestasPorVisita: Map<string, number>,
  fotosPorVisita: Map<string, number>,
  hoy: string
): string[] {
  const vencidas = new Set(elegirVencidasSinDatos(visitas, respuestasPorVisita, fotosPorVisita, hoy));
  return visitas
    .filter(
      (v) =>
        vencidas.has(v.id) ||
        (v.scheduled_for === hoy &&
          v.status === "planned" &&
          (respuestasPorVisita.get(v.id) ?? 0) === 0 &&
          (fotosPorVisita.get(v.id) ?? 0) === 0)
    )
    .map((v) => v.id);
}

/** Motivo opcional: sin espacios de más, máximo MOTIVO_MAX caracteres, vacío = sin motivo. */
export function limpiarMotivo(valor: string | null | undefined): string | null {
  const limpio = (valor ?? "").replace(/\s+/g, " ").trim().slice(0, MOTIVO_MAX).trim();
  return limpio === "" ? null : limpio;
}
