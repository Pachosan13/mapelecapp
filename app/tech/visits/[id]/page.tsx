import Link from "next/link";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/requireRole";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCoreChecklistTemplateId } from "@/lib/constants/coreChecklist";
import {
  groupOf,
  buildBuildingScope,
  itemAplicaPorInventario,
  etiquetaSegunInventario,
  isBombasTemplate,
  isPresurizacionTemplate,
  EMPTY_SCOPE,
  type BuildingScope,
} from "@/lib/bombas/checklistFilter";
import {
  FRECUENCIAS,
  esItemTipoInspeccion,
  frecuenciaDeItem,
  indiceFrecuencia,
  frecuenciasPresentes,
  frecuenciaPorDefecto,
  itemAplicaAFrecuencia,
  parseFrecuencia,
  tieneBloquesPorFrecuencia,
  type Frecuencia,
} from "@/lib/fire/frecuencia";
import { SYSTEM_LABELS } from "@/lib/equipment/systems";
import {
  MEDIA_BUCKET,
  createSignedMediaUrl,
  listMedia,
  uploadMedia,
  type SignerRole,
} from "@/lib/media/service";
import StartVisitButton from "./StartVisitButton";
import AutosaveManager from "./AutosaveManager";
import VisitToast from "./VisitToast";
import RecorridoTable from "./RecorridoTable";
import CompleteVisitButton from "./CompleteVisitButton";
import FrecuenciaSelector from "./FrecuenciaSelector";
import NotaFoto from "./NotaFoto";
import { numerarEvidencia } from "@/lib/media/numerar";
import OfflinePhotoCapture from "./OfflinePhotoCapture";
import SignaturePad from "./SignaturePad";
import type { Database } from "@/lib/database.types";
import { fetchAllRows } from "@/lib/db/fetchAllRows";
import {
  isNivelLabel,
  isEstadoFosoLabel,
  isEstadoGeneralPanelLabel,
  opcionesPozo,
} from "@/lib/formatters/checklistLabels";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type SearchParams = {
  error?: string;
  saved?: string;
  media_error?: string;
  media_saved?: string;
  signature_saved?: string;
};

type TemplateItem = Pick<
  Database["public"]["Tables"]["template_items"]["Row"],
  "id" | "label" | "item_type" | "required" | "sort_order"
>;
type VisitLatestResponse = Pick<
  Database["public"]["Views"]["visit_latest_responses"]["Row"],
  "item_id" | "value_text" | "value_number" | "value_bool"
>;

// ¿Esta respuesta trae algún valor? Un texto vacío o una casilla sin tocar no cuenta.
const respondido = (r?: VisitLatestResponse | null) =>
  Boolean(r) &&
  ((r!.value_text ?? "").trim() !== "" || r!.value_bool !== null || r!.value_number !== null);

const isRecorridoPorPisosLabel = (label?: string | null) =>
  (label ?? "").trim().toLowerCase().startsWith("recorrido por pisos");

// Presurización de escaleras usa el mismo estilo de checklist (Aprobado/Falla/N/A)
// pero sin la lista de equipos de bombeo.
const isEscalerasTemplate = (templateName?: string | null) => {
  const n = (templateName ?? "").trim().toLowerCase();
  return n.includes("presurización de escaleras") || n.includes("presurizacion de escaleras");
};

// Todos los formularios de contra incendios (categoría `fire`: IPM de bomba, rociadores,
// recorrido y el unificado RED HÚMEDA) son inspecciones NFPA-25 → cada ítem es Aprobado/Falla/N/A.
// Detectar por categoría (como bombas) en vez de por UUID en CORE_TEMPLATE_IDS: el unificado se
// creó con gen_random_uuid() y nunca se registró, así que caía al checkbox simple "solo Sí"
// (feedback William 20-jul-2026). Por categoría, todo fire —presente y futuro— sale bien sin
// tener que acordarse de registrar el UUID.
const isFireTemplate = (templateCategory?: string | null) =>
  (templateCategory ?? "").trim().toLowerCase() === "fire";

const checklistOptions = (label?: string | null) =>
  opcionesPozo(label) ??
  (isNivelLabel(label)
    ? [
        { value: "approved", text: "Buen nivel" },
        { value: "failed", text: "Bajo nivel" },
        { value: "na", text: "N/A" },
      ]
    :
  isEstadoFosoLabel(label)
    ? [
        { value: "approved", text: "Aprobado" },
        { value: "failed", text: "Requiere limpieza" },
        { value: "na", text: "N/A" },
      ]
    : isEstadoGeneralPanelLabel(label)
      ? [
          { value: "approved", text: "Bueno" },
          { value: "na", text: "Regular" },
          { value: "failed", text: "Malo" },
        ]
      : [
          { value: "approved", text: "Aprobado" },
          { value: "failed", text: "Falla" },
          { value: "na", text: "N/A" },
        ]);

// Nombres bonitos de los encabezados de sección del checklist. La clave es el prefijo
// interno del label (el grupo); el valor es lo que ve el técnico. Los paneles de control se
// muestran por sistema (feedback William 14-jul) sin tener que renombrar labels en la base.
const GROUP_DISPLAY: Record<string, string> = {
  Tablero: "Panel de Control - Bombas Principales",
  "Tablero reforzador": "Panel de Control - Sistema Reforzador",
  "Panel contra incendios": "Panel de la Bomba Principal Contra Incendios",
  "Panel jockey": "Panel de la Bomba Jockey",
  "Panel pluvial": "Panel de Control - Sistema Pluvial",
  "Panel sanitario": "Panel de Control - Sistema Sanitario",
};
const groupDisplayName = (name: string) => GROUP_DISPLAY[name] ?? name;


