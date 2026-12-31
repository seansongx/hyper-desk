import { useEffect, useState } from "react";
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
import type { DiskMode, HostInfo, VM } from "@/lib/types";

type CreateVmDialogProps = {
  open: boolean;
  hostInfo?: HostInfo;
  onClose: () => void;
  onCreated: (vm: VM) => Promise<void>;
};

export function CreateVmDialog({
  open,
  hostInfo,
  onClose,
  onCreated,
}: CreateVmDialogProps) {
  const [name, setName] = useState("");
  const [generation, setGeneration] = useState(2);
  const [cpu, setCpu] = useState("4");
  const [memoryGb, setMemoryGb] = useState("8");
  const [dynamicMemory, setDynamicMemory] = useState(false);
  const [switchName, setSwitchName] = useState("");
  const [basePath, setBasePath] = useState("");
  const [diskMode, setDiskMode] = useState<DiskMode>("blank");
  const [diskGb, setDiskGb] = useState("60");
  const [sourceVhd, setSourceVhd] = useState("");
  const [isoPath, setIsoPath] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !hostInfo) return;
    setName("");
    setGeneration(2);
    setCpu(String(Math.min(4, hostInfo.maxCpu)));
    setMemoryGb("8");
    setDynamicMemory(false);
    setSwitchName(
      hostInfo.switches.find((s) => s.name === "Default Switch")?.name ??
        hostInfo.switches[0]?.name ??
        "",
    );
    setBasePath(hostInfo.defaultPath);
    setDiskMode("blank");
    setDiskGb("60");
    setSourceVhd("");
    setIsoPath("");
    setError("");
  }, [open, hostInfo]);

  async function handleSubmit() {
    setError("");
    setSubmitting(true);
    try {
      const created = await api.createVm({
        name: name.trim(),
        generation,
        cpu: Number(cpu),
        memoryGb: Number(memoryGb),
        dynamicMemory,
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
                onChange={(e) => setSwitchName(e.target.value)}
                disabled={submitting}
              >
                <option value="">暂不连接</option>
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
                onChange={(e) => setGeneration(Number(e.target.value))}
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
                onChange={(e) => setCpu(e.target.value)}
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
              onChange={(e) => setDynamicMemory(e.target.checked)}
              disabled={submitting}
            />
            <span>启用动态内存（最低 2 GB，最高为上方设定值）</span>
          </label>
          <label>
            保存目录
            <Input
              value={basePath}
              onChange={(e) => setBasePath(e.target.value)}
              placeholder="例如 D:\Dev\VMs"
              disabled={submitting}
            />
          </label>
          {(hostInfo?.suggestedPaths ?? []).length > 0 && (
            <div className="path-chips">
              {hostInfo?.suggestedPaths.map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={submitting}
                  onClick={() => setBasePath(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          )}
          <div>
            <span className="field-label">虚拟硬盘</span>
            <div className="mode-tabs" role="tablist" aria-label="虚拟硬盘模式">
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
            <div className="vm-grid">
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
              <label>
                安装 ISO（可选）
                <Input
                  value={isoPath}
                  onChange={(e) => setIsoPath(e.target.value)}
                  placeholder="例如 D:\ISO\windows.iso"
                  disabled={submitting}
                />
              </label>
            </div>
          ) : (
            <div className="vm-form-sub">
              {(hostInfo?.existingVhds ?? []).length > 0 && (
                <label>
                  从现有虚拟机磁盘选择
                  <select
                    className="field-select"
                    value={
                      hostInfo?.existingVhds.includes(sourceVhd)
                        ? sourceVhd
                        : ""
                    }
                    onChange={(e) => {
                      if (e.target.value) setSourceVhd(e.target.value);
                    }}
                    disabled={submitting}
                  >
                    <option value="">手动输入或选择已有 VHDX</option>
                    {hostInfo?.existingVhds.map((p) => (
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
