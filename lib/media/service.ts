import { createClient } from "@/lib/supabase/server";
import convert from "heic-convert";

export const MEDIA_BUCKET = "media";
/**
 * 4 MB, no 10. El 10 era una promesa que la plataforma no podía cumplir: las
 * funciones serverless de Vercel cortan el cuerpo de la petición en ~4.5 MB, así
 * que un archivo de 6 MB nunca llegaba hasta acá — moría en un 413 opaco antes
 * de entrar, y la cola del técnico lo borraba en silencio. Mejor un límite real
 * y un mensaje nuestro que un tope inventado y un error de la infraestructura.
 *
 * El cliente ya achica las fotos por debajo de esto antes de encolarlas
 * (`lib/media/compress.ts`, que repite este número: no puede importarlo porque
 * este módulo arrastra `heic-convert`, que es de Node).
 */
export const MAX_MEDIA_FILE_SIZE_BYTES = 4 * 1024 * 1024;

const ALLOWED_MEDIA_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
]);

// Los iPhone capturan en HEIC/HEIF. pdf-lib solo embebe JPG/PNG, así que un HEIC
// se guardaba pero salía "sin evidencia" en el informe. Detectamos por mime O por
// extensión (algunos navegadores suben HEIC con type vacío).
const isHeic = (mimeType: string, fileName: string) => {
  const m = (mimeType ?? "").toLowerCase();
  if (m === "image/heic" || m === "image/heif") return true;
  return /\.(heic|heif)$/i.test(fileName ?? "");
};

