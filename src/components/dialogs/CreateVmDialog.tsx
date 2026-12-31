import { useEffect, useRef, useState } from "react";
import { ShieldAlert } from "lucide-react";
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
import { api } from "@/lib/api";
import { IsoPicker } from "@/components/dialogs/IsoPicker";
import type {
  AppSettings,
  DiskMode,
  HostInfo,
  LocalIsoRecord,
  VM,
} from "@/lib/types";

type CreateVmDialogProps = {
  open: boolean;
  hostInfo?: HostInfo;
  loadingHostInfo?: boolean;
  settings: AppSettings;
  imagesDir: string;
  localIsos?: LocalIsoRecord[];
  initialIsoPath?: string;
  initialBasePath?: string;
  onClose: () => void;
  onCreated: (vm: VM) => Promise<void>;
  onManageImages?: () => void;
};

export function CreateVmDialog({
  open,
  hostInfo,
  loadingHostInfo = false,
  settings,
  imagesDir,
  localIsos = [],
  initialIsoPath = "",
  initialBasePath = "",
  onClose,
  onCreated,
  onManageImages,
}: CreateVmDialogProps) {
  const [name, setName] = useState("");
  const [generation, setGeneration] = useState(2);
  const [cpu, setCpu] = useState("4");
  const [memoryGb, setMemoryGb] = useState("8");
  const [dynamicMemory, setDynamicMemory] = useState(false);
  const [nestedVirtualization, setNestedVirtualization] = useState(false);
  const [tpmEnabled, setTpmEnabled] = useState(true);
  const [switchName, setSwitchName] = useState("");
  const [basePath, setBasePath] = useState("");
  const [diskMode, setDiskMode] = useState<DiskMode>("blank");
  const [diskGb, setDiskGb] = useState("60");
  const [sourceVhd, setSourceVhd] = useState("");
  const [isoPath, setIsoPath] = useState("");
  const [existingVhds, setExistingVhds] = useState<string[]>([]);
  const [loadingVhds, setLoadingVhds] = useState(false);
  const [vhdsLoaded, setVhdsLoaded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const touchedRef = useRef({ switchName: false, basePath: false, cpu: false });

  useEffect(() => {
    if (!open) return;
    const preferredBase = initialBasePath || settings.vmBasePath.trim();
    const preferredSwitch = settings.defaultSwitch.trim();
    touchedRef.current = {
      switchName: !!preferredSwitch,
      basePath: !!preferredBase,
      cpu: true,
    };
    setName("");
    setGeneration(settings.defaultGeneration);
    setCpu(String(settings.defaultCpu));
    setMemoryGb(String(settings.defaultMemoryGb));
    setDynamicMemory(settings.defaultDynamicMemory);
    setNestedVirtualization(settings.defaultNestedVirtualization);
    setTpmEnabled(
      settings.defaultGeneration === 2 ? settings.defaultTpmEnabled : false,
    );
    setSwitchName(
      preferredSwitch ||
        hostInfo?.switches.find((s) => s.name === "Default Switch")?.name ||
        hostInfo?.switches[0]?.name ||
        "",
    );
    setBasePath(preferredBase || hostInfo?.defaultPath || "");
    setDiskMode("blank");
    setDiskGb(String(settings.defaultDiskGb));
    setSourceVhd("");
    setIsoPath(initialIsoPath);
    setExistingVhds([]);
    setVhdsLoaded(false);
    setLoadingVhds(false);
    setError("");
  }, [open, initialIsoPath, initialBasePath, settings]);

  // Fill defaults asynchronously if hostInfo finishes loading after dialog opens.
  useEffect(() => {
    if (!open || !hostInfo) return;
    if (!touchedRef.current.cpu) {
      setCpu(String(Math.min(4, hostInfo.maxCpu)));
    }
    if (!touchedRef.current.switchName) {
      setSwitchName(
        hostInfo.switches.find((s) => s.name === "Default Switch")?.name ??
          hostInfo.switches[0]?.name ??
          "",
      );
    }
    if (!touchedRef.current.basePath && hostInfo.defaultPath) {
      setBasePath(hostInfo.defaultPath);
    }
  }, [open, hostInfo]);

  // Lazily scan existing VM disks only when copy/diff mode is selected.
  useEffect(() => {
    if (!open || diskMode === "blank" || vhdsLoaded || loadingVhds) return;
    let cancelled = false;
    setLoadingVhds(true);
    api
      .listVhds()
      .then((list) => {
        if (!cancelled) {
          setExistingVhds(list);
          setVhdsLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) setVhdsLoaded(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingVhds(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, diskMode, vhdsLoaded, loadingVhds]);

  async function handleSubmit() {
    setError("");
    setSubmitting(true);
    try {
      const created = await api.createVm({
        name: name.trim(),
        generation,
        cpu: Number(cpu),
        memoryGb: Number(memoryGb),
        dynamicMemory: nestedVirtualization ? false : dynamicMemory,
        nestedVirtualization,
        tpmEnabled: generation === 2 && tpmEnabled,
        switchName,
        basePath: basePath.trim(),
        diskMode,
        diskGb: Number(diskGb || 60),
        sourceVhd: sourceVhd.trim(),
        isoPath: isoPath.trim(),
      });
      await onCreated(created);
    } catch (e) {
      setError(String(e));
    } finally {
      setSubmitting(false);
    }
  }

  const previewVmDir = basePath.trim()
    ? `${basePath.trim().replace(/\\+$/, "")}\\${name.trim() || "<虚拟机名称>"}`
    : "";

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !submitting) onClose();
      }}
    >
      <DialogContent className="create-dialog">
        <DialogHeader>
          <DialogTitle>新建虚拟机</DialogTitle>
          <DialogDescription>
            创建 Hyper-V
            虚拟机。默认不写入访问控制规则，创建后可单独启用白名单。
          </DialogDescription>
        </DialogHeader>
        <div className="dialog-scroll">
          {error && (
            <div className="dialog-error" role="alert">
              <ShieldAlert size={16} />
              <span>{error}</span>
            </div>
          )}
          <div className="vm-form">
            <div className="vm-grid">
              <label>
                虚拟机名称
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如 Claude-Tokyo"
                  disabled={submitting}
                />
              </label>
              <label>
                虚拟交换机
                <select
                  className="field-select"
                  value={switchName}
                  onChange={(e) => {
                    touchedRef.current.switchName = true;
                    setSwitchName(e.target.value);
                  }}
                  disabled={submitting}
                >
                  <option value="">
                    {loadingHostInfo && !hostInfo
                      ? "正在加载交换机..."
                      : "暂不连接"}
                  </option>
                  {(hostInfo?.switches ?? []).map((sw) => (
                    <option key={sw.name} value={sw.name}>
                      {sw.name}（{sw.type}）
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="vm-grid vm-grid-3">
              <label>
                代数
                <select
                  className="field-select"
                  value={generation}
                  onChange={(e) => {
                    const nextGen = Number(e.target.value);
                    setGeneration(nextGen);
                    setTpmEnabled(
                      nextGen === 2 ? settings.defaultTpmEnabled : false,
                    );
                  }}
                  disabled={submitting}
                >
                  <option value={2}>第 2 代（推荐）</option>
                  <option value={1}>第 1 代</option>
                </select>
              </label>
              <label>
                CPU 核心
                <Input
                  type="number"
                  min={1}
                  max={64}
                  value={cpu}
                  onChange={(e) => {
                    touchedRef.current.cpu = true;
                    setCpu(e.target.value);
                  }}
                  disabled={submitting}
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
                  disabled={submitting}
                />
              </label>
            </div>
            <label className="check-row">
              <input
                type="checkbox"
                checked={dynamicMemory}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setDynamicMemory(checked);
                  if (checked) setNestedVirtualization(false);
                }}
                disabled={submitting}
              />
              <span>启用动态内存（最低 2 GB，最高为上方设定值）</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={nestedVirtualization}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setNestedVirtualization(checked);
                  if (checked) setDynamicMemory(false);
                }}
                disabled={submitting}
              />
              <span>
                启用嵌套虚拟化（支持 WSL2 / Docker /
                Hyper-V；将自动关闭动态内存）
              </span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={generation === 2 && tpmEnabled}
                disabled={submitting || generation !== 2}
                onChange={(e) => setTpmEnabled(e.target.checked)}
              />
              <span>启用 TPM 2.0（仅第 2 代支持，安装 Windows 11 必需）</span>
            </label>
            <label>
              保存目录
              <Input
                value={basePath}
                onChange={(e) => {
                  touchedRef.current.basePath = true;
                  setBasePath(e.target.value);
                }}
                placeholder={
                  loadingHostInfo && !hostInfo
                    ? "正在读取默认目录..."
                    : "例如 D:\\Dev\\VMs"
                }
                disabled={submitting}
              />
            </label>
            {previewVmDir && (
              <small className="vm-path-preview">
                将创建于：<code>{previewVmDir}</code>
              </small>
            )}
            {(hostInfo?.suggestedPaths ?? []).length > 0 && (
              <div className="path-chips">
                {hostInfo?.suggestedPaths.map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      touchedRef.current.basePath = true;
                      setBasePath(p);
                    }}
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}
            <div>
              <span className="field-label">虚拟硬盘</span>
              <div
                className="mode-tabs"
                role="tablist"
                aria-label="虚拟硬盘模式"
              >
                {(
                  [
                    ["blank", "新建空白盘"],
                    ["copy", "复制已有 VHDX"],
                    ["diff", "基于 VHDX 差分盘"],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={diskMode === mode}
                    className={diskMode === mode ? "active" : ""}
                    disabled={submitting}
                    onClick={() => setDiskMode(mode)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {diskMode === "blank" ? (
              <div className="vm-form-sub">
                <label>
                  动态盘上限（GB）
                  <Input
                    type="number"
                    min={10}
                    max={4096}
                    value={diskGb}
                    onChange={(e) => setDiskGb(e.target.value)}
                    disabled={submitting}
                  />
                </label>
                <IsoPicker
                  imagesDir={imagesDir}
                  localIsos={localIsos}
                  isoPath={isoPath}
                  disabled={submitting}
                  onIsoPathChange={setIsoPath}
                  onManageImages={onManageImages}
                />
              </div>
            ) : (
              <div className="vm-form-sub">
                {(loadingVhds || existingVhds.length > 0) && (
                  <label>
                    从现有虚拟机磁盘选择
                    <select
                      className="field-select"
                      value={existingVhds.includes(sourceVhd) ? sourceVhd : ""}
                      onChange={(e) => {
                        if (e.target.value) setSourceVhd(e.target.value);
                      }}
                      disabled={submitting || loadingVhds}
                    >
                      <option value="">
                        {loadingVhds
                          ? "正在扫描现有虚拟机磁盘..."
                          : "手动输入或选择已有 VHDX"}
                      </option>
                      {existingVhds.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  {diskMode === "diff" ? "父 VHDX 路径" : "源 VHDX 路径"}
                  <Input
                    value={sourceVhd}
                    onChange={(e) => setSourceVhd(e.target.value)}
                    placeholder="输入 .vhdx 完整路径"
                    disabled={submitting}
                  />
                </label>
                <small>
                  {diskMode === "diff"
                    ? "差分盘创建速度快、占用空间小；请保持源虚拟机处于关机状态且不要修改父磁盘。"
                    : "将完整复制源虚拟硬盘（源虚拟机需处于关机状态），复制完成后相互独立。"}
                </small>
              </div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button
            disabled={
              submitting ||
              !name.trim() ||
              !basePath.trim() ||
              (diskMode !== "blank" && !sourceVhd.trim())
            }
            onClick={handleSubmit}
          >
            {submitting ? "正在创建..." : "创建虚拟机"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
