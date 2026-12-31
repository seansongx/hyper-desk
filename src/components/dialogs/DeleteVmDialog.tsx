import { useEffect, useState } from "react";
import { HardDrive, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { formatVmState } from "@/lib/rules";
import type { DeleteInfo } from "@/lib/types";

type DeleteVmDialogProps = {
  open: boolean;
  info?: DeleteInfo;
  onClose: () => void;
  onDeleted: () => Promise<void>;
};

export function DeleteVmDialog({
  open,
  info,
  onClose,
  onDeleted,
}: DeleteVmDialogProps) {
  const [confirmName, setConfirmName] = useState("");
  const [force, setForce] = useState(false);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setConfirmName("");
    setForce(false);
    setDeleteFiles(false);
    setError("");
  }, [open, info?.id]);

  async function handleSubmit() {
    if (!info) return;
    setError("");
    setSubmitting(true);
    try {
      await api.deleteVm({
        id: info.id,
        confirmName,
        force,
        deleteFiles,
      });
      await onDeleted();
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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>删除虚拟机</DialogTitle>
          <DialogDescription>
            {info?.name} · {info ? formatVmState(info.state) : ""}
            {info?.path ? ` · ${info.path}` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="dialog-scroll">
          {error && (
            <div className="dialog-error" role="alert">
              <ShieldAlert size={16} />
              <span>{error}</span>
            </div>
          )}
          {info && (
            <div className="vm-form">
              {info.snapshotsCount > 0 && (
                <p>
                  该虚拟机包含 {info.snapshotsCount}{" "}
                  个检查点，删除注册后将一并移除。
                </p>
              )}
              {info.disks.length > 0 && (
                <div className="disk-list">
                  {info.disks.map((d) => (
                    <div className="disk-item" key={d.path}>
                      <HardDrive size={14} />
                      <span title={d.path}>{d.path}</span>
                      {d.shared && (
                        <Badge variant="secondary">共享盘 · 将保留</Badge>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {info.state !== "Off" && (
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={force}
                    onChange={(e) => setForce(e.target.checked)}
                    disabled={submitting}
                  />
                  <span>先强制关闭运行中的虚拟机</span>
                </label>
              )}
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={deleteFiles}
                  onChange={(e) => setDeleteFiles(e.target.checked)}
                  disabled={submitting}
                />
                <span>同时删除关联的虚拟硬盘和虚拟机目录</span>
              </label>
              <small>
                默认仅删除 Hyper-V
                注册并保留磁盘文件；若勾选同时删除，被其他虚拟机引用或作为父盘的共享磁盘仍会被保留。
              </small>
              <label>
                输入虚拟机名称 <strong>{info.name}</strong> 确认删除
                <Input
                  value={confirmName}
                  onChange={(e) => setConfirmName(e.target.value)}
                  placeholder={info.name}
                  disabled={submitting}
                />
              </label>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button
            variant="destructive"
            disabled={
              submitting ||
              !info ||
              confirmName !== info.name ||
              (info.state !== "Off" && !force)
            }
            onClick={handleSubmit}
          >
            {submitting ? "正在删除..." : "确认删除"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
