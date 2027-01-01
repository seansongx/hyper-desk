import { useEffect, useRef, useState } from "react";
import {
  Download,
  Loader2,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ImagesView } from "@/components/ImagesView";
import { NavSidebar } from "@/components/NavSidebar";
import { SettingsView } from "@/components/SettingsView";
import { VmListView } from "@/components/VmListView";
import { CreateVmDialog } from "@/components/dialogs/CreateVmDialog";
import { DeleteVmDialog } from "@/components/dialogs/DeleteVmDialog";
import { EditVmDialog } from "@/components/dialogs/EditVmDialog";
import { OutboundIpDialog } from "@/components/dialogs/OutboundIpDialog";
import { TurnOffDialog } from "@/components/dialogs/TurnOffDialog";
import { UpdateDialog } from "@/components/dialogs/UpdateDialog";
import { api, isDemoMode } from "@/lib/api";
import { loadLocalIsos, saveLocalIsos } from "@/lib/localImages";
import { isAccessDeniedError, isRestricted } from "@/lib/rules";
import {
  loadRestrictedVms,
  rememberRestricted,
  saveRestrictedVms,
} from "@/lib/restrictedVms";
import {
  loadSettings,
  resolveImagesDir,
  resolveVmBasePath,
  saveSettings,
} from "@/lib/settings";
import type {
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
  DeleteInfo,
  HostInfo,
  LocalIsoRecord,
  ModalKind,
  NavPage,
  PowerAction,
  VM,
  View,
} from "@/lib/types";