async function handleResponses(formData: FormData) {
  "use server";

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login");
  }

  const visitId = String(formData.get("visit_id") ?? "");
  const action = String(formData.get("action") ?? "save");
  const notes = String(formData.get("notes") ?? "").trim();

  if (!visitId) {
    redirect("/tech/today");
  }

  const { data: visit } = await supabase
    .from("visits")
    .select("id,template_id,assigned_tech_user_id,assigned_crew_id,status,building_id")
    .eq("id", visitId)
    .maybeSingle();

  // Acceso por CUADRILLA: el técnico asignado O cualquiera de la cuadrilla
  // asignada puede guardar/completar (aunque otro haya reclamado la visita).
  const canAccessVisit =
    visit?.assigned_tech_user_id === user.id ||
    (Boolean(visit?.assigned_crew_id) &&
      visit?.assigned_crew_id ===
        (
          await supabase
            .from("profiles")
            .select("home_crew_id")
            .eq("user_id", user.id)
            .maybeSingle()
        ).data?.home_crew_id);

  if (!visit || !canAccessVisit) {
    redirect("/unauthorized");
  }

  // Visita cancelada por gerencia: no se guarda ni se completa (el teléfono pudo quedarse con la página vieja).
  if (visit.status === "cancelled") {
    redirect(`/tech/visits/${visitId}`);
  }

  const { data: templateMeta } = visit.template_id
    ? await supabase
        .from("visit_templates")
        .select("name,category")
        .eq("id", visit.template_id)
        .maybeSingle()
    : { data: null as { name?: string | null; category?: string | null } | null };

  const isChecklistTemplate =
    isCoreChecklistTemplateId(visit.template_id) ||
    isBombasTemplate(templateMeta?.name, templateMeta?.category) ||
    isEscalerasTemplate(templateMeta?.name) ||
    isFireTemplate(templateMeta?.category);

  const { data: templateItemsData } = visit.template_id
    ? await fetchAllRows<TemplateItem>((desde, hasta) =>
        supabase
          .from("template_items")
          .select("id,label,item_type,required,sort_order")
          .eq("template_id", visit.template_id!)
          .order("sort_order", { ascending: true })
          .range(desde, hasta)
      )
    : { data: [] as TemplateItem[] };

  // Alcance del edificio (precarga): sistemas presentes + nº de bombas por sistema. Se usa
  // para descartar los ítems de secciones/unidades que no aplican: no se validan ni se
  // guardan, así el técnico no queda trancado por secciones ocultas y el PDF (que se arma
  // de las respuestas) las omite solo. Fallback: sin equipos precargados → no se filtra.
  let buildingScope: BuildingScope = EMPTY_SCOPE;
  if (visit.building_id) {
    const { data: buildingEquipmentRows } = await supabase
      .from("equipment")
      .select("name,system,kind,location,specs")
      .eq("building_id", visit.building_id)
      .eq("is_active", true);
    buildingScope = buildBuildingScope(buildingEquipmentRows ?? []);
  }
  // Presurización se filtra igual que bombas: sus "Ventilador N" se recortan al nº real
  // del edificio. El resto de plantillas fire (rociadores, IPM bomba) NO se filtra —
  // decisión 15-jul, sus bloques siempre salen.
  const applyBuildingFilter =
    (isBombasTemplate(templateMeta?.name, templateMeta?.category) ||
      isPresurizacionTemplate(templateMeta?.name)) &&
    buildingScope.systems.size > 0;
  const itemsPorEdificio = (templateItemsData ?? []).filter((item) =>
    itemAplicaPorInventario(String(item.label ?? ""), buildingScope, applyBuildingFilter)
  );

  // Filtro por FRECUENCIA (feedback William 24-ago): en el formato de rociadores, una
  // inspección mensual solo llena 12 de los 76 ítems. La frecuencia viaja en el propio
  // formulario ("Tipo de inspección"), así que se lee del formData: los bloques que no
  // aplican NO se validan y NO se guardan, y el informe del cliente deja de salir con
  // decenas de filas en "—". Sin frecuencia reconocida → no se filtra (visitas viejas).
  const itemTipoInspeccion = (templateItemsData ?? []).find((item) =>
    esItemTipoInspeccion(String(item.label ?? ""))
  );
  const frecuenciaSeleccionada: Frecuencia | null =
    itemTipoInspeccion &&
    tieneBloquesPorFrecuencia((templateItemsData ?? []).map((i) => i.label))
      ? parseFrecuencia(String(formData.get(`item-${itemTipoInspeccion.id}`) ?? ""))
      : null;
  const scopedItems = itemsPorEdificio.filter((item) =>
    itemAplicaAFrecuencia(String(item.label ?? ""), frecuenciaSeleccionada)
  );

  const errors: string[] = [];
  const responses = scopedItems.map((item) => {
      const fieldKey = `item-${item.id}`;
      const itemType = String(item.item_type ?? "");
      const required = Boolean(item.required);

      if (itemType === "checkbox") {
        const rawValue = formData.get(fieldKey);
        let valueBool: boolean | null = null;

        if (rawValue === "on") {
          // Legacy checkbox (templates no core / demo).
          valueBool = true;
        } else if (rawValue === "approved") {
          valueBool = true;
        } else if (rawValue === "failed") {
          valueBool = false;
        } else {
          // "na" y cualquier otro → null
          valueBool = null;
        }

        if (action === "complete") {
          if (isChecklistTemplate) {
            // En los formularios core, TODOS los ítems tipo checklist
            // deben estar marcados como Aprobado, Falla o N/A.
            if (valueBool === null && rawValue !== "na") {
              errors.push(item.id);
            }
          } else if (required && !valueBool) {
            errors.push(item.id);
          }
        }

        return {
          visit_id: visit.id,
          item_id: item.id,
          value_text: rawValue === "na" ? "na" : null,
          value_number: null,
          value_bool: valueBool,
          created_by: user.id,
        };
      }

      if (itemType === "number") {
        const raw = String(formData.get(fieldKey) ?? "").trim();
        const valueNumber =
          raw === "" || raw === "null" ? null : Number(raw);
        const normalizedNumber = Number.isNaN(valueNumber) ? null : valueNumber;
        if (action === "complete" && required && normalizedNumber === null) {
          errors.push(item.id);
        }
        return {
          visit_id: visit.id,
          item_id: item.id,
          value_text: null,
          value_number: normalizedNumber,
          value_bool: null,
          created_by: user.id,
        };
      }

      const rawText = String(formData.get(fieldKey) ?? "").trim();
      if (action === "complete" && required && rawText.length === 0) {
        errors.push(item.id);
      }
      return {
        visit_id: visit.id,
        item_id: item.id,
        value_text: rawText,
        value_number: null,
        value_bool: null,
        created_by: user.id,
      };
    });

  if (action === "complete" && errors.length > 0) {
    // Mensaje preciso: distingue si lo que falta son checkbox o campos de texto/número.
    const errorItems = (templateItemsData ?? []).filter((i) => errors.includes(i.id));
    const onlyCheckbox = errorItems.every((i) => i.item_type === "checkbox");
    const message = !isChecklistTemplate
      ? "Completa los campos requeridos."
      : onlyCheckbox
        ? "Debes marcar todos los ítems como Aprobado, Falla o N/A."
        : "Faltan campos requeridos por completar (revisa los marcados con *).";
    redirect(
      `/tech/visits/${visitId}?error=${encodeURIComponent(message)}`
    );
  }

  if (action === "save" || action === "complete") {
    // 🛡️ Un campo VACÍO no pisa un valor que ya está guardado.
    //
    // Este handler reconstruye TODOS los campos desde el DOM y los upsertea. Si
    // el técnico recarga sin señal, el service worker le sirve el HTML cacheado
    // —que puede ser anterior a lo que ya subió— y esos campos salen en blanco:
    // darle a Guardar/Completar los escribía encima del dato bueno. Es la otra
    // mitad de *"lo había borrado y lo tuve que volver a llenar"* (4-ago-2026).
    //
    // Vacío = sin bool, sin número y sin texto. "na" NO es vacío: es una respuesta.
    const esVacia = (r: (typeof responses)[number]) =>
      r.value_bool === null &&
      r.value_number === null &&
      (r.value_text === null || r.value_text === "");

    const { data: yaGuardadas } = await supabase
      .from("visit_latest_responses")
      .select("item_id,value_text,value_number,value_bool")
      .eq("visit_id", visit.id);

    const conDato = new Set(
      (yaGuardadas ?? [])
        .filter(
          (r) =>
            r.value_bool !== null ||
            r.value_number !== null ||
            (r.value_text !== null && r.value_text !== "")
        )
        .map((r) => String(r.item_id))
    );

    // Mismo token determinístico que el autosave: "Guardar"/"Completar" caen en la
    // misma fila por campo (upsert), sin duplicar respuestas ya guardadas.
    const tokenedResponses = responses
      .filter((r) => !(esVacia(r) && conDato.has(String(r.item_id))))
      .map((r) => ({
        ...r,
        client_token: `${r.visit_id}:${r.item_id}`,
      }));
    const { error: insertError } = tokenedResponses.length
      ? await supabase
          .from("visit_responses")
          .upsert(tokenedResponses, { onConflict: "client_token" })
      : { error: null };

    if (insertError) {
      console.error(insertError);
      redirect(
        `/tech/visits/${visitId}?error=${encodeURIComponent(
          `No se pudieron guardar las respuestas: ${insertError.message}`
        )}`
      );
    }
  }

  if (action === "save") {
    const { error: notesError } = await supabase
      .from("visits")
      .update({ notes: notes || null })
      .eq("id", visitId);

    if (notesError) {
      console.error(notesError);
      redirect(
        `/tech/visits/${visitId}?error=${encodeURIComponent(
          notesError.message
        )}`
      );
    }
  }

  if (action === "complete") {
    const { error: completeError } = await supabase
      .from("visits")
      .update({
        status: "completed",
        completed_at: new Date().toISOString(),
        completed_by: user.id,
        notes: notes || null,
      })
      .eq("id", visitId);

    if (completeError) {
      console.error(completeError);
      redirect(
        `/tech/visits/${visitId}?error=${encodeURIComponent(
          completeError.message
        )}`
      );
    }
  }

  if (action === "complete") {
    redirect(`/tech/today?completed=1`);
  }

  redirect(`/tech/visits/${visitId}?saved=1`);
}