// Convierte HEIC/HEIF → JPEG para que SIEMPRE se renderice en el PDF.
// Si la conversión falla, devuelve el archivo original (al menos queda guardado).
async function toEmbeddable(file: File): Promise<File> {
  if (!isHeic(file.type, file.name)) return file;
  try {
    const input = Buffer.from(await file.arrayBuffer());
    const out = await convert({ buffer: input, format: "JPEG", quality: 0.85 });
    const jpegName =
      (file.name || "foto").replace(/\.(heic|heif)$/i, "") + ".jpg";
    return new File([new Uint8Array(out)], jpegName, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export type MediaKind = "evidence" | "signature" | "document";

/** Solo aplica a kind="signature". La evidencia lleva `system`, no rol. */
export type SignerRole = "cliente" | "tecnico";

export type MediaRow = {
  id: string;
  building_id: string;
  visit_id: string | null;
  service_report_id: string | null;
  equipment_id: string | null;
  kind: MediaKind;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  captured_at: string | null;
  created_by: string;
  created_at: string;
  system: string | null;
  /** Pie de foto que SÍ sale impreso en el PDF del cliente. Lo escribe el gerente. */
  label: string | null;
  /**
   * Nota interna del técnico sobre la foto (pedido vía William, 24-ago-2026).
   * La lee SOLO el gerente: nunca se imprime en el informe del cliente. Ver la
   * migración 20260824210000 para por qué no se reusó `label`.
   */
  nota_tecnico: string | null;
  signer_role: SignerRole | null;
};

type UploadMediaParams = {
  buildingId: string;
  file: File;
  visitId?: string | null;
  serviceReportId?: string | null;
  equipmentId?: string | null;
  kind?: MediaKind;
  capturedAt?: string | null;
  system?: string | null;
  label?: string | null;
  signerRole?: SignerRole | null;
  /** Nota interna del técnico escrita al tomar la foto. Nunca sale en el PDF. */
  notaTecnico?: string | null;
};

type ListMediaParams = {
  buildingId?: string;
  visitId?: string;
  serviceReportId?: string;
  equipmentId?: string;
  limit?: number;
};

const getExtension = (fileName: string, mimeType: string) => {
  const explicit = fileName.split(".").pop()?.trim().toLowerCase() ?? "";
  if (explicit) return explicit;
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  if (mimeType === "application/pdf") return "pdf";
  return "bin";
};

const sanitizePathSegment = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "");

const buildStoragePath = (params: {
  buildingId: string;
  userId: string;
  visitId?: string | null;
  serviceReportId?: string | null;
  equipmentId?: string | null;
  fileName: string;
  mimeType: string;
}) => {
  const buildingId = sanitizePathSegment(params.buildingId);
  const userId = sanitizePathSegment(params.userId);
  const visitId = params.visitId ? sanitizePathSegment(params.visitId) : null;
  const serviceReportId = params.serviceReportId
    ? sanitizePathSegment(params.serviceReportId)
    : null;
  const equipmentId = params.equipmentId
    ? sanitizePathSegment(params.equipmentId)
    : null;
  const extension = getExtension(params.fileName, params.mimeType);
  const randomName = `${Date.now()}-${crypto.randomUUID()}.${extension}`;

  if (visitId) {
    return `${buildingId}/visits/${visitId}/${userId}/${randomName}`;
  }
  if (serviceReportId) {
    return `${buildingId}/service-reports/${serviceReportId}/${userId}/${randomName}`;
  }
  if (equipmentId) {
    return `${buildingId}/equipment/${equipmentId}/${userId}/${randomName}`;
  }
  return `${buildingId}/misc/${userId}/${randomName}`;
};

const validateUploadParams = (params: UploadMediaParams): string | null => {
  if (!params.buildingId?.trim()) {
    return "buildingId es requerido.";
  }
  if (!params.file) {
    return "Archivo requerido.";
  }
  if (!params.visitId && !params.serviceReportId && !params.equipmentId) {
    return "Debes asociar media a visitId, serviceReportId o equipmentId.";
  }
  if (
    !ALLOWED_MEDIA_MIME_TYPES.has(params.file.type) &&
    !isHeic(params.file.type, params.file.name)
  ) {
    return "Tipo de archivo no permitido.";
  }
  if (params.file.size > MAX_MEDIA_FILE_SIZE_BYTES) {
    return `Archivo excede el límite de ${Math.round(
      MAX_MEDIA_FILE_SIZE_BYTES / 1024 / 1024
    )}MB.`;
  }
  return null;
};

export async function uploadMedia(params: UploadMediaParams): Promise<{
  data: MediaRow | null;
  error: string | null;
}> {
  const validationError = validateUploadParams(params);
  if (validationError) {
    return { data: null, error: validationError };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { data: null, error: "Unauthorized." };
  }

  // HEIC/HEIF (iPhone) → JPEG para que se renderice en el PDF.
  const file = await toEmbeddable(params.file);

  const storagePath = buildStoragePath({
    buildingId: params.buildingId,
    userId: user.id,
    visitId: params.visitId,
    serviceReportId: params.serviceReportId,
    equipmentId: params.equipmentId,
    fileName: file.name || "upload.bin",
    mimeType: file.type,
  });

  const { error: uploadError } = await supabase.storage
    .from(MEDIA_BUCKET)
    .upload(storagePath, file, {
      contentType: file.type,
      upsert: false,
    });

  if (uploadError) {
    return { data: null, error: uploadError.message };
  }

  const { data: inserted, error: insertError } = await supabase
    .from("media")
    .insert({
      building_id: params.buildingId,
      visit_id: params.visitId ?? null,
      service_report_id: params.serviceReportId ?? null,
      equipment_id: params.equipmentId ?? null,
      kind: params.kind ?? "evidence",
      storage_path: storagePath,
      mime_type: file.type,
      size_bytes: file.size,
      captured_at: params.capturedAt ?? null,
      created_by: user.id,
      system: params.system ?? null,
      label: params.label ?? null,
      signer_role: params.signerRole ?? null,
      nota_tecnico: params.notaTecnico ?? null,
    })
    .select(
      "id,building_id,visit_id,service_report_id,equipment_id,kind,storage_path,mime_type,size_bytes,captured_at,created_by,created_at,system,label,nota_tecnico,signer_role"
    )
    .maybeSingle();

  if (insertError) {
    await supabase.storage.from(MEDIA_BUCKET).remove([storagePath]);
    return { data: null, error: insertError.message };
  }

  return { data: (inserted as MediaRow) ?? null, error: null };
}

export async function listMedia(params: ListMediaParams): Promise<{
  data: MediaRow[];
  error: string | null;
}> {
  const supabase = await createClient();
  let query = supabase
    .from("media")
    .select(
      "id,building_id,visit_id,service_report_id,equipment_id,kind,storage_path,mime_type,size_bytes,captured_at,created_by,created_at,system,label,nota_tecnico,signer_role"
    )
    .order("created_at", { ascending: false });

  if (params.buildingId) query = query.eq("building_id", params.buildingId);
  if (params.visitId) query = query.eq("visit_id", params.visitId);
  if (params.serviceReportId) {
    query = query.eq("service_report_id", params.serviceReportId);
  }
  if (params.equipmentId) query = query.eq("equipment_id", params.equipmentId);
  if (typeof params.limit === "number" && params.limit > 0) {
    query = query.limit(params.limit);
  }

  const { data, error } = await query;
  if (error) {
    return { data: [], error: error.message };
  }
  return { data: (data as MediaRow[]) ?? [], error: null };
}

export async function createSignedMediaUrl(
  storagePath: string,
  expiresInSeconds = 60 * 15
): Promise<{ data: string | null; error: string | null }> {
  if (!storagePath?.trim()) {
    return { data: null, error: "storagePath es requerido." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from(MEDIA_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error) {
    return { data: null, error: error.message };
  }
  return { data: data?.signedUrl ?? null, error: null };
}
