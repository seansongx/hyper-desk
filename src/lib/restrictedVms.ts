import type { VM } from "./types";

// 记住哪些虚拟机应当限制出站，规则丢失时才能发现。
const STORAGE_KEY = "hyperdesk.restrictedVms.v1";

export function loadRestrictedVms(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

export function saveRestrictedVms(ids: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota errors
  }
}

export function rememberRestricted(
  ids: string[],
  vms: Pick<VM, "id" | "status">[],
): string[] {
  const added = vms
    .filter((vm) => vm.status === "protected" || vm.status === "blocked")
    .map((vm) => vm.id)
    .filter((id) => !ids.includes(id));
  return added.length ? [...ids, ...added] : ids;
}
