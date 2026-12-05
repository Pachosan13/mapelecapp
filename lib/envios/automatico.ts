// Envío automático del informe al cliente (pedido de William, 5-dic-2026).
//
// POR QUÉ EXISTE: con el botón «Enviar al cliente» el informe solo salía si un gerente se
// acordaba de apretarlo. Del 14-oct al 4-dic se completaron 137 visitas y 62 nunca le
// llegaron al cliente (52 de red húmeda), y un cliente reclamó que «no le llegan los
// informes». Ahora, todos los días a las 6 p. m., sale solo lo completado que nadie envió.
// El gerente sigue pudiendo revisarlo y mandarlo antes a mano; lo que ya salió no se repite.
//
//   ENVIO_AUTO_DESDE       → AAAA-MM-DD. Solo se mandan visitas completadas desde ese día, para
//                            no soltarle al cliente los informes viejos de golpe. Sin esta
//                            variable (o con una fecha inválida) el envío automático está APAGADO.
//   ENVIO_AUTO_REMITENTES  → JSON categoría de plantilla → correo del gerente por el que sale,
//                            p. ej. {"fire": "jose.pineda@semco.com.pa"}. La categoría que no
//                            esté sale por la cuenta de siempre (SMTP_USER), como el botón.
//
// Pura, sin imports, para probarla sin base (igual que el resto de lib/envios).

export const MAX_FALLOS_AUTO = 3;

export type VisitaParaEnvio = {
  id: string;
  completed_at: string;
  categoria: string | null;
  correos: string[];
};

export type IntentoDeEnvio = { visit_id: string; status: string };

export type ConfigEnvioAuto = { desde: string; remitentes: Record<string, string> };

type Env = Record<string, string | undefined>;

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

export function leerConfigEnvioAuto(env: Env): ConfigEnvioAuto | null {
  const desde = env.ENVIO_AUTO_DESDE?.trim();
  if (!desde || !FECHA_RE.test(desde) || Number.isNaN(Date.parse(`${desde}T00:00:00Z`))) {
    return null;
  }
  const remitentes: Record<string, string> = {};
  const crudo = env.ENVIO_AUTO_REMITENTES?.trim();
  if (crudo) {
    try {
      const obj = JSON.parse(crudo);
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        for (const [cat, correo] of Object.entries(obj as Record<string, unknown>)) {
          if (typeof correo === "string" && correo.trim()) {
            remitentes[cat.trim()] = correo.trim().toLowerCase();
          }
        }
      }
    } catch {
      // Un JSON roto no apaga el envío: todo sale por la cuenta de siempre.
      console.error("[envio-auto] ENVIO_AUTO_REMITENTES no es JSON válido; se usa SMTP_USER");
    }
  }
  return { desde, remitentes };
}

export function remitenteDe(categoria: string | null, remitentes: Record<string, string>) {
  return (categoria && remitentes[categoria]) || null;
}

/**
 * Qué visitas mandar hoy. Fuera: las que ya tienen un envío exitoso (manual o automático) y
 * las que ya fallaron MAX_FALLOS_AUTO veces (algo está mal y lo tiene que ver una persona).
 * Las que no tienen correo del cliente se cuentan aparte: no hay a quién mandarlas.
 * Salen en el orden en que se completaron.
 */
export function elegirParaEnvioAuto(
  visitas: VisitaParaEnvio[],
  intentos: IntentoDeEnvio[]
): { enviar: VisitaParaEnvio[]; sinCorreo: VisitaParaEnvio[]; trabadas: VisitaParaEnvio[] } {
  const enviadas = new Set<string>();
  const fallos = new Map<string, number>();
  for (const i of intentos) {
    if (i.status === "sent") enviadas.add(i.visit_id);
    else fallos.set(i.visit_id, (fallos.get(i.visit_id) ?? 0) + 1);
  }
  const enviar: VisitaParaEnvio[] = [];
  const sinCorreo: VisitaParaEnvio[] = [];
  const trabadas: VisitaParaEnvio[] = [];
  const ordenadas = [...visitas].sort((a, b) => a.completed_at.localeCompare(b.completed_at));
  for (const v of ordenadas) {
    if (enviadas.has(v.id)) continue;
    if ((fallos.get(v.id) ?? 0) >= MAX_FALLOS_AUTO) trabadas.push(v);
    else if (v.correos.length === 0) sinCorreo.push(v);
    else enviar.push(v);
  }
  return { enviar, sinCorreo, trabadas };
}