/**
 * Guarda la nota interna que el técnico le pone a una foto ya subida.
 *
 * Pedido de un técnico vía William (24-ago-2026). La nota NO sale en el informe del
 * cliente — para eso está `media.label`, que escribe el gerente. Ver la migración
 * 20260824210000 y el comentario de NotaFoto.tsx.
 *
 * Permiso en dos tiempos, porque `media` no tiene policy RLS de UPDATE para el técnico:
 *   1. Se LEE la foto con el cliente del USUARIO. La policy de SELECT ya limita a las
 *      visitas de su cuadrilla, así que si la lectura devuelve la fila es porque le
 *      corresponde. Si no, no existe para él y se corta acá.
 *   2. Se ESCRIBE con `createAdminClient()`, y solo la columna `nota_tecnico`.
 * Es el mismo patrón que `createCrew` en app/ops/staff/actions.ts, donde a `crews` le
 * faltaba la policy de INSERT. Evita abrirle UPDATE sobre toda la fila al técnico.
 *
 * Devuelve un resultado en vez de redirigir: se llama desde un componente cliente que
 * pinta "Nota guardada" sin recargar, para no perder lo que el técnico tenga a medio
 * llenar en el formulario de arriba.
 */
async function guardarNotaFoto(
  mediaId: string,
  nota: string
): Promise<{ ok: boolean; error?: string }> {
  "use server";

  await requireRole(["tech"]);

  const limpia = nota.trim().slice(0, 500);
  if (!mediaId) return { ok: false, error: "Falta la foto." };

  const supabase = await createClient();
  const { data: mediaRow } = await supabase
    .from("media")
    .select("id")
    .eq("id", mediaId)
    .maybeSingle();

  if (!mediaRow) {
    return { ok: false, error: "Esa foto no es de una visita tuya." };
  }

  const { error } = await createAdminClient()
    .from("media")
    .update({ nota_tecnico: limpia || null })
    .eq("id", mediaId);

  if (error) return { ok: false, error: "No se pudo guardar la nota." };
  return { ok: true };
}

