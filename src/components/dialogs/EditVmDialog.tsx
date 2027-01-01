import { useEffect, useState } from "react";
import { ShieldAlert, SlidersHorizontal, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IsoPicker } from "@/components/dialogs/IsoPicker";
import { api } from "@/lib/api";
import type { HostInfo, LocalIsoRecord, VM } from "@/lib/types";

type EditVmDialogProps = {
  open: boolean;
  vm?: VM;
  hostInfo?: HostInfo;
  loadingHostInfo?: boolean;
  imagesDir: string;
  localIsos?: LocalIsoRecord[];
  requireRestricted?: boolean;
  onClose: () => void;
  onSaved: (vm: VM, switchChanged: boolean) => Promise<void>;
  onManageImages?: () => void;
};

export function EditVmDialog({
  open,
  vm,
  hostInfo,
  loadingHostInfo = false,
  imagesDir,
  localIsos = [],
  requireRestricted = false,
  onClose,
  onSaved,
  onManageImages,
}: EditVmDialogProps) {
  const [name, setName] = useState("");
  const [cpu, setCpu] = useState("4");
  const [memoryGb, setMemoryGb] = useState("8");
  const [dynamicMemory, setDynamicMemory] = useState(false);
  const [nestedVirtualization, setNestedVirtualization] = useState(false);
  const [tpmEnabled, setTpmEnabled] = useState(false);
  const [switchName, setSwitchName] = useState("");
  const [isoPath, setIsoPath] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !vm) return;
    setName(vm.name);
    setCpu(String(vm.cpu ?? 4));
    setMemoryGb(String(Math.max(1, Math.round(vm.memoryGb ?? 4))));
    setDynamicMemory(Boolean(vm.dynamicMemory));
    setNestedVirtualization(Boolean(vm.nestedVirtualization));
    setTpmEnabled(vm.generation === 2 ? Boolean(vm.tpmEnabled) : false);
    setSwitchName(vm.currentSwitch ?? vm.switches[0] ?? "");
    setIsoPath(vm.isoPath ?? "");
    setError("");
  }, [open, vm]);

  const isRunning = !!vm && vm.state !== "Off";
  const isGen2 = vm?.generation === 2;
  const currentSwitch = vm?.currentSwitch ?? vm?.switches[0] ?? "";
  const switchOptions = hostInfo?.switches ?? [];
  const hasCurrentSwitch =
    !switchName || switchOptions.some((s) => s.name === switchName);

  async function handleSubmit() {
    if (!vm) return;
    setError("");
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("虚拟机名称不能为空");
      return;
    }
    const cpuNum = Number(cpu);
    if (!Number.isInteger(cpuNum) || cpuNum < 1 || cpuNum > 64) {
      setError("CPU 核心数必须是 1 到 64 之间的整数");
      return;
    }
    const memNum = Number(memoryGb);
    if (!Number.isInteger(memNum) || memNum < 1 || memNum > 256) {
      setError("内存大小（GB）必须是 1 到 256 之间的整数");
      return;
    }
    setSubmitting(true);
    try {
      const spec = {
        name: trimmedName,
        cpu: cpuNum,
        memoryGb: memNum,
        dynamicMemory: nestedVirtualization ? false : dynamicMemory,
        nestedVirtualization,
        tpmEnabled: isGen2 ? tpmEnabled : false,
        switchName,
        isoPath: isoPath.trim(),
      };
      const updated = await api.updateVm(vm.id, spec, requireRestricted);
      await onSaved(updated, switchName !== currentSwitch);
    } catch (e) {
      setError(String(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !submitting) onClose();
      }}
    >
      <DialogContent className="create-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SlidersHorizontal size={18} />
            编辑虚拟机配置
          </DialogTitle>
          <DialogDescription>
            {vm?.name}
            {vm?.generation ? ` · 第 ${vm.generation} 代` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="dialog-scroll">
          {error && (
            <div className="dialog-error" role="alert">
              <ShieldAlert size={16} />
              <span>{error}</span>
            </div>
          )}
          {isRunning && (
            <div className="edit-running-note" role="note">
              虚拟机运行中：仅支持切换虚拟交换机和挂载/弹出 ISO
              镜像；修改名称、CPU、内存、嵌套虚拟化或 TPM 2.0 请先关机。
            </div>
          )}
          <div className="vm-form">
            <div className="vm-grid">
              <label>
                虚拟机名称
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如 Win11-Lab"
                  disabled={submitting || isRunning}
                />
              </label>
              <label>
                虚拟交换机
                <select
                  className="field-select"
                  value={switchName}
                  onChange={(e) => setSwitchName(e.target.value)}
                  disabled={submitting}
                >
                  <option value="">
                    {loadingHostInfo && !hostInfo
                      ? "正在加载交换机..."
                      : "暂不连接"}
                  </option>
                  {!hasCurrentSwitch && switchName && (
                    <option value={switchName}>{switchName}</option>
                  )}
                  {switchOptions.map((sw) => (
                    <option key={sw.name} value={sw.name}>
                      {sw.name}（{sw.type}）
                    </option>
                  ))}
                </select>
                {(vm?.switches.length ?? 0) > 1 && (
                  <small className="settings-hint">
                    当前有多块网卡，此处仅修改主网卡（第 1 块）。
                  </small>
                )}
              </label>
            </div>
            <div className="vm-grid">
              <label>
                CPU 核心
                <Input
                  type="number"
                  min={1}
                  max={64}
                  value={cpu}
                  onChange={(e) => setCpu(e.target.value)}
                  disabled={submitting || isRunning}
                />
              </label>
              <label>
                内存（GB）
                <Input
                  type="number"
                  min={1}
                  max={256}
                  value={memoryGb}
                  onChange={(e) => setMemoryGb(e.target.value)}
                  disabled={submitting || isRunning}
                />
              </label>
            </div>

            <div className="vm-checks">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={dynamicMemory}
                  disabled={submitting || isRunning}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setDynamicMemory(checked);
                    if (checked) setNestedVirtualization(false);
                  }}
                />
                <span>启用动态内存（最低 2 GB，最高为上方设定值）</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={nestedVirtualization}
                  disabled={submitting || isRunning}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setNestedVirtualization(checked);
                    if (checked) setDynamicMemory(false);
                  }}
                />
                <span>
                  启用嵌套虚拟化（支持 WSL2 / Docker /
                  Hyper-V；将自动关闭动态内存）
                </span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={isGen2 && tpmEnabled}
                  disabled={submitting || isRunning || !isGen2}
                  onChange={(e) => setTpmEnabled(e.target.checked)}
                />
                <span>
                  启用 TPM 2.0（仅第 2 代虚拟机支持，安装 Windows 11 必需）
                </span>
              </label>
            </div>

            <div className="iso-edit-block">
              <IsoPicker
                imagesDir={imagesDir}
                localIsos={localIsos}
                isoPath={isoPath}
                disabled={submitting}
                onIsoPathChange={setIsoPath}
                onManageImages={onManageImages}
              />
              {isoPath && (
                <div className="iso-eject-row">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={submitting}
                    onClick={() => setIsoPath("")}
                  >
                    <Unplug size={14} />
                    弹出镜像
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button disabled={submitting} onClick={() => void handleSubmit()}>
            {submitting ? "正在保存..." : "保存配置"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