export function App() {
  const [activePage, setActivePage] = useState<NavPage>("vms");
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [localIsos, setLocalIsos] = useState<LocalIsoRecord[]>(() =>
    loadLocalIsos(),
  );
  const [machines, setMachines] = useState<VM[]>([]);
  const [restrictedIds, setRestrictedIds] =
    useState<string[]>(loadRestrictedVms);
  const [cachedImageCount, setCachedImageCount] = useState<number>();
  const [refreshing, setRefreshing] = useState(true);
  const [vmBusy, setVmBusy] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [time, setTime] = useState("");
  const [modal, setModal] = useState<ModalKind>("");

  const [hostInfo, setHostInfo] = useState<HostInfo>();
  const [loadingHostInfo, setLoadingHostInfo] = useState(false);
  const [createPreset, setCreatePreset] = useState<{
    isoPath?: string;
    basePath?: string;
  }>();
  const [deleteInfo, setDeleteInfo] = useState<DeleteInfo>();
  const [editTarget, setEditTarget] = useState<VM>();
  const [turnOffTarget, setTurnOffTarget] = useState<VM>();
  const [outboundVm, setOutboundVm] = useState<VM>();

  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo>();
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [updateReady, setUpdateReady] = useState(false);
  const [updateDeferred, setUpdateDeferred] = useState(false);
  const [updateError, setUpdateError] = useState("");
  const [updateProgress, setUpdateProgress] = useState<AppUpdateProgress>();
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [restartingForUpdate, setRestartingForUpdate] = useState(false);
  const [installError, setInstallError] = useState("");
  const downloadingVersionRef = useRef("");
  const promptedVersionRef = useRef("");

  const needsAccess = !machines.length && isAccessDeniedError(error);
  const effectiveVmPath = resolveVmBasePath(settings, hostInfo);
  const effectiveImagesDir = resolveImagesDir(settings, hostInfo);

  const stamp = () =>
    setTime(new Date().toLocaleTimeString("zh-CN", { hour12: false }));

  function setRowBusy(id: string, label: string) {
    setVmBusy((prev) => {
      if (!label) {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: label };
    });
  }

  const busyLabels = Object.values(vmBusy);
  const headerStatus = refreshing
    ? "正在发现虚拟机"
    : busyLabels.length === 1
      ? busyLabels[0]
      : busyLabels.length > 1
        ? `${busyLabels.length} 台虚拟机操作中`
        : time
          ? "上次刷新  " + time
          : "";

  function handleSaveSettings(next: AppSettings) {
    setSettings(next);
    saveSettings(next);
  }

  function handleLocalIsosChange(next: LocalIsoRecord[]) {
    setLocalIsos(next);
    saveLocalIsos(next);
  }

  useEffect(() => saveRestrictedVms(restrictedIds), [restrictedIds]);

  const lostRestriction = machines.filter(
    (m) => m.restricted === false && restrictedIds.includes(m.id),
  );

  function forgetRestricted(vmId: string) {
    setRestrictedIds((prev) => prev.filter((id) => id !== vmId));
  }

  function showMachines(list: VM[]) {
    setMachines(list);
    setRestrictedIds((prev) => rememberRestricted(prev, list));
  }

  function openOutbound(target: VM) {
    setOutboundVm(target);
    setModal("outbound");
  }

  function syncVmProtection(vmId: string, nextView: View) {
    setRestrictedIds((prev) =>
      rememberRestricted(prev, [{ id: vmId, status: nextView.status }]),
    );
    setMachines((prev) =>
      prev.map((m) =>
        m.id === vmId
          ? {
              ...m,
              status: nextView.status,
              endpoints: nextView.endpoints,
              restricted: isRestricted(nextView),
              spares: nextView.spares ?? [],
            }
          : m,
      ),
    );
  }

  async function preloadHostInfo() {
    setLoadingHostInfo(true);
    try {
      const info = await api.hostInfo();
      setHostInfo(info);
    } catch {
      // Keep silent during background preload
    } finally {
      setLoadingHostInfo(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    api
      .listCachedImages(effectiveImagesDir)
      .then((catalog) => {
        if (cancelled) return;
        const seen = new Set(
          catalog.cachedIsos.map((c) => c.path.trim().toLowerCase()),
        );
        const uniqueLocalCount = localIsos.filter(
          (l) => !seen.has(l.path.trim().toLowerCase()),
        ).length;
        setCachedImageCount(catalog.cachedIsos.length + uniqueLocalCount);
      })
      .catch(() => {
        if (!cancelled) setCachedImageCount(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveImagesDir, localIsos]);

  async function refresh() {
    setRefreshing(true);
    setError("");
    setTime("");
    try {
      showMachines(await api.listVms());
      stamp();
      void preloadHostInfo();
    } catch (e) {
      setError(String(e));
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function startBackgroundDownload(info: AppUpdateInfo, manual = false) {
    if (!info.hasUpdate || !info.assetName) return;
    if (downloadingVersionRef.current === info.latestVersion) return;

    downloadingVersionRef.current = info.latestVersion;
    setDownloadingUpdate(true);
    setInstallError("");
    if (manual) setUpdateError("");
    setUpdateProgress({
      stage: "downloading",
      downloaded: 0,
      total: info.assetSize,
      speed: 0,
      percent: 0,
    });

    try {
      const res = await api.downloadAppUpdate();
      if (res.ready) {
        setUpdateReady(true);
        setUpdateDeferred(Boolean(res.deferred));
        setUpdateError("");
        setInstallError("");
        if (manual || promptedVersionRef.current !== info.latestVersion) {
          promptedVersionRef.current = info.latestVersion;
          setModal("update");
        }
      }
    } catch (e) {
      setUpdateProgress(undefined);
      if (manual) {
        const msg = String(e);
        setInstallError(msg);
        setUpdateError(msg);
      }
    } finally {
      downloadingVersionRef.current = "";
      setDownloadingUpdate(false);
    }
  }

  async function checkUpdate(manual = false) {
    setCheckingUpdate(true);
    if (manual) setUpdateError("");
    try {
      const info = await api.checkAppUpdate();
      setUpdateInfo(info);
      setUpdateError("");

      if (info.hasUpdate && info.assetName) {
        if (info.ready) {
          setUpdateReady(true);
          setUpdateDeferred(Boolean(info.deferred));
          if (
            manual ||
            (!info.deferred &&
              promptedVersionRef.current !== info.latestVersion)
          ) {
            promptedVersionRef.current = info.latestVersion;
            setModal("update");
          }
        } else {
          setUpdateReady(false);
          setUpdateDeferred(false);
          void startBackgroundDownload(info, manual);
        }
      } else {
        setUpdateReady(false);
        setUpdateDeferred(false);
      }
    } catch (e) {
      if (manual) {
        setUpdateError(String(e));
      }
    } finally {
      setCheckingUpdate(false);
    }
  }

  useEffect(() => {
    void checkUpdate(false);
  }, []);

  useEffect(() => {
    let dispose: (() => void) | undefined;
    void api
      .onAppUpdateProgress((progress) => {
        setUpdateProgress(progress);
        if (progress.stage === "ready") {
          setUpdateReady(true);
        }
      })
      .then((unlisten) => {
        dispose = unlisten;
      });
    return () => {
      dispose?.();
    };
  }, []);

  async function handleDeferUpdate() {
    setModal("");
    setInstallError("");
    if (!updateReady) return;
    try {
      await api.deferAppUpdate();
      setUpdateDeferred(true);
    } catch {
      // Keep silent when deferring
    }
  }

  async function handleInstallUpdate() {
    setInstallError("");
    setInstallingUpdate(true);
    setUpdateProgress({
      stage: "installing",
      downloaded: updateInfo?.assetSize ?? 100,
      total: updateInfo?.assetSize ?? 100,
      speed: 0,
      percent: 100,
    });
    try {
      const res = await api.installAppUpdate();
      if (res.restarting) {
        setRestartingForUpdate(true);
      }
    } catch (e) {
      setInstallError(String(e));
      setUpdateProgress(undefined);
    } finally {
      setInstallingUpdate(false);
    }
  }

  function handleOpenReleasePage(url?: string) {
    void api.openReleasePage(url).catch((e) => {
      setInstallError(String(e));
    });
  }

  function openCreate(preset?: { isoPath?: string; basePath?: string }) {
    setError("");
    setCreatePreset(preset);
    setModal("create");
    if (!hostInfo && !loadingHostInfo) {
      void preloadHostInfo();
    }
  }

  function openEditConfig(target: VM) {
    setError("");
    setEditTarget(target);
    setModal("edit");
    if (!hostInfo && !loadingHostInfo) {
      void preloadHostInfo();
    }
  }

  async function openDelete(targetId: string) {
    setError("");
    setRowBusy(targetId, "正在检查磁盘");
    try {
      const info = await api.inspectDeleteVm(targetId);
      setDeleteInfo(info);
      setModal("delete");
    } catch (e) {
      setError(String(e));
    } finally {
      setRowBusy(targetId, "");
    }
  }

  async function handleToggleTpm(targetId: string, enabled: boolean) {
    setError("");
    setRowBusy(targetId, enabled ? "正在开启 TPM" : "正在关闭 TPM");
    try {
      const updated = await api.setTpm(targetId, enabled);
      setMachines((prev) =>
        prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
      );
      stamp();
    } catch (e) {
      setError(String(e));
    } finally {
      setRowBusy(targetId, "");
    }
  }

  async function handleConnect(targetId: string) {
    setError("");
    setRowBusy(targetId, "正在打开窗口");
    try {
      await api.connectVm(targetId);
    } catch (e) {
      setError(String(e));
    } finally {
      setRowBusy(targetId, "");
    }
  }

  async function handlePower(targetId: string, action: PowerAction) {
    setError("");
    setModal("");
    setTurnOffTarget(undefined);
    setRowBusy(
      targetId,
      {
        start: "正在启动",
        shutdown: "正在关闭",
        turnoff: "正在强制关闭",
      }[action],
    );
    try {
      const updated = await api.powerVm(
        targetId,
        action,
        restrictedIds.includes(targetId),
      );
      setMachines((prev) =>
        prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
      );
      stamp();
    } catch (e) {
      setError(String(e));
      if (action === "start" && restrictedIds.includes(targetId)) {
        // 规则可能是上次刷新之后丢的，重新读取才能显示提醒
        await api
          .listVms()
          .then(showMachines)
          .catch(() => {});
      }
    } finally {
      setRowBusy(targetId, "");
    }
  }

  async function handleToggleNestedVirt(targetId: string, enabled: boolean) {
    setError("");
    setRowBusy(targetId, enabled ? "正在开启嵌套" : "正在关闭嵌套");
    try {
      const updated = await api.setNestedVirt(targetId, enabled);
      setMachines((prev) =>
        prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
      );
      stamp();
    } catch (e) {
      setError(String(e));
    } finally {
      setRowBusy(targetId, "");
    }
  }

  return (
    <>
      <header>
        <div className="brand">
          <span>
            <ShieldCheck size={22} />
          </span>
          HyperDesk
        </div>
        <div className="flex items-center gap-4">
          <small>{isDemoMode ? "模拟环境 · 不写入宿主机" : headerStatus}</small>
          {updateInfo?.hasUpdate && (
            <Button
              variant={updateReady ? "default" : "outline"}
              className="update-header-btn"
              onClick={() => {
                setInstallError("");
                setModal("update");
              }}
            >
              {updateReady ? (
                <RotateCw size={15} />
              ) : downloadingUpdate ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Download size={15} />
              )}
              {updateReady
                ? `重启安装 v${updateInfo.latestVersion}`
                : downloadingUpdate
                  ? `下载新版本 v${updateInfo.latestVersion}${typeof updateProgress?.percent === "number" ? ` (${Math.round(updateProgress.percent)}%)` : ""}`
                  : `发现新版本 v${updateInfo.latestVersion}`}
            </Button>
          )}
          <Button
            variant="outline"
            disabled={refreshing}
            onClick={() => refresh()}
          >
            <RefreshCw className={refreshing ? "animate-spin" : ""} />
            刷新
          </Button>
        </div>
      </header>

      <div className="app-shell">
        <NavSidebar
          activePage={activePage}
          vmCount={machines.length}
          cachedImageCount={cachedImageCount}
          onSelect={setActivePage}
        />

        <main className="page">
          {error && activePage === "vms" && (
            <div className="warning" role="alert">
              <ShieldAlert size={18} />
              {needsAccess ? (
                <div>
                  <strong>当前进程无法读取 Hyper-V</strong>
                  <p>
                    {import.meta.env.DEV
                      ? "请确认 Windows 管理员授权，或直接双击发布版 EXE。"
                      : "请联系管理员检查宿主机的 Hyper-V 授权策略。"}
                  </p>
                  <details>
                    <summary>原始错误</summary>
                    {error}
                  </details>
                </div>
              ) : (
                <div>{error}</div>
              )}
              <Button
                variant="outline"
                onClick={() => refresh()}
                disabled={refreshing}
              >
                重新读取
              </Button>
            </div>
          )}

          {activePage === "vms" &&
            lostRestriction.map((m) => (
              <div className="warning" role="alert" key={m.id}>
                <ShieldAlert size={18} />
                <div>
                  <strong>「{m.name}」的出站限制已失效</strong>
                  <p>
                    它原本只能访问指定的
                    IP，但现在的网卡没有完整的限制规则，可能直接联网。恢复限制前，HyperDesk
                    不会启动它。
                  </p>
                </div>
                <div className="warning-actions">
                  <Button onClick={() => openOutbound(m)}>重新设置</Button>
                  <Button
                    variant="outline"
                    onClick={() => forgetRestricted(m.id)}
                  >
                    不再要求限制
                  </Button>
                </div>
              </div>
            ))}

          {activePage === "vms" ? (
            <VmListView
              machines={machines}
              refreshing={refreshing}
              vmBusy={vmBusy}
              onEditConfig={openEditConfig}
              onOpenOutbound={openOutbound}
              onCreate={() => openCreate()}
              onPower={handlePower}
              onConnect={handleConnect}
              onToggleNestedVirt={handleToggleNestedVirt}
              onToggleTpm={handleToggleTpm}
              onRequestTurnOff={(target) => {
                setTurnOffTarget(target);
                setModal("turnoff");
              }}
              onRequestDelete={openDelete}
            />
          ) : activePage === "images" ? (
            <ImagesView
              imagesDir={effectiveImagesDir}
              localIsos={localIsos}
              onLocalIsosChange={handleLocalIsosChange}
              onCacheCountChange={setCachedImageCount}
              onCreateWithIso={(isoPath) =>
                openCreate({ isoPath, basePath: effectiveVmPath })
              }
            />
          ) : (
            <SettingsView
              settings={settings}
              hostInfo={hostInfo}
              onSave={handleSaveSettings}
              updateInfo={updateInfo}
              checkingUpdate={checkingUpdate}
              downloadingUpdate={downloadingUpdate}
              updateReady={updateReady}
              updateDeferred={updateDeferred}
              updateError={updateError}
              onCheckUpdate={() => void checkUpdate(true)}
              onOpenUpdateDialog={() => {
                setInstallError("");
                setModal("update");
              }}
              onOpenReleasePage={handleOpenReleasePage}
            />
          )}
        </main>
      </div>

      <CreateVmDialog
        open={modal === "create"}
        hostInfo={hostInfo}
        loadingHostInfo={loadingHostInfo}
        settings={settings}
        imagesDir={effectiveImagesDir}
        localIsos={localIsos}
        initialIsoPath={createPreset?.isoPath}
        initialBasePath={createPreset?.basePath}
        onClose={() => {
          setModal("");
          setCreatePreset(undefined);
        }}
        onCreated={async () => {
          setModal("");
          setCreatePreset(undefined);
          setActivePage("vms");
          await refresh();
        }}
        onManageImages={() => {
          setModal("");
          setCreatePreset(undefined);
          setActivePage("images");
        }}
      />
      <EditVmDialog
        open={modal === "edit"}
        vm={editTarget}
        hostInfo={hostInfo}
        loadingHostInfo={loadingHostInfo}
        imagesDir={effectiveImagesDir}
        localIsos={localIsos}
        requireRestricted={
          !!editTarget && restrictedIds.includes(editTarget.id)
        }
        onClose={() => {
          setModal("");
          setEditTarget(undefined);
        }}
        onSaved={async (updated, switchChanged) => {
          setMachines((prev) =>
            prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
          );
          setModal("");
          setEditTarget(undefined);
          stamp();
          if (switchChanged) {
            await refresh();
          }
        }}
        onManageImages={() => {
          setModal("");
          setEditTarget(undefined);
          setActivePage("images");
        }}
      />
      <DeleteVmDialog
        open={modal === "delete"}
        info={deleteInfo}
        onClose={() => setModal("")}
        onDeleted={async () => {
          if (deleteInfo) forgetRestricted(deleteInfo.id);
          setModal("");
          setDeleteInfo(undefined);
          await refresh();
        }}
      />
      <TurnOffDialog
        open={modal === "turnoff"}
        vm={turnOffTarget}
        disabled={!!turnOffTarget && !!vmBusy[turnOffTarget.id]}
        onClose={() => {
          setModal("");
          setTurnOffTarget(undefined);
        }}
        onConfirm={() => {
          if (turnOffTarget) void handlePower(turnOffTarget.id, "turnoff");
        }}
      />
      <OutboundIpDialog
        open={modal === "outbound"}
        vm={outboundVm}
        onClose={() => {
          setModal("");
          setOutboundVm(undefined);
        }}
        onSyncProtection={syncVmProtection}
        onCleared={forgetRestricted}
      />
      <UpdateDialog
        open={modal === "update"}
        info={updateInfo}
        progress={updateProgress}
        downloading={downloadingUpdate}
        ready={updateReady}
        deferred={updateDeferred}
        installing={installingUpdate}
        restarting={restartingForUpdate}
        error={installError}
        onClose={() => {
          setModal("");
          setInstallError("");
        }}
        onDefer={() => void handleDeferUpdate()}
        onDownload={() => {
          if (updateInfo) void startBackgroundDownload(updateInfo, true);
        }}
        onInstall={() => void handleInstallUpdate()}
        onOpenReleasePage={handleOpenReleasePage}
      />
    </>
  );
}