async function handleMediaDelete(formData: FormData) {
  "use server";

  await requireRole(["tech"]);

  const supabase = await createClient();

  const visitId = String(formData.get("visit_id") ?? "");
  const mediaId = String(formData.get("media_id") ?? "");
  if (!visitId || !mediaId) {
    redirect("/tech/today");
  }

  const { data: mediaRow, error: mediaReadError } = await supabase
    .from("media")
    .select("id,visit_id,storage_path,created_by")
    .eq("id", mediaId)
    .eq("visit_id", visitId)
    .maybeSingle();

  if (mediaReadError || !mediaRow) {
    redirect(
      `/tech/visits/${visitId}?media_error=${encodeURIComponent(
        "No se encontró la evidencia."
      )}`
    );
  }

  // La fila primero: RLS solo deja al tech borrar su propia foto. Si el objeto
  // se borrara antes, la foto de un compañero se perdería del bucket aunque el
  // DELETE de la fila resultara negado.
  const { data: deleted, error: dbDeleteError } = await supabase
    .from("media")
    .delete()
    .eq("id", mediaId)
    .select("id");

  if (dbDeleteError) {
    redirect(
      `/tech/visits/${visitId}?media_error=${encodeURIComponent(
        dbDeleteError.message
      )}`
    );
  }

  // Cero filas = RLS negó el borrado (la foto la subió otro tech), sin error.
  if (!deleted?.length) {
    redirect(
      `/tech/visits/${visitId}?media_error=${encodeURIComponent(
        "Solo puedes borrar las fotos que tú subiste."
      )}`
    );
  }

  const { error: storageDeleteError } = await supabase.storage
    .from(MEDIA_BUCKET)
    .remove([mediaRow.storage_path]);

  if (storageDeleteError) {
    redirect(
      `/tech/visits/${visitId}?media_error=${encodeURIComponent(
        storageDeleteError.message
      )}`
    );
  }

  redirect(`/tech/visits/${visitId}?media_saved=1`);
}

