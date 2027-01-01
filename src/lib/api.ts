import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppUpdateInfo,
  AppUpdateProgress,
  CreateVmInput,
  DeferUpdateResult,
  DeleteInfo,
  DeleteVmInput,
  DeleteVmResult,
  DownloadProgress,
  DownloadResult,
  DownloadUpdateResult,
  HostInfo,
  ImageCatalog,
  ImageRegion,
  InspectedIso,
  InstallUpdateResult,
  MirrorSource,
  PowerAction,
  Probes,
  UpdateVmInput,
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
  previewAcl: (id: string, targets: string[], allowDhcp = true) =>
    call<View>("preview", { id, targets, allowDhcp }),
  applyAcl: (id: string, targets: string[], allowDhcp = true) =>
    call<{ view: View; probes: Probes }>("apply", { id, targets, allowDhcp }),
  previewClearAcl: (id: string) => call<View>("preview_clear", { id }),
  clearAcl: (id: string) => call<{ view: View }>("clear_rules", { id }),
  checkTcp: (id: string) =>
    call<{ view: View; probes: Probes }>("check_tcp", { id }),
  hostInfo: () => call<HostInfo>("host_info"),
  listVhds: () => call<string[]>("list_vhds"),
  createVm: (spec: CreateVmInput) => call<VM>("create_vm", { spec }),
  updateVm: (id: string, spec: UpdateVmInput, requireRestricted = false) =>
    call<VM>("update_vm", { id, spec, requireRestricted }),
  inspectDeleteVm: (id: string) =>
    call<DeleteInfo>("inspect_delete_vm", { id }),
  deleteVm: (input: DeleteVmInput) => call<DeleteVmResult>("delete_vm", input),
  powerVm: (id: string, action: PowerAction, requireRestricted = false) =>
    call<VM>("power_vm", { id, action, requireRestricted }),
  connectVm: (id: string) => call<VM>("connect_vm", { id }),
  setNestedVirt: (id: string, enabled: boolean) =>
    call<VM>("set_nested_virt", { id, enabled }),
  setTpm: (id: string, enabled: boolean) =>
    call<VM>("set_tpm", { id, enabled }),
  listCachedImages: (imagesDir: string) =>
    call<ImageCatalog>("list_cached_images", { imagesDir }),
  startImageDownload: (
    regionOrId: string,
    imagesDir: string,
    url = "",
    source: MirrorSource = "mirror",
  ) =>
    call<DownloadResult>("start_image_download", {
      region: regionOrId,
      imagesDir,
      url,
      source,
    }),
  cancelImageDownload: () =>
    call<{ cancelled: boolean }>("cancel_image_download"),
  openDownloadPage: (region: ImageRegion, imagesDir: string) =>
    call<{ opened: boolean }>("open_download_page", { region, imagesDir }),
  deleteCachedImage: (imagesDir: string, fileName: string) =>
    call<{ deleted: boolean; fileName: string }>("delete_cached_image", {
      imagesDir,
      fileName,
    }),
  openImagesDir: (imagesDir: string) =>
    call<{ opened: boolean; path: string }>("open_images_dir", { imagesDir }),
  pickLocalIso: (multiple = true) =>
    call<{ files: InspectedIso[] }>("pick_local_iso", { multiple }),
  inspectLocalIsos: (paths: string[]) =>
    call<InspectedIso[]>("inspect_local_isos", { paths }),
  onImageDownloadCaptured: async (
    handler: (payload: { region: ImageRegion; url: string }) => void,
  ): Promise<() => void> => {
    if (isDemoMode) {
      const listener = (event: Event) => {
        handler(
          (event as CustomEvent<{ region: ImageRegion; url: string }>).detail,
        );
      };
      window.addEventListener("demo-iso-download-captured", listener);
      return () =>
        window.removeEventListener("demo-iso-download-captured", listener);
    }
    return listen<{ region: ImageRegion; url: string }>(
      "iso-download-captured",
      (event) => {
        handler(event.payload);
      },
    );
  },
  onImageDownloadProgress: async (
    handler: (progress: DownloadProgress) => void,
  ): Promise<() => void> => {
    if (isDemoMode) {
      const listener = (event: Event) => {
        handler((event as CustomEvent<DownloadProgress>).detail);
      };
      window.addEventListener("demo-iso-download-progress", listener);
      return () =>
        window.removeEventListener("demo-iso-download-progress", listener);
    }
    return listen<DownloadProgress>("iso-download-progress", (event) => {
      handler(event.payload);
    });
  },
  checkAppUpdate: () => call<AppUpdateInfo>("check_app_update"),
  downloadAppUpdate: () => call<DownloadUpdateResult>("download_app_update"),
  deferAppUpdate: () => call<DeferUpdateResult>("defer_app_update"),
  installAppUpdate: () => call<InstallUpdateResult>("install_app_update"),
  openReleasePage: (url?: string) =>
    call<{ opened: boolean }>("open_release_page", { url }),
  onAppUpdateProgress: async (
    handler: (progress: AppUpdateProgress) => void,
  ): Promise<() => void> => {
    if (isDemoMode) {
      const listener = (event: Event) => {
        handler((event as CustomEvent<AppUpdateProgress>).detail);
      };
      window.addEventListener("demo-app-update-progress", listener);
      return () =>
        window.removeEventListener("demo-app-update-progress", listener);
    }
    return listen<AppUpdateProgress>("app-update-progress", (event) => {
      handler(event.payload);
    });
  },
};
