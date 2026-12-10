import { createAdminClient } from "@/lib/supabase/admin";
import { getPanamaDayRange } from "@/lib/dates/panama";
import { generarInformePdf } from "@/lib/reports/generarInforme";
import {
  aplicarDesvioDePrueba,
  asuntoInforme,
  cuerpoInforme,
  decidirEnvio,
  leerCorreos,
} from "@/lib/envios/correo";
import { enviarCorreo, leerConfigCorreo } from "@/lib/envios/smtp";
import { reservarEnvio, soltarEnvio } from "@/lib/envios/reserva";
import {
  elegirParaEnvioAuto,
  remitenteDe,
  type ConfigEnvioAuto,
  type VisitaParaEnvio,
} from "@/lib/envios/automatico";

// La corrida de las 6 p. m. (app/api/cron/envio-automatico). Hace lo mismo que el botón
// «Enviar al cliente» (app/ops/visits/[id]/actions.ts), sin usuario: mismo PDF, mismo
// correo, mismo registro en `report_sends`, con `sent_by` vacío = «Automático».

export type ResultadoCorrida = {
  revisadas: number;
  enviadas: string[];
  fallidas: Array<{ visitId: string; error: string }>;
  sinCorreo: string[];
  trabadas: string[];
  quedan: number;
};

type Opciones = { presupuestoMs: number; ahora?: () => number };

export async function correrEnvioAutomatico(
  auto: ConfigEnvioAuto,
  { presupuestoMs, ahora = Date.now }: Opciones
): Promise<ResultadoCorrida> {
  const admin = createAdminClient();
  const inicio = getPanamaDayRange(auto.desde)!.start;

  const { data: filas, error } = await admin
    .from("visits")
    .select("id,completed_at,template:visit_templates(category),building:buildings(client_emails)")
    .eq("status", "completed")
    .gte("completed_at", inicio)
    .order("completed_at", { ascending: true })
    .limit(1000);
  if (error) throw new Error(`visitas: ${error.message}`);

  const visitas: VisitaParaEnvio[] = (filas ?? []).map((f: any) => ({
    id: f.id,
    completed_at: f.completed_at,
    categoria: f.template?.category ?? null,
    correos: (f.building?.client_emails ?? []) as string[],
  }));

  // Una visita completada desde `inicio` solo puede tener envíos posteriores a `inicio`.
  const { data: intentos, error: errIntentos } = await admin
    .from("report_sends")
    .select("visit_id,status")
    .gte("created_at", inicio)
    .limit(10000);
  if (errIntentos) throw new Error(`report_sends: ${errIntentos.message}`);

  const { enviar, sinCorreo, trabadas } = elegirParaEnvioAuto(visitas, intentos ?? []);

  const t0 = ahora();
  const enviadas: string[] = [];
  const fallidas: Array<{ visitId: string; error: string }> = [];
  let quedan = 0;
  for (const v of enviar) {
    // Lo que no alcance hoy sale mañana: nada se pierde, solo se atrasa un día.
    if (ahora() - t0 > presupuestoMs) {
      quedan++;
      continue;
    }
    // Una visita que revienta (PDF, base, red) no puede tumbar las demás: queda registrada
    // como fallida y se reintenta en la corrida siguiente, hasta MAX_FALLOS_AUTO.
    let r: Awaited<ReturnType<typeof enviarUna>>;
    try {
      r = await enviarUna(v, auto);
    } catch (e) {
      r = await registrar(v, v.correos, "(no enviado)", `Error: ${(e as Error)?.message ?? String(e)}`);
    }
    if (r === "ya_enviada") continue;
    if (r.ok) enviadas.push(v.id);
    else fallidas.push({ visitId: v.id, error: r.error });
  }

  return {
    revisadas: visitas.length,
    enviadas,
    fallidas,
    sinCorreo: sinCorreo.map((v) => v.id),
    trabadas: trabadas.map((v) => v.id),
    quedan,
  };
}

type ResultadoEnvio = "ya_enviada" | { ok: true } | { ok: false; error: string };

// Si otra corrida tiene la visita reservada, se salta: la está mandando ella (9-dic-2026: dos
// corridas que se pisaron le mandaron el informe doble a 7 edificios). Ver lib/envios/reserva.ts.
async function enviarUna(v: VisitaParaEnvio, auto: ConfigEnvioAuto): Promise<ResultadoEnvio> {
  const admin = createAdminClient();
  if (!(await reservarEnvio(admin, v.id))) return "ya_enviada";
  try {
    return await enviarReservada(v, auto);
  } finally {
    await soltarEnvio(admin, v.id);
  }
}

async function enviarReservada(v: VisitaParaEnvio, auto: ConfigEnvioAuto): Promise<ResultadoEnvio> {
  const admin = createAdminClient();

  // Un gerente pudo mandarla a mano mientras corría la lista, u otra corrida pudo terminarla
  // justo antes de que esta la reservara: se revisa ya con la reserva tomada.
  const { data: yaSalio } = await admin
    .from("report_sends")
    .select("id")
    .eq("visit_id", v.id)
    .eq("status", "sent")
    .limit(1);
  if (yaSalio && yaSalio.length > 0) return "ya_enviada";

  const config = leerConfigCorreo(remitenteDe(v.categoria, auto.remitentes));
  if (!config) return { ok: false, error: "El envío de correos no está configurado (SMTP)." };

  const { validos, invalidos } = leerCorreos(v.correos.join(","));
  const decision = decidirEnvio({ status: "completed", destinatarios: validos, invalidos });
  if (!decision.ok) return registrar(v, validos, "(no enviado)", decision.motivo);

  const informe = await generarInformePdf({
    visitId: v.id,
    userId: null,
    lecturaSolo: false,
    sistema: true,
  });
  if (!informe.ok) return registrar(v, validos, "(no enviado)", `PDF: ${informe.error}`);

  const asuntoReal = asuntoInforme(informe.buildingName, informe.reportDateLabel);
  const { html, texto } = cuerpoInforme({
    edificio: informe.buildingName,
    fechaLarga: informe.reportDateLabel,
    formularios: informe.sectionTitles,
    nota: null,
    firma: config.fromName,
  });
  const { para, asunto } = aplicarDesvioDePrueba(validos, asuntoReal, config.testTo);
  const envio = await enviarCorreo(config, {
    para,
    asunto,
    html,
    texto,
    adjunto: { nombre: informe.filename, bytes: informe.bytes },
  });
  return registrar(v, validos, asunto, envio.ok ? null : envio.error, informe.buildingId);
}

async function registrar(
  v: VisitaParaEnvio,
  para: string[],
  asunto: string,
  error: string | null,
  buildingId?: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = createAdminClient();
  let edificio = buildingId;
  if (!edificio) {
    const { data } = await admin.from("visits").select("building_id").eq("id", v.id).maybeSingle();
    edificio = data?.building_id ?? undefined;
  }
  if (edificio) {
    // Se registra lo que se le quiso mandar al cliente (para), no el desvío de prueba.
    const { error: logError } = await admin.from("report_sends").insert({
      visit_id: v.id,
      building_id: edificio,
      sent_by: null,
      to_emails: para.length ? para : v.correos,
      subject: asunto,
      status: error ? "failed" : "sent",
      error: error ? error.slice(0, 500) : null,
    });
    if (logError) console.error("[envio-auto] no se pudo registrar el envío", v.id, logError.message);
  }
  if (error) {
    console.error("[envio-auto] falló", v.id, error);
    return { ok: false, error };
  }
  return { ok: true };
}
