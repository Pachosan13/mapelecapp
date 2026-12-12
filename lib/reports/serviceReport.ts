import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPanamaDayRange } from "@/lib/dates/panama";
import {
  buildBuildingScope,
  etiquetaSegunInventario,
  isBombasTemplate,
  itemAplicaPorInventario,
} from "@/lib/bombas/checklistFilter";
import {
  esItemTipoInspeccion,
  indiceFrecuencia,
  itemAplicaAFrecuencia,
  parseFrecuencia,
  type Frecuencia,
} from "@/lib/fire/frecuencia";
import { fetchAllRows } from "@/lib/db/fetchAllRows";
import { formatChecklistValue } from "@/lib/formatters/checklistLabels";
import { panamaDateOf } from "@/lib/reports/fecha";

type TemplateItem = {
  id: string;
  template_id: string | null;
  label: string;
  item_type: string;
  required: boolean | null;
  sort_order: number | null;
};

type VisitResponse = {
  visit_id: string | null;
  item_id: string | null;
  equipment_id: string | null;
  value_text: string | null;
  value_number: number | null;
  value_bool: boolean | null;
  created_at: string;
};

export type RecorridoPorPisosRow = {
  piso: string;
  presion_entrada: number | null;
  presion_salida: number | null;
  estacion_control_abierta: boolean;
  estacion_control_cerrada: boolean;
  valvula_reguladora: boolean;
  estado_manometro: boolean;
  gabinetes_manguera: boolean;
  extintores: boolean;
  observacion: string;
};

const RECORRIDO_POR_PISOS_PREFIX = "recorrido por pisos";

export const isRecorridoPorPisosItem = (label?: string | null) =>
  (label ?? "").trim().toLowerCase().startsWith(RECORRIDO_POR_PISOS_PREFIX);

const normalizeRecorridoRow = (value: any): RecorridoPorPisosRow | null => {
  if (!value || typeof value !== "object") return null;
  return {
    piso: typeof value.piso === "string" ? value.piso : "",
    presion_entrada:
      typeof value.presion_entrada === "number" &&
      Number.isFinite(value.presion_entrada)
        ? value.presion_entrada
        : null,
    presion_salida:
      typeof value.presion_salida === "number" &&
      Number.isFinite(value.presion_salida)
        ? value.presion_salida
        : null,
    estacion_control_abierta: Boolean(value.estacion_control_abierta),
    estacion_control_cerrada: Boolean(value.estacion_control_cerrada),
    valvula_reguladora: Boolean(value.valvula_reguladora),
    estado_manometro: Boolean(value.estado_manometro),
    gabinetes_manguera: Boolean(value.gabinetes_manguera),
    extintores: Boolean(value.extintores),
    observacion: typeof value.observacion === "string" ? value.observacion : "",
  };
};

export const parseRecorridoPorPisosValue = (
  value?: string | null
): RecorridoPorPisosRow[] | null => {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return null;
    return parsed
      .map((row) => normalizeRecorridoRow(row))
      .filter(Boolean) as RecorridoPorPisosRow[];
  } catch {
    return null;
  }
};

type ServiceReportRow = {
  id: string;
  building_id: string;
  report_date: string;
  status: string;
  client_summary: string | null;
  internal_notes: string | null;
  sent_at: string | null;
  sent_by: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
};

type ServiceReportVisit = {
  id: string;
  template_id: string | null;
  completed_at: string | null;
  equipment_labels: string[];
  latest_response_by_item_id: Map<string, VisitResponse>;
};

type ServiceReportSection = {
  template_id: string;
  template_name: string;
  items: TemplateItem[];
  visits: ServiceReportVisit[];
};

type ServiceReportData = {
  building: { id: string; name: string };
  report_date: string;
  report: ServiceReportRow | null;
  sections: ServiceReportSection[];
  time_zone: string;
};

const PANAMA_TIME_ZONE = "America/Panama";

export const formatResponseValue = (
  itemType: string,
  response?: VisitResponse,
  label?: string | null
): string => {
  if (!response) {
    return "—";
  }

  if (itemType === "checkbox") {
    return formatChecklistValue(response.value_bool, response.value_text, label);
  }

  if (itemType === "number") {
    return response.value_number !== null ? response.value_number.toString() : "—";
  }

  const trimmed = (response.value_text ?? "").trim();
  return trimmed || "—";
};


