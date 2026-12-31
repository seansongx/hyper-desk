import type { AppSettings, HostInfo } from "./types";

const SETTINGS_STORAGE_KEY = "hyperdesk.settings.v1";

export const DEFAULT_SETTINGS: AppSettings = {
  vmBasePath: "",
  imagesDir: "",
  defaultSwitch: "",
  defaultGeneration: 2,
  defaultCpu: 4,
  defaultMemoryGb: 8,
  defaultDynamicMemory: false,
  defaultNestedVirtualization: false,
  defaultTpmEnabled: true,
  defaultDiskGb: 60,
};

export function isValidWindowsDir(path: string): boolean {
  const trimmed = path.trim();
  return (
    /^[a-zA-Z]:\\/.test(trimmed) && !/[<>:"|?*\x00-\x1f]/.test(trimmed.slice(2))
  );
}

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      vmBasePath:
        typeof parsed.vmBasePath === "string" ? parsed.vmBasePath.trim() : "",
      imagesDir:
        typeof parsed.imagesDir === "string" ? parsed.imagesDir.trim() : "",
      defaultSwitch:
        typeof parsed.defaultSwitch === "string"
          ? parsed.defaultSwitch.trim()
          : "",
      defaultGeneration: parsed.defaultGeneration === 1 ? 1 : 2,
      defaultCpu: clampInt(
        parsed.defaultCpu,
        1,
        64,
        DEFAULT_SETTINGS.defaultCpu,
      ),
      defaultMemoryGb: clampInt(
        parsed.defaultMemoryGb,
        1,
        256,
        DEFAULT_SETTINGS.defaultMemoryGb,
      ),
      defaultDynamicMemory: Boolean(parsed.defaultNestedVirtualization)
        ? false
        : Boolean(parsed.defaultDynamicMemory),
      defaultNestedVirtualization: Boolean(parsed.defaultNestedVirtualization),
      defaultTpmEnabled:
        typeof parsed.defaultTpmEnabled === "boolean"
          ? parsed.defaultTpmEnabled
          : true,
      defaultDiskGb: clampInt(
        parsed.defaultDiskGb,
        10,
        4096,
        DEFAULT_SETTINGS.defaultDiskGb,
      ),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(next: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function resolveVmBasePath(
  settings: AppSettings,
  hostInfo?: HostInfo,
): string {
  const custom = settings.vmBasePath.trim().replace(/\\+$/, "");
  if (custom) return custom;
  const hostDefault = (hostInfo?.defaultPath || "").trim().replace(/\\+$/, "");
  return hostDefault || "D:\\Dev\\VMs";
}

export function resolveImagesDir(
  settings: AppSettings,
  hostInfo?: HostInfo,
): string {
  const custom = settings.imagesDir.trim().replace(/\\+$/, "");
  if (custom) return custom;
  return `${resolveVmBasePath(settings, hostInfo)}\\_images`;
}