export default async function TechVisitPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams?: SearchParams;
}) {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  const supabase = await createClient();

  const { data: visit, error: visitError } = await supabase
    .from("visits")
    .select(
      "id,status,scheduled_for,started_at,completed_at,assigned_tech_user_id,assigned_crew_id,building_id,template_id,notes"
    )
    .eq("id", params.id)
    .maybeSingle();

  if (visitError) {
    return (
      <div className="min-h-screen p-8">
        <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          Error cargando visita: {visitError.message}
        </div>
      </div>
    );
  }

  const canAccessVisit =
    visit?.assigned_tech_user_id === user.id ||
    (Boolean(visit?.assigned_crew_id) &&
      visit?.assigned_crew_id === user.home_crew_id);

  if (!visit || !canAccessVisit) {
    redirect("/unauthorized");
  }

  if (visit.status === "cancelled") {
    return (
      <div className="min-h-screen p-8">
        <div
          data-testid="visita-cancelada"
          className="rounded border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <p className="font-semibold">Esta visita fue cancelada.</p>
          <p className="mt-1">Ya no hay nada que llenar aquí.</p>
          <a href="/tech/today" className="mt-3 inline-block font-medium underline">
            Volver a mis visitas
          </a>
        </div>
      </div>
    );
  }

  const { data: templateItemsData } = visit.template_id
    ? await fetchAllRows<TemplateItem>((desde, hasta) =>
        supabase
          .from("template_items")
          .select("id,label,item_type,required,sort_order")
          .eq("template_id", visit.template_id!)
          .order("sort_order", { ascending: true })
          .range(desde, hasta)
      )
    : { data: [] as TemplateItem[] };

  const { data: responses } = await supabase
    .from("visit_latest_responses")
    .select("item_id,value_text,value_number,value_bool")
    .eq("visit_id", visit.id);

  const responseMap = new Map<string, VisitLatestResponse>();
  (responses ?? []).forEach((response) => {
    if (!response.item_id) return;
    responseMap.set(response.item_id, response);
  });

  const { data: templateMeta } = visit.template_id
    ? await supabase
        .from("visit_templates")
        .select("name,category")
        .eq("id", visit.template_id)
        .maybeSingle()
    : { data: null as { name?: string | null; category?: string | null } | null };

  // Nombre real del edificio + equipos precargados (encabezado y sección "Equipos del edificio").
  const buildingRow = visit.building_id
    ? (
        await supabase
          .from("buildings")
          .select("name")
          .eq("id", visit.building_id)
          .maybeSingle()
      ).data
    : null;
  const buildingEquipment = visit.building_id
    ? (
        await supabase
          .from("equipment")
          .select("id,name,system,kind,location,manufacturer,model,specs")
          .eq("building_id", visit.building_id)
          .eq("is_active", true)
          .order("system", { ascending: true })
      ).data ?? []
    : [];

  // Fotos por equipo para que el TÉCNICO les eche un vistazo durante la inspección
  // (feedback William 1-jul). Solo lectura; el RLS nuevo deja al técnico leer media
  // de equipo. Firmamos los URLs con la sesión del técnico.
  const equipmentPhotos = new Map<
    string,
    Array<{ id: string; signed_url: string | null; label: string | null }>
  >();
  const equipmentIds = buildingEquipment.map((e) => e.id);
  if (equipmentIds.length > 0) {
    const { data: eqMedia } = await supabase
      .from("media")
      .select("id,equipment_id,storage_path,label,kind")
      .in("equipment_id", equipmentIds)
      .eq("kind", "evidence")
      .order("created_at", { ascending: false });
    await Promise.all(
      (eqMedia ?? []).map(async (m) => {
        if (!m.equipment_id) return;
        const { data: url } = await createSignedMediaUrl(m.storage_path);
        const arr = equipmentPhotos.get(m.equipment_id) ?? [];
        arr.push({ id: m.id, signed_url: url, label: m.label });
        equipmentPhotos.set(m.equipment_id, arr);
      })
    );
  }

  const isChecklistTemplate =
    isCoreChecklistTemplateId(visit.template_id) ||
    isBombasTemplate(templateMeta?.name, templateMeta?.category) ||
    isEscalerasTemplate(templateMeta?.name) ||
    isFireTemplate(templateMeta?.category);
  const templateItems = templateItemsData ?? [];

  // Filtro dinámico por edificio (feedback William 1-jul / ONIX 5-jul): el checklist de
  // bombas refleja el inventario real — unidades por bomba precargada + subtipos presentes.
  // Debe coincidir con el filtro del server action `handleResponses`. Fallback: edificio sin
  // equipos precargados → se muestra todo (comportamiento previo, no rompe edificios sin levantamiento).
  const buildingScope = buildBuildingScope(buildingEquipment);
  // Presurización se filtra igual que bombas: sus "Ventilador N" se recortan al nº real
  // del edificio. El resto de plantillas fire (rociadores, IPM bomba) NO se filtra —
  // decisión 15-jul, sus bloques siempre salen.
  const applyBuildingFilter =
    (isBombasTemplate(templateMeta?.name, templateMeta?.category) ||
      isPresurizacionTemplate(templateMeta?.name)) &&
    buildingScope.systems.size > 0;
  const itemInScope = (item: (typeof templateItems)[number]) =>
    itemAplicaPorInventario(String(item.label ?? ""), buildingScope, applyBuildingFilter);

  const requiredChecklistItemIds = isChecklistTemplate
    ? templateItems
        .filter((i) => i.item_type === "checkbox")
        .filter(itemInScope)
        .map((i) => i.id)
    : [];

  // Bloques por frecuencia (rociadores NFPA 25). El técnico declara "Tipo de inspección"
  // y el formulario se recorta a esa periodicidad — acumulativa: la trimestral arrastra la
  // mensual. Se esconde en el cliente (sin recargar: en un sótano no hay señal para pedir
  // otra página) y el server action vuelve a aplicar el mismo filtro al guardar.
  const hayBloquesPorFrecuencia = tieneBloquesPorFrecuencia(
    templateItems.filter(itemInScope).map((i) => i.label)
  );
  const itemTipoInspeccion = hayBloquesPorFrecuencia
    ? templateItems.find((i) => esItemTipoInspeccion(String(i.label ?? "")))
    : undefined;
  const frecuenciasDelFormato = hayBloquesPorFrecuencia
    ? frecuenciasPresentes(templateItems.filter(itemInScope).map((i) => i.label))
    : [];
  // Lo ya guardado manda: al volver a abrir la visita el formulario aparece recortado
  // igual que la dejó, sin esperar a que monte el JS.
  const tipoInspeccionGuardado = itemTipoInspeccion
    ? (responseMap.get(itemTipoInspeccion.id)?.value_text ?? "").trim()
    : "";
  const frecuenciaGuardada = parseFrecuencia(tipoInspeccionGuardado);
  // Texto que no es una periodicidad ("Nfpa25" en las visitas de febrero): se conserva
  // como opción del selector en vez de borrarlo al guardar.
  const tipoInspeccionLibre =
    tipoInspeccionGuardado && frecuenciaGuardada === null
      ? tipoInspeccionGuardado
      : null;
  // Sin periodicidad elegida el formato salía COMPLETO (mensual + trimestral + semestral +
  // anual + cada 5 años) y el técnico no la elegía: William, 24-sep, video en VIVA PLAZA:
  // *"solamente el mensual, ponlo pues"*. Ahora arranca en Mensual — o en el bloque más
  // alto que la visita YA tenga respondido, para no esconderle nada que ya llenó. Solo
  // aplica con el campo vacío: lo elegido o un texto libre viejo ("Nfpa25") se respeta.
  const frecuenciaInicial =
    frecuenciaGuardada ??
    (itemTipoInspeccion && !tipoInspeccionGuardado && visit.status !== "completed"
      ? frecuenciaPorDefecto(
          templateItems
            .filter(itemInScope)
            .filter((i) => respondido(responseMap.get(i.id)))
            .map((i) => String(i.label ?? "")),
          frecuenciasDelFormato
        )
      : null);

  const normalizedStatus = String(visit.status ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const isCompleted = normalizedStatus === "completed";
  const canShowForm =
    normalizedStatus === "in_progress" || normalizedStatus === "completed";
  const isSaved = searchParams?.saved === "1";
  const isMediaSaved = searchParams?.media_saved === "1";
  const isSignatureSaved = searchParams?.signature_saved === "1";
  const buildingName = buildingRow?.name ?? "Edificio";
  const templateName = templateMeta?.name ?? "Formulario";

  // Agrupa los campos del formulario por el prefijo del label (antes del primer " - ")
  // para mostrarlos en secciones desplegables — mejor experiencia en campo.
  const itemGroups: { name: string; items: typeof templateItems }[] = [];
  for (const item of templateItems) {
    if (!itemInScope(item)) continue;
    if (itemTipoInspeccion && item.id === itemTipoInspeccion.id) continue;
    const g = groupOf(String(item.label ?? ""));
    let bucket = itemGroups.find((x) => x.name === g);
    if (!bucket) {
      bucket = { name: g, items: [] };
      itemGroups.push(bucket);
    }
    bucket.items.push(item);
  }

  // En los formatos por periodicidad, el `sort_order` de la base intercala el bloque de
  // cierre con el mensual (Comentarios/Recibido por/Realizado por están en 140-160, entre
  // los ítems mensuales) → "Cierre" quedaba en medio del formulario, antes de Trimestral.
  // Se reordena acá y no en la base para no tocar labels ni respuestas históricas:
  // primero lo administrativo de entrada, luego las periodicidades de menor a mayor, y el
  // cierre —donde va la firma— siempre de último.
  if (hayBloquesPorFrecuencia) {
    const primerBloquePorFrecuencia = itemGroups.findIndex((g) =>
      frecuenciaDeItem(g.items[0]?.label)
    );
    const rango = (grupo: (typeof itemGroups)[number], posicion: number) => {
      const frecuencia = frecuenciaDeItem(grupo.items[0]?.label);
      if (frecuencia) return 1 + indiceFrecuencia(frecuencia);
      // Grupo sin periodicidad: antes del primer bloque → encabezado; después → cierre.
      return posicion < primerBloquePorFrecuencia ? 0 : 1 + FRECUENCIAS.length;
    };
    const conPosicion = itemGroups.map((grupo, posicion) => ({ grupo, posicion }));
    conPosicion.sort(
      (a, b) =>
        rango(a.grupo, a.posicion) - rango(b.grupo, b.posicion) ||
        a.posicion - b.posicion
    );
    itemGroups.splice(0, itemGroups.length, ...conPosicion.map((x) => x.grupo));
  }

  // #2 (feedback William): la lista de equipos solo aplica al mantenimiento de bombas,
  // no a rociadores/incendio.
  const showEquipment = isBombasTemplate(templateMeta?.name, templateMeta?.category);
  // #3 (feedback William): agrupar los equipos precargados por sistema (como en el Excel).
  const equipmentBySystem: {
    system: string;
    label: string;
    items: typeof buildingEquipment;
  }[] = [];
  for (const eq of buildingEquipment) {
    const sys = eq.system ?? "otro";
    let g = equipmentBySystem.find((x) => x.system === sys);
    if (!g) {
      g = { system: sys, label: SYSTEM_LABELS[sys] ?? sys, items: [] };
      equipmentBySystem.push(g);
    }
    g.items.push(eq);
  }

  const { data: mediaRows } = await listMedia({ visitId: visit.id, limit: 50 });
  const allMediaWithUrls = await Promise.all(
    (mediaRows ?? []).map(async (row) => {
      const { data: signedUrl } = await createSignedMediaUrl(row.storage_path);
      return {
        ...row,
        signed_url: signedUrl,
      };
    })
  );
  // «Foto N», igual que en el PDF (lib/media/numerar). Se numera sobre TODA la
  // evidencia de la visita con una consulta liviana aparte: la lista de arriba trae
  // las 50 más nuevas y, si hubiera más, numerar sobre ella desalinearía el PDF.
  const { data: filasParaNumerar } = await supabase
    .from("media")
    .select("id,kind,created_at")
    .eq("visit_id", visit.id);
  const numeroDeFoto = numerarEvidencia(filasParaNumerar ?? []);
  // Las firmas de recibido se muestran aparte de la evidencia fotográfica.
  const mediaWithUrls = allMediaWithUrls.filter((m) => m.kind !== "signature");
  const signaturesWithUrls = allMediaWithUrls.filter((m) => m.kind === "signature");
  const signedRoles = Array.from(
    new Set(
      signaturesWithUrls
        .map((s) => s.signer_role)
        .filter((r): r is SignerRole => r === "cliente" || r === "tecnico")
    )
  );
  // Identidad de las firmas actuales. Al reemplazar una, cambia el id → cambia
  // la clave → el pad se remonta limpio.
  const signatureFormKey = signaturesWithUrls.map((s) => s.id).join("|") || "vacio";

  return (
    <div className="min-h-screen p-8">
      <VisitToast message={searchParams?.error} />
      <div className="-mx-8 -mt-8 mb-6 bg-slate-900 px-8 pb-5 pt-6 text-white">
        <Link href="/tech/today" className="text-sm text-slate-300 hover:text-white">
          ← Volver a hoy
        </Link>
        <h1 className="mt-2 text-2xl font-bold">{buildingName}</h1>
        <p className="text-slate-300">{templateName}</p>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-400">
          <span>Programada: {visit.scheduled_for}</span>
          <span>Estado: {visit.status}</span>
        </div>
      </div>

      {searchParams?.saved ? (
        <div className="mb-4 rounded border border-green-200 bg-green-50 p-3 text-sm text-green-700">
          Guardado ✅
        </div>
      ) : null}

      {searchParams?.error ? (
        <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {decodeURIComponent(searchParams.error)}
        </div>
      ) : null}
      {searchParams?.media_error ? (
        <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {decodeURIComponent(searchParams.media_error)}
        </div>
      ) : null}
      {isMediaSaved ? (
        <div className="mb-4 rounded border border-green-200 bg-green-50 p-3 text-sm text-green-700">
          Evidencia guardada ✅
        </div>
      ) : null}
      {isSignatureSaved ? (
        <div className="mb-4 rounded border border-green-200 bg-green-50 p-3 text-sm text-green-700">
          Firma guardada ✅ — no hace falta firmar de nuevo.
        </div>
      ) : null}

      {showEquipment ? (
        buildingEquipment.length > 0 ? (
          <details className="mb-6 overflow-hidden rounded-lg border border-slate-200 bg-white" open>
            <summary className="cursor-pointer list-none bg-slate-100 px-4 py-3 font-semibold text-slate-800">
              Equipos del edificio
              <span className="ml-2 text-sm font-normal text-slate-500">
                ({buildingEquipment.length} precargados)
              </span>
            </summary>
            <div className="space-y-2 px-3 py-2">
              <a
                href={`/tech/buildings/${visit.building_id}/equipment?visit=${visit.id}`}
                className="mb-1 flex items-center justify-between rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-2.5 text-sm font-semibold text-cyan-800"
              >
                <span className="flex items-center gap-2">
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4">
                    <path d="M4 7h3l1.5-2h7L17 7h3a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V8a1 1 0 011-1zm8 3a3.5 3.5 0 100 7 3.5 3.5 0 000-7z" />
                  </svg>
                  Ver inventario de fotos por equipo
                </span>
                <span className="text-cyan-400">›</span>
              </a>
              {equipmentBySystem.map((grp) => (
                <details
                  key={grp.system}
                  className="overflow-hidden rounded border border-slate-100"
                >
                  <summary className="cursor-pointer list-none bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">
                    {grp.label}
                    <span className="ml-2 text-xs font-normal text-slate-400">
                      ({grp.items.length})
                    </span>
                  </summary>
                  <div className="divide-y divide-slate-100 px-3">
                    {grp.items.map((eq) => {
                      const photos = equipmentPhotos.get(eq.id) ?? [];
                      return (
                        <div key={eq.id} className="py-1.5 text-sm">
                          <div className="flex flex-wrap items-baseline gap-x-2">
                            <span className="font-medium text-slate-800">{eq.name}</span>
                            <span className="text-xs text-slate-500">
                              {[eq.manufacturer, eq.model].filter(Boolean).join(" · ")}
                            </span>
                          </div>
                          {photos.length > 0 ? (
                            <div className="mt-1.5 flex flex-wrap gap-2">
                              {photos.map((p) =>
                                p.signed_url ? (
                                  <a
                                    key={p.id}
                                    href={p.signed_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="block"
                                    title={p.label ?? undefined}
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={p.signed_url}
                                      alt={p.label ?? "Foto del equipo"}
                                      className="h-16 w-16 rounded border border-slate-200 object-cover"
                                    />
                                  </a>
                                ) : null
                              )}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </details>
              ))}
            </div>
          </details>
        ) : (
          <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4">
            <p className="text-sm font-semibold text-amber-900">
              Este edificio aún no tiene equipos mapeados.
            </p>
            <p className="mt-1 text-xs text-amber-700">
              Mapéalos una vez y quedan precargados para todas las visitas.
            </p>
            <a
              href={`/tech/buildings/${visit.building_id}/equipment/new?visit=${visit.id}`}
              className="mt-3 inline-block rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              + Mapear equipos del edificio
            </a>
          </div>
        )
      ) : null}

      {normalizedStatus === "planned" ? (
        <StartVisitButton visitId={visit.id} />
      ) : null}

      {canShowForm ? (
        <>
          <form id="visit-form" action={handleResponses} className="space-y-4 max-w-2xl">
            <input type="hidden" name="visit_id" value={visit.id} />
            <AutosaveManager
              visitId={visit.id}
              formId="visit-form"
              enabled={!isCompleted}
            />
            {templateItems.length === 0 ? (
              <div className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                No se pudieron cargar items del formulario (RLS o formulario vacío).
                <div className="mt-1 text-xs text-amber-700">
                  template_id: {visit.template_id} · visit_id: {visit.id}
                </div>
              </div>
            ) : null}
            {itemTipoInspeccion ? (
              <FrecuenciaSelector
                fieldName={`item-${itemTipoInspeccion.id}`}
                fieldId={`item-${itemTipoInspeccion.id}`}
                frecuencias={frecuenciasDelFormato}
                seleccionada={frecuenciaInicial}
                valorLibre={tipoInspeccionLibre}
                disabled={isCompleted}
              />
            ) : null}
            {itemGroups.map((group, gi) => {
              const frecuenciaGrupo = frecuenciaDeItem(group.items[0]?.label);
              const grupoOculto =
                frecuenciaInicial !== null &&
                !itemAplicaAFrecuencia(String(group.items[0]?.label ?? ""), frecuenciaInicial);
              return (
              <details
                key={group.name}
                open={gi === 0 && !grupoOculto}
                hidden={grupoOculto}
                data-frecuencia={frecuenciaGrupo ?? undefined}
                className="overflow-hidden rounded-lg border border-slate-200 bg-white"
              >
                <summary className="cursor-pointer list-none bg-slate-800 px-4 py-3 font-semibold text-white">
                  {groupDisplayName(group.name)}
                  <span className="ml-2 text-sm font-normal text-slate-300">
                    ({group.items.length})
                  </span>
                </summary>
                <div className="space-y-3 p-3">
                  {group.items.map((item) => {
              const response = responseMap.get(item.id);
              const itemType = String(item.item_type ?? "");
              const fieldName = `item-${item.id}`;
              const _visible = etiquetaSegunInventario(String(item.label ?? ""), buildingScope);
              const _sep = _visible.indexOf(" - ");
              const cleanLabel = _sep > 0 ? _visible.slice(_sep + 3) : item.label;
              const opts = checklistOptions(item.label);

              return (
                <div
                  key={item.id}
                  id={`item-row-${item.id}`}
                  data-item-row
                  className="rounded border border-slate-200 p-4"
                >
                <label className="mb-2 block text-sm font-medium">
                  {cleanLabel}
                  {item.required ? " *" : ""}
                </label>
                {itemType === "checkbox" ? (
                  isChecklistTemplate ? (
                    <div className="space-y-2">
                      <p className="text-xs text-gray-500">
                        Selecciona una opción por ítem:{" "}
                        {opts.map((opt, oi) => (
                          <span key={opt.value}>
                            {oi === 0
                              ? ""
                              : oi === opts.length - 1
                              ? " o "
                              : ", "}
                            <span className="font-semibold">{opt.text}</span>
                          </span>
                        ))}
                        .
                      </p>
                      <div className="flex flex-wrap gap-4">
                        {opts.map((opt, oi) => (
                          <label
                            key={opt.value}
                            className="inline-flex items-center gap-2 text-sm"
                          >
                            <input
                              id={oi === 0 ? fieldName : undefined}
                              type="radio"
                              name={fieldName}
                              value={opt.value}
                              defaultChecked={
                                opt.value === "approved"
                                  ? response?.value_bool === true
                                  : opt.value === "failed"
                                  ? response?.value_bool === false
                                  : response?.value_bool === null &&
                                    response?.value_text === "na"
                              }
                              disabled={isCompleted}
                            />
                            <span>{opt.text}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs text-gray-500">
                        ✅ Sí = OK · ❌ No = Falla · N/A: escríbelo en Observaciones
                      </p>
                      <input
                        type="checkbox"
                        name={fieldName}
                        defaultChecked={response?.value_bool ?? false}
                        disabled={isCompleted}
                      />
                    </div>
                  )
                ) : null}
                {itemType === "number" ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      // Voltajes, amperajes y presiones se miden con decimales (208.5 V,
                      // 12.3 A). Sin step="any" el navegador rechaza la coma decimal.
                      step="any"
                      inputMode="decimal"
                      name={fieldName}
                      defaultValue={
                        response?.value_number !== null &&
                        response?.value_number !== undefined
                          ? response.value_number
                          : ""
                      }
                      disabled={isCompleted}
                      className="w-full rounded border px-3 py-2"
                    />
                  </div>
                ) : null}
                {itemType === "text" ? (
                  <input
                    type="text"
                    name={fieldName}
                    defaultValue={response?.value_text ?? ""}
                    disabled={isCompleted}
                    className="w-full rounded border px-3 py-2"
                  />
                ) : null}
                {itemType === "textarea" ? (
                  isRecorridoPorPisosLabel(item.label) ? (
                    <RecorridoTable
                      itemId={item.id}
                      defaultValue={response?.value_text ?? ""}
                      disabled={isCompleted}
                      visitId={visit.id}
                    />
                  ) : (
                    <textarea
                      name={fieldName}
                      rows={3}
                      defaultValue={response?.value_text ?? ""}
                      disabled={isCompleted}
                      className="w-full rounded border px-3 py-2"
                    />
                  )
                ) : null}
                {itemType !== "textarea" &&
                  isRecorridoPorPisosLabel(item.label) ? (
                  <div className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700">
                    Error de configuración: este campo debe ser tipo
                    &quot;textarea&quot; para mostrar la tabla de recorrido.
                    Contacte al administrador.
                  </div>
                ) : null}
                </div>
              );
            })}
                </div>
              </details>
              );
            })}

            <div className="rounded border p-4">
              <label className="mb-2 block text-sm font-medium">
                Observaciones del técnico (interno)
              </label>
              <textarea
                name="notes"
                rows={3}
                defaultValue={visit.notes ?? ""}
                disabled={isCompleted}
                placeholder="Observaciones relevantes para el gerente (no se envían al cliente)"
                className="w-full rounded border px-3 py-2"
              />
            </div>

            {isCompleted ? (
              <div className="rounded border border-green-200 bg-green-50 p-3 text-sm text-green-700">
                Esta visita ya fue completada.
              </div>
            ) : (
              <div className="flex gap-3">
                <button
                  type="submit"
                  name="action"
                  value="save"
                  className="rounded border px-4 py-2 text-gray-700"
                >
                  Guardar
                </button>
                <CompleteVisitButton
                  visitId={visit.id}
                  enforceChecklistValidation={isChecklistTemplate}
                  requiredChecklistItemIds={requiredChecklistItemIds}
                  isCompleted={isCompleted}
                />
              </div>
            )}
          </form>

          <div className="mt-4 max-w-2xl rounded border p-4">
            {/* Los sistemas REALES del edificio, no los 10 del catálogo: el técnico
                elige entre 2 y 4 opciones en vez de buscar en una lista con sistemas
                que este edificio no tiene. Se saca del inventario crudo (no de
                `buildingScope`, que se vacía a propósito mientras haya equipo sin
                verificar). Sin inventario → el selector cae al catálogo completo. */}
            <OfflinePhotoCapture
              visitId={visit.id}
              disabled={isCompleted}
              buildingSystems={Array.from(
                new Set(
                  buildingEquipment
                    .map((e) => (e.system ?? "").trim())
                    .filter((s): s is string => s.length > 0)
                )
              )}
            />

            <div className="mt-4">
              <p className="text-sm font-medium text-gray-800">Evidencia subida</p>
              {mediaWithUrls.length > 0 ? (
                <p className="mt-1 text-xs text-gray-500">
                  Cada foto lleva su número y sale igual en el informe. Si en
                  Observaciones reportas una falla, escribe «ver foto 2» para que el
                  cliente la encuentre.
                </p>
              ) : null}
              {mediaWithUrls.length === 0 ? (
                <p className="mt-2 text-sm text-gray-500">Sin evidencia todavía.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {mediaWithUrls.map((media) => (
                    <li
                      key={media.id}
                      className="rounded border px-3 py-2 text-sm"
                    >
                     <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {numeroDeFoto.get(media.id) ? (
                            <span className="mr-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-xs font-semibold text-white">
                              Foto {numeroDeFoto.get(media.id)}
                            </span>
                          ) : null}
                          {media.storage_path.split("/").pop()}
                        </p>
                        <p className="text-xs text-gray-500">
                          {media.system ? (
                            <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
                              {SYSTEM_LABELS[media.system] ?? media.system}
                            </span>
                          ) : null}
                          {media.mime_type} · {(media.size_bytes / 1024 / 1024).toFixed(2)} MB
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {media.signed_url ? (
                          <a
                            href={media.signed_url}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded border px-3 py-1.5 text-xs"
                          >
                            Ver
                          </a>
                        ) : null}
                        {!isCompleted ? (
                          <form action={handleMediaDelete}>
                            <input type="hidden" name="visit_id" value={visit.id} />
                            <input type="hidden" name="media_id" value={media.id} />
                            <button
                              type="submit"
                              className="rounded border border-red-200 px-3 py-1.5 text-xs text-red-700"
                            >
                              Eliminar
                            </button>
                          </form>
                        ) : null}
                      </div>
                     </div>
                      {/* Nota interna del técnico sobre ESTA foto. La lee el gerente;
                          nunca sale en el informe del cliente. */}
                      <NotaFoto
                        mediaId={media.id}
                        inicial={media.nota_tecnico ?? ""}
                        disabled={isCompleted}
                        guardar={guardarNotaFoto}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Firma de recibido — estándar SEMCO ("Recibido por") en todos los formularios */}
          <div className="mt-4 max-w-2xl rounded border p-4">
            {signaturesWithUrls.length > 0 ? (
              <div className="mb-4">
                <p className="text-sm font-medium text-gray-800">Firma de recibido ✓</p>
                <ul className="mt-2 space-y-2">
                  {signaturesWithUrls.map((sig) => (
                    <li key={sig.id} className="flex flex-wrap items-center gap-3 rounded border px-3 py-2">
                      {sig.signed_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={sig.signed_url}
                          alt="Firma de recibido"
                          className="h-16 w-auto rounded border bg-white"
                        />
                      ) : null}
                      <span className="text-xs text-gray-500">
                        {sig.storage_path.split("/").pop()}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {!isCompleted ? (
              // Ya NO es un <form>: la firma se guarda primero en el equipo
              // (cola IndexedDB) y se sube después, para que un sótano sin señal
              // no se la coma. Ver el encabezado de SignaturePad.tsx.
              <div className="space-y-3">
                {/* El `key` cambia cuando cambian las firmas guardadas → el pad
                    se remonta y el lienzo queda limpio. Sin esto el trazo sigue
                    dibujado tras guardar y el técnico cree que no se guardó. */}
                <SignaturePad
                  key={signatureFormKey}
                  visitId={visit.id}
                  signedRoles={signedRoles}
                />
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
