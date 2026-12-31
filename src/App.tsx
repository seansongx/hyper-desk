import { useEffect, useState } from "react";
import {
  LockKeyhole,
  Monitor,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AclTable } from "@/components/AclTable";
import { ProxyPanel } from "@/components/ProxyPanel";
import { ResultPanel } from "@/components/ResultPanel";
import { Sidebar } from "@/components/Sidebar";
import { VmHeader } from "@/components/VmHeader";
import {
  ClearAclDialog,
  PreviewAclDialog,
  VerifyExitDialog,
} from "@/components/dialogs/AclDialogs";
import { CreateVmDialog } from "@/components/dialogs/CreateVmDialog";
import { DeleteVmDialog } from "@/components/dialogs/DeleteVmDialog";
import { TurnOffDialog } from "@/components/dialogs/TurnOffDialog";
import { api, isDemoMode } from "@/lib/api";
import { isAccessDeniedError } from "@/lib/rules";
import type {
  DeleteInfo,
  HostInfo,
  ModalKind,
  PowerAction,
  Probes,
  VM,
  View,
} from "@/lib/types";

export function App() {
  const [machines, setMachines] = useState<VM[]>([]);
  const [id, setId] = useState("");
  const [view, setView] = useState<View>();
  const [draft, setDraft] = useState<string[]>([]);
  const [showDefaults, setShowDefaults] = useState(false);

  const [busy, setBusy] = useState("正在发现虚拟机");
  const [error, setError] = useState("");
  const [time, setTime] = useState("");
  const [modal, setModal] = useState<ModalKind>("");

  const [probes, setProbes] = useState<Probes>();
  const [writeStatus, setWriteStatus] = useState("");
  const [exitIp, setExitIp] = useState("");

  const [hostInfo, setHostInfo] = useState<HostInfo>();
  const [deleteInfo, setDeleteInfo] = useState<DeleteInfo>();

  const vm = machines.find((m) => m.id === id);
  const nic = view?.adapters.find((n) => n.connected);
  const needsAccess = !view && isAccessDeniedError(error);

  const sortedDraft = [...draft].sort();
  const currentEndpoints = [...(view?.endpoints ?? [])].sort();
  const sameAsCurrent =
    sortedDraft.length === currentEndpoints.length &&
    sortedDraft.every((item, i) => item === currentEndpoints[i]);
  const activeAdapters = view?.adapters.filter((a) => a.connected) ?? [];
  const canClear =
    activeAdapters.length === 1 && activeAdapters[0].rules.length > 0 && !busy;

  const stamp = () =>
    setTime(new Date().toLocaleTimeString("zh-CN", { hour12: false }));

  function resetResults() {
    setProbes(undefined);
    setExitIp("");
    setWriteStatus("");
  }

  async function refresh(selected?: string, reloadList = false) {
    if (selected && selected !== id) setShowDefaults(false);
    setBusy(selected && !reloadList ? "正在读取规则" : "正在发现虚拟机");
    setError("");
    setView(undefined);
    setDraft([]);
    resetResults();
    setTime("");
    try {
      let key = selected;
      if (!key || reloadList) {
        if (!reloadList) setMachines([]);
        const list = await api.listVms();
        setMachines(list);
        key = (
          list.find((m) => m.id === (selected || id)) ||
          list.find((m) => m.name === "Claude-Seoul") ||
          list[0]
        )?.id;
      }
      setId(key || "");
      if (key) {
        const next = await api.readRules(key);
        setView(next);
        setDraft(next.endpoints);
      }
      stamp();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function openCreate() {
    setError("");
    setBusy("正在读取宿主机信息");
    try {
      const info = await api.hostInfo();
      setHostInfo(info);
      setModal("create");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }

  async function openDelete() {
    if (!id) return;
    setError("");
    setBusy("正在检查虚拟机磁盘");
    try {
      const info = await api.inspectDeleteVm(id);
      setDeleteInfo(info);
      setModal("delete");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }

  async function handlePower(action: PowerAction) {
    if (!id) return;
    setError("");
    setModal("");
    setBusy(
      {
        start: "正在启动虚拟机",
        shutdown: "正在关闭虚拟机",
        turnoff: "正在强制关闭虚拟机",
      }[action],
    );
    try {
      const updated = await api.powerVm(id, action);
      setMachines((prev) =>
        prev.map((m) => (m.id === updated.id ? updated : m)),
      );
      const next = await api.readRules(updated.id);
      setView(next);
      setDraft(next.endpoints);
      stamp();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }

  async function runAclAction(
    action: "preview" | "apply" | "preview_clear" | "clear_rules" | "check_tcp",
  ) {
    setError("");
    setModal("");
    setBusy(
      {
        preview: "正在核对配置",
        apply: "正在写入并检测端口",
        preview_clear: "正在核对配置",
        clear_rules: "正在清除规则",
        check_tcp: "正在检测端口",
      }[action],
    );
    try {
      if (action === "preview") {
        const next = await api.previewAcl(id, sortedDraft);
        if (JSON.stringify(next) !== JSON.stringify(view)) resetResults();
        setView(next);
        setModal("preview");
      } else if (action === "preview_clear") {
        const next = await api.previewClearAcl(id);
        if (JSON.stringify(next) !== JSON.stringify(view)) resetResults();
        setView(next);
        setModal("clear");
      } else if (action === "clear_rules") {
        resetResults();
        const res = await api.clearAcl(id);
        setView(res.view);
        setDraft(res.view.endpoints);
        setWriteStatus("已清除并回读确认");
      } else if (action === "apply") {
        resetResults();
        const res = await api.applyAcl(id, sortedDraft);
        setView(res.view);
        setDraft(res.view.endpoints);
        setProbes(res.probes);
        setWriteStatus("已回读确认");
      } else {
        const res = await api.checkTcp(id);
        if (JSON.stringify(res.view) !== JSON.stringify(view)) resetResults();
        setView(res.view);
        setProbes(res.probes);
      }
      stamp();
    } catch (e) {
      resetResults();
      setError(String(e));
      if (action === "apply" || action === "clear_rules") {
        setWriteStatus("未确认成功");
      }
      try {
        const latest = await api.readRules(id);
        setView(latest);
        if (action === "apply" || action === "clear_rules") {
          setDraft(latest.endpoints);
        }
        stamp();
      } catch {
        setView(undefined);
      }
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <header>
        <div className="brand">
          <span>
            <ShieldCheck size={22} />
          </span>
          VM Proxy Guard
        </div>
        <div className="flex items-center gap-4">
          <small>
            {isDemoMode
              ? "模拟环境 · 不写入宿主机"
              : busy || (time ? "上次刷新  " + time : "")}
          </small>
          <Button variant="outline" disabled={!!busy} onClick={() => refresh()}>
            <RefreshCw className={busy ? "animate-spin" : ""} />
            刷新
          </Button>
        </div>
      </header>
      <div className="layout">
        <Sidebar
          machines={machines}
          selectedId={id}
          disabled={!!busy}
          onSelect={(vmId) => refresh(vmId)}
          onCreate={openCreate}
        />
        <main>
          {error && (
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
                disabled={!!busy}
              >
                重新读取
              </Button>
            </div>
          )}
          {!vm || !view ? (
            <section className="empty">
              <Monitor size={38} />
              {busy || (error ? "无法读取 Hyper-V 配置" : "未发现虚拟机")}
            </section>
          ) : (
            <>
              <VmHeader
                vm={vm}
                view={view}
                disabled={!!busy}
                onPower={handlePower}
                onRequestTurnOff={() => setModal("turnoff")}
                onRequestDelete={openDelete}
              />
              <div className="columns">
                <ProxyPanel
                  view={view}
                  draft={draft}
                  busy={!!busy}
                  sameAsCurrent={sameAsCurrent}
                  canClear={canClear}
                  onDraftChange={setDraft}
                  onPreview={() => runAclAction("preview")}
                  onPreviewClear={() => runAclAction("preview_clear")}
                />
                <ResultPanel
                  view={view}
                  writeStatus={writeStatus}
                  probes={probes}
                  exitIp={exitIp}
                  busy={!!busy}
                  onCheckTcp={() => runAclAction("check_tcp")}
                  onVerifyExit={() => setModal("verify")}
                />
              </div>
              <AclTable
                view={view}
                showDefaults={showDefaults}
                onToggleDefaults={() => setShowDefaults((visible) => !visible)}
              />
              <p className="note">
                <LockKeyhole size={14} />
                白名单对虚拟机内所有进程生效。应用后请在 Clash
                中选择对应节点，并在虚拟机内验证出口。
              </p>
            </>
          )}
        </main>
      </div>

      <PreviewAclDialog
        open={modal === "preview"}
        vm={vm}
        nic={nic}
        view={view}
        currentEndpoints={currentEndpoints}
        targetEndpoints={sortedDraft}
        onClose={() => setModal("")}
        onApply={() => runAclAction("apply")}
      />
      <ClearAclDialog
        open={modal === "clear"}
        vm={vm}
        nic={nic}
        view={view}
        onClose={() => setModal("")}
        onConfirm={() => runAclAction("clear_rules")}
      />
      <CreateVmDialog
        open={modal === "create"}
        hostInfo={hostInfo}
        onClose={() => setModal("")}
        onCreated={async (created) => {
          setModal("");
          await refresh(created.id, true);
        }}
      />
      <DeleteVmDialog
        open={modal === "delete"}
        info={deleteInfo}
        onClose={() => setModal("")}
        onDeleted={async () => {
          setModal("");
          setDeleteInfo(undefined);
          await refresh(undefined, true);
        }}
      />
      <TurnOffDialog
        open={modal === "turnoff"}
        vm={vm}
        disabled={!!busy}
        onClose={() => setModal("")}
        onConfirm={() => handlePower("turnoff")}
      />
      <VerifyExitDialog
        open={modal === "verify"}
        vm={vm}
        currentEndpoints={currentEndpoints}
        onClose={() => setModal("")}
        onRecord={setExitIp}
      />
    </>
  );
}