export async function getServiceReportData(params: {
  buildingId?: string;
  reportDate?: string;
  visitId?: string;
  userId?: string | null;
  /**
   * Modo de SOLO LECTURA (rol `facturacion`). Lee con el cliente de administración y NO
   * escribe nada: en el modo normal, si el edificio no tiene todavía un `service_reports`
   * para esa fecha, esta función lo INSERTA. Un visor no puede disparar eso. Sin esa fila el
   * PDF sale igual, solo que sin referencia ni resumen del gerente (`report` = null).
   * El llamador debe haber verificado el rol y que la visita esté completada.
   */
  lecturaSolo?: boolean;
  /** Envío automático: cliente de administración, pero escribe como el modo normal. */
  sistema?: boolean;
}): Promise<{ data: ServiceReportData | null; error: string | null }> {
  const { visitId, userId, lecturaSolo, sistema } = params;
  let buildingId = params.buildingId ?? "";
  let reportDate = params.reportDate ?? "";

  const supabase = lecturaSolo || sistema
    ? (createAdminClient() as unknown as Awaited<ReturnType<typeof createClient>>)
    : await createClient();

  // Per-visit mode: 1 visita = 1 formulario = 1 informe. Derivamos edificio + fecha
  // de la propia visita y luego filtramos a esa sola visita.
  let singleVisitId: string | null = null;
  if (visitId) {
    const { data: v, error: vErr } = await supabase
      .from("visits")
      .select("id,building_id,completed_at,scheduled_for")
      .eq("id", visitId)
      .maybeSingle();
    if (vErr || !v) {
      return { data: null, error: vErr?.message ?? "No se encontró la visita." };
    }
    singleVisitId = v.id;
    buildingId = v.building_id as string;
    const ts = (v.completed_at as string | null) ?? (v.scheduled_for as string | null);
    reportDate = ts ? panamaDateOf(ts) : reportDate;
  }

  if (!buildingId || !reportDate) {
    return { data: null, error: "Faltan parámetros (visitId, o buildingId y reportDate)." };
  }

  const range = getPanamaDayRange(reportDate);
  if (!range) {
    return { data: null, error: "Fecha inválida." };
  }
  const reportSelect =
    "id,building_id,report_date,status,client_summary,internal_notes,sent_at,sent_by,created_at,updated_at,created_by,updated_by";

  const { data: building, error: buildingError } = await supabase
    .from("buildings")
    .select("id,name")
    .eq("id", buildingId)
    .maybeSingle();

  if (buildingError || !building) {
    return {
      data: null,
      error: buildingError?.message ?? "No se encontró el building.",
    };
  }

  const { data: existingReport, error: reportError } = await supabase
    .from("service_reports")
    .select(reportSelect)
    .eq("building_id", buildingId)
    .eq("report_date", reportDate)
    .maybeSingle();

  if (reportError) {
    return { data: null, error: reportError.message };
  }

  let report = existingReport as ServiceReportRow | null;

  if (!report && !lecturaSolo) {
    const { data: insertedReport } = await supabase
      .from("service_reports")
      .insert({
        building_id: buildingId,
        report_date: reportDate,
        created_by: userId ?? null,
        updated_by: userId ?? null,
      })
      .select(reportSelect)
      .maybeSingle();
    report = (insertedReport ?? null) as ServiceReportRow | null;
  }

  if (!report) {
    const { data: fallbackReport } = await supabase
      .from("service_reports")
      .select(reportSelect)
      .eq("building_id", buildingId)
      .eq("report_date", reportDate)
      .maybeSingle();
    report = (fallbackReport ?? null) as ServiceReportRow | null;
  }

  let visitsQuery = supabase
    .from("visits")
    .select("id,template_id,completed_at,template:visit_templates(id,name)");

  if (singleVisitId) {
    // Per-visit: solo esa visita (sin importar status/fecha — el técnico genera al terminar).
    visitsQuery = visitsQuery.eq("id", singleVisitId);
  } else {
    visitsQuery = visitsQuery
      .eq("building_id", buildingId)
      .eq("status", "completed")
      .gte("completed_at", range.start)
      .lt("completed_at", range.end);
  }

  const { data: visitsData, error: visitsError } = await visitsQuery.order(
    "completed_at",
    { ascending: true }
  );

  if (visitsError) {
    return { data: null, error: visitsError.message };
  }

  const visits =
    (visitsData as Array<{
      id: string;
      template_id: string | null;
      completed_at: string | null;
      template?: { id: string; name: string } | null;
    }>) ?? [];

  const templateIds = Array.from(
    new Set(visits.map((visit) => visit.template_id).filter(Boolean))
  ) as string[];

  const [templateItemsResult, responsesResult] = await Promise.all([
    templateIds.length > 0
      ? fetchAllRows((desde, hasta) =>
          supabase
            .from("template_items")
            .select("id,template_id,label,item_type,required,sort_order")
            .in("template_id", templateIds)
            .order("sort_order", { ascending: true })
            .range(desde, hasta)
        )
      : Promise.resolve({ data: [] }),
    visits.length > 0
      ? supabase
          .from("visit_responses")
          .select(
            "visit_id,item_id,equipment_id,value_text,value_number,value_bool,created_at"
          )
          .in(
            "visit_id",
            visits.map((visit) => visit.id)
          )
      : Promise.resolve({ data: [] }),
  ]);

  const templateItems = (templateItemsResult.data ?? []) as TemplateItem[];
  const responses = (responsesResult.data ?? []) as VisitResponse[];

  const equipmentIds = Array.from(
    new Set(responses.map((response) => response.equipment_id).filter(Boolean))
  ) as string[];

  const { data: equipmentRows } =
    equipmentIds.length > 0
      ? await supabase
          .from("equipment")
          .select("id,name,tag,serial")
          .in("id", equipmentIds)
      : { data: [] };

  const equipmentLabelById = new Map(
    (equipmentRows ?? []).map((equipment) => {
      const label =
        equipment.name?.trim() ||
        equipment.tag?.trim() ||
        equipment.serial?.trim() ||
        `Equipo ${equipment.id.slice(0, 6)}`;
      return [equipment.id, label];
    })
  );

  // Alcance del edificio para filtrar el checklist de bombas en el PDF IGUAL que en la app:
  // se ocultan las secciones que el edificio no tiene (foso elevador, reforzadora/principal
  // inexistente, Tablero sin panel, Jockey sin jockey, etc.). `name` es obligatorio: distingue
  // la jockey y detecta paneles mal tipados. Sin equipos precargados → no se filtra.
  const { data: buildingEquipmentRows } = await supabase
    .from("equipment")
    .select("name,system,kind,location,specs")
    .eq("building_id", buildingId)
    .eq("is_active", true);
  const buildingScope = buildBuildingScope(buildingEquipmentRows ?? []);
  const applyBombasFilter = buildingScope.systems.size > 0;
  const bombasTemplateIds = new Set(
    visits
      .filter((visit) => isBombasTemplate(visit.template?.name))
      .map((visit) => visit.template_id)
      .filter(Boolean) as string[]
  );

  // Recorte por PERIODICIDAD (rociadores NFPA 25, feedback William 24-ago). El técnico
  // declara "Tipo de inspección"; si dijo Mensual, los bloques Trimestral/Semestral/Anual
  // no se llenaron y no deben salir en el informe como una pared de "—".
  // Un informe por edificio puede juntar varias visitas del mismo formato: se toma la
  // periodicidad MÁS LARGA declarada entre ellas, para no esconderle a nadie lo que sí
  // llenó. Sin periodicidad reconocida en ninguna → no se filtra (comportamiento previo).
  const itemTipoInspeccionPorTemplate = new Map<string, string>();
  templateItems.forEach((item) => {
    if (!item.template_id) return;
    if (!esItemTipoInspeccion(item.label ?? "")) return;
    itemTipoInspeccionPorTemplate.set(item.template_id, item.id);
  });
  const frecuenciaPorTemplate = new Map<string, Frecuencia>();
  if (itemTipoInspeccionPorTemplate.size > 0) {
    const templatePorItemId = new Map(
      Array.from(itemTipoInspeccionPorTemplate.entries()).map(
        ([templateId, itemId]) => [itemId, templateId]
      )
    );
    // `visit_responses` es append-only: para cada visita vale la ÚLTIMA respuesta del
    // campo, no la primera (si el técnico corrigió de Anual a Mensual, manda Mensual).
    const ultimaPorVisita = new Map<string, VisitResponse>();
    responses.forEach((response) => {
      if (!response.item_id || !response.visit_id) return;
      if (!templatePorItemId.has(response.item_id)) return;
      const previa = ultimaPorVisita.get(response.visit_id);
      if (
        !previa ||
        (response.created_at ?? "") >= (previa.created_at ?? "")
      ) {
        ultimaPorVisita.set(response.visit_id, response);
      }
    });
    ultimaPorVisita.forEach((response) => {
      const templateId = templatePorItemId.get(response.item_id ?? "");
      if (!templateId) return;
      const frecuencia = parseFrecuencia(response.value_text);
      if (!frecuencia) return;
      const actual = frecuenciaPorTemplate.get(templateId);
      if (!actual || indiceFrecuencia(frecuencia) > indiceFrecuencia(actual)) {
        frecuenciaPorTemplate.set(templateId, frecuencia);
      }
    });
  }

  const templateItemsByTemplateId = new Map<string, TemplateItem[]>();
  templateItems.forEach((item) => {
    if (!item.template_id) return;
    // "Tipo de inspección" no va en el PDF del cliente (William, 25-sep-2026: *"lo de tipo
    // de inspección sí sería bueno quitarlo"*). Ya se usó arriba para recortar por
    // periodicidad; acá solo se saca de las filas. En el formulario del técnico sigue:
    // es el selector que recorta los bloques.
    if (esItemTipoInspeccion(item.label ?? "")) return;
    // Filtra las secciones/unidades ausentes en el edificio: filtro completo en la
    // plantilla de bombas; en las demás solo la excepción de IPM eléctricas (24-sep).
    if (
      !itemAplicaPorInventario(
        item.label ?? "",
        buildingScope,
        applyBombasFilter && bombasTemplateIds.has(item.template_id)
      )
    ) {
      return;
    }
    if (
      !itemAplicaAFrecuencia(
        item.label ?? "",
        frecuenciaPorTemplate.get(item.template_id) ?? null
      )
    ) {
      return;
    }
    if (!templateItemsByTemplateId.has(item.template_id)) {
      templateItemsByTemplateId.set(item.template_id, []);
    }
    // Pluvial de 110 V: "Voltaje L1-L2 (V)" se imprime "Voltaje (V)". Solo cambia el último
    // segmento, así que la agrupación de abajo no se entera.
    templateItemsByTemplateId.get(item.template_id)?.push(
      applyBombasFilter && bombasTemplateIds.has(item.template_id)
        ? { ...item, label: etiquetaSegunInventario(item.label ?? "", buildingScope) }
        : item
    );
  });

  const responsesByVisitId = new Map<string, VisitResponse[]>();
  responses.forEach((response) => {
    if (!response.visit_id) return;
    if (!responsesByVisitId.has(response.visit_id)) {
      responsesByVisitId.set(response.visit_id, []);
    }
    responsesByVisitId.get(response.visit_id)?.push(response);
  });

  const visitsByTemplateId = new Map<string, ServiceReportVisit[]>();
  const templateNameById = new Map<string, string>();

  visits.forEach((visit) => {
    if (!visit.template_id) {
      return;
    }

    if (visit.template?.id && visit.template?.name) {
      templateNameById.set(visit.template.id, visit.template.name);
    }

    const visitResponses = responsesByVisitId.get(visit.id) ?? [];
    const latestResponseByItemId = new Map<string, VisitResponse>();
    visitResponses.forEach((response) => {
      if (!response.item_id) return;
      const existing = latestResponseByItemId.get(response.item_id);
      if (!existing) {
        latestResponseByItemId.set(response.item_id, response);
        return;
      }
      if (new Date(response.created_at) > new Date(existing.created_at)) {
        latestResponseByItemId.set(response.item_id, response);
      }
    });

    const equipmentLabels = Array.from(
      new Set(
        visitResponses
          .map((response) => response.equipment_id)
          .filter(Boolean)
          .map((id) => equipmentLabelById.get(id!))
          .filter(Boolean)
      )
    ) as string[];

    if (!visitsByTemplateId.has(visit.template_id)) {
      visitsByTemplateId.set(visit.template_id, []);
    }

    visitsByTemplateId.get(visit.template_id)?.push({
      id: visit.id,
      template_id: visit.template_id,
      completed_at: visit.completed_at,
      equipment_labels: equipmentLabels,
      latest_response_by_item_id: latestResponseByItemId,
    });
  });

  const sections: ServiceReportSection[] = Array.from(
    visitsByTemplateId.entries()
  ).map(([templateId, templateVisits]) => {
    const templateName = templateNameById.get(templateId) ?? "Template";
    const items = templateItemsByTemplateId.get(templateId) ?? [];
    return {
      template_id: templateId,
      template_name: templateName,
      items,
      visits: templateVisits,
    };
  });

  sections.sort((a, b) => a.template_name.localeCompare(b.template_name));
  sections.forEach((section) => {
    section.visits.sort((a, b) => {
      const timeA = a.completed_at ? new Date(a.completed_at).getTime() : 0;
      const timeB = b.completed_at ? new Date(b.completed_at).getTime() : 0;
      return timeA - timeB;
    });
  });

  return {
    data: {
      building: {
        id: building.id,
        name: building.name ?? "Building",
      },
      report_date: reportDate,
      report,
      sections,
      time_zone: PANAMA_TIME_ZONE,
    },
    error: null,
  };
}
