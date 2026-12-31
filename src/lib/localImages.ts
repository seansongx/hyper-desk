import type {
  InspectedIso,
  LocalIsoRecord,
  MirrorSource,
  OsGroup,
} from "./types";

const LOCAL_ISOS_KEY = "hyperdesk.localIsos.v1";
const MIRROR_SOURCE_KEY = "hyperdesk.mirrorSource.v1";

export const OS_GROUPS: { id: OsGroup; label: string }[] = [
  { id: "windows", label: "Windows" },
  { id: "ubuntu", label: "Ubuntu" },
  { id: "debian", label: "Debian" },
  { id: "rhel", label: "Rocky / AlmaLinux" },
  { id: "linux", label: "Arch / Alpine" },
  { id: "other", label: "其他系统" },
];

export function detectOsGroup(nameOrPath: string): OsGroup {
  const lower = nameOrPath.toLowerCase();
  if (lower.includes("windows") || lower.includes("win")) return "windows";
  if (
    lower.includes("ubuntu") ||
    lower.includes("kubuntu") ||
    lower.includes("xubuntu") ||
    lower.includes("lubuntu")
  ) {
    return "ubuntu";
  }
  if (lower.includes("debian")) return "debian";
  if (
    lower.includes("rocky") ||
    lower.includes("alma") ||
    lower.includes("centos") ||
    lower.includes("rhel") ||
    lower.includes("fedora")
  ) {
    return "rhel";
  }
  if (
    lower.includes("arch") ||
    lower.includes("manjaro") ||
    lower.includes("alpine") ||
    lower.includes("opensuse") ||
    lower.includes("suse") ||
    lower.includes("kali") ||
    lower.includes("mint") ||
    lower.includes("nixos") ||
    lower.includes("linux") ||
    lower.includes("deepin") ||
    lower.includes("openeuler")
  ) {
    return "linux";
  }
  return "other";
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(0)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function loadLocalIsos(): LocalIsoRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_ISOS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item) => item && typeof item.path === "string" && item.path.trim(),
      )
      .map((item) => ({
        path: String(item.path).trim(),
        fileName:
          typeof item.fileName === "string" && item.fileName.trim()
            ? item.fileName.trim()
            : String(item.path).split(/[/\\]/).pop() || String(item.path),
        osGroup: OS_GROUPS.some((g) => g.id === item.osGroup)
          ? (item.osGroup as OsGroup)
          : detectOsGroup(String(item.path)),
        sizeBytes: Number.isFinite(Number(item.sizeBytes))
          ? Math.max(0, Number(item.sizeBytes))
          : 0,
        exists: typeof item.exists === "boolean" ? item.exists : true,
        displayName:
          typeof item.displayName === "string" ? item.displayName : "",
        version: typeof item.version === "string" ? item.version : "",
        arch: typeof item.arch === "string" ? item.arch : "",
        locale: typeof item.locale === "string" ? item.locale : "",
        volumeId: typeof item.volumeId === "string" ? item.volumeId : "",
      }));
  } catch {
    return [];
  }
}

export function saveLocalIsos(items: LocalIsoRecord[]): void {
  try {
    localStorage.setItem(LOCAL_ISOS_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function mergeLocalIsos(
  current: LocalIsoRecord[],
  incoming: InspectedIso[],
): LocalIsoRecord[] {
  const next = [...current];
  for (const item of incoming) {
    const norm = item.path.trim().toLowerCase();
    const idx = next.findIndex((x) => x.path.trim().toLowerCase() === norm);
    const record: LocalIsoRecord = {
      path: item.path.trim(),
      fileName: item.fileName,
      osGroup: item.osGroup,
      sizeBytes: item.sizeBytes,
      exists: item.exists,
      displayName: item.displayName ?? (idx >= 0 ? next[idx].displayName : ""),
      version: item.version ?? (idx >= 0 ? next[idx].version : ""),
      arch: item.arch ?? (idx >= 0 ? next[idx].arch : ""),
      locale: item.locale ?? (idx >= 0 ? next[idx].locale : ""),
      volumeId: item.volumeId ?? (idx >= 0 ? next[idx].volumeId : ""),
    };
    if (idx >= 0) next[idx] = record;
    else next.push(record);
  }
  return next;
}

export function removeLocalIso(
  current: LocalIsoRecord[],
  path: string,
): LocalIsoRecord[] {
  const norm = path.trim().toLowerCase();
  return current.filter((x) => x.path.trim().toLowerCase() !== norm);
}

export function loadMirrorSource(): MirrorSource {
  try {
    return localStorage.getItem(MIRROR_SOURCE_KEY) === "official"
      ? "official"
      : "mirror";
  } catch {
    return "mirror";
  }
}

export function saveMirrorSource(source: MirrorSource): void {
  try {
    localStorage.setItem(MIRROR_SOURCE_KEY, source);
  } catch {
    // Ignore storage quota errors
  }
}
