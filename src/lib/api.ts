import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  CreateVmInput,
  DeleteInfo,
  DeleteVmInput,
  DeleteVmResult,
  HostInfo,
  PowerAction,
  Probes,
  VM,
  View,
} from "./types";

export const isDemoMode = import.meta.env.DEV && !isTauri();

async function call<T>(
  cmd: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  if (isDemoMode) return (await import("../demo")).mock(cmd, args) as T;
  return invoke<T>(cmd, args);
}

export const api = {
  listVms: () => call<VM[]>("list_vms"),
  readRules: (id: string) => call<View>("read_rules", { id }),
  previewAcl: (id: string, targets: string[]) =>
    call<View>("preview", { id, targets }),
  applyAcl: (id: string, targets: string[]) =>
    call<{ view: View; probes: Probes }>("apply", { id, targets }),
  previewClearAcl: (id: string) => call<View>("preview_clear", { id }),
  clearAcl: (id: string) => call<{ view: View }>("clear_rules", { id }),
  checkTcp: (id: string) =>
    call<{ view: View; probes: Probes }>("check_tcp", { id }),
  hostInfo: () => call<HostInfo>("host_info"),
  createVm: (spec: CreateVmInput) => call<VM>("create_vm", { spec }),
  inspectDeleteVm: (id: string) =>
    call<DeleteInfo>("inspect_delete_vm", { id }),
  deleteVm: (input: DeleteVmInput) => call<DeleteVmResult>("delete_vm", input),
  powerVm: (id: string, action: PowerAction) =>
    call<VM>("power_vm", { id, action }),
};
