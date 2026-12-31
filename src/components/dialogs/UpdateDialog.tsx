import {
  ArrowRight,
  Download,
  ExternalLink,
  Loader2,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AppUpdateInfo, AppUpdateProgress } from "@/lib/types";

type UpdateDialogProps = {
  open: boolean;
  info?: AppUpdateInfo;
  progress?: AppUpdateProgress;
  installing: boolean;
  restarting: boolean;
  error: string;
  onClose: () => void;
  onInstall: () => void;
  onOpenReleasePage: (url?: string) => void;
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "未知大小";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function assetKindLabel(kind: AppUpdateInfo["assetKind"]): string {
  if (kind === "portable") return "便携版自动替换";
  if (kind === "nsis") return "NSIS 安装包升级";
  if (kind === "msi") return "MSI 安装包升级";
  return "请前往 GitHub 下载";
}

function stageLabel(progress?: AppUpdateProgress): string {
  if (!progress) return "正在准备更新…";
  if (progress.stage === "verifying") return "正在校验 SHA-256 完整性…";
  if (progress.stage === "installing") return "正在启动安装程序并准备重启应用…";
  const pct =
    typeof progress.percent === "number"
      ? `${Math.round(progress.percent)}%`
      : "下载中";
  const speed = progress.speed > 0 ? ` · ${formatBytes(progress.speed)}/s` : "";
  return `正在下载更新包（${pct}${speed}）`;
}

export function UpdateDialog({
  open,
  info,
  progress,
  installing,
  restarting,
  error,
  onClose,
  onInstall,
  onOpenReleasePage,
}: UpdateDialogProps) {
  const canInstall = Boolean(info?.assetName) && !installing && !restarting;
  const publishedDate = info?.publishedAt ? info.publishedAt.slice(0, 10) : "";

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !installing) onClose();
      }}
    >
      <DialogContent className="update-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles size={18} className="text-[var(--primary)]" />
            发现新版本
          </DialogTitle>
          <DialogDescription>
            {info?.releaseName || `HyperDesk v${info?.latestVersion ?? ""}`}
          </DialogDescription>
        </DialogHeader>

        {info && (
          <div className="update-summary">
            <div className="update-version-row">
              <Badge variant="outline">v{info.currentVersion}</Badge>
              <ArrowRight size={14} />
              <Badge className="protected">v{info.latestVersion}</Badge>
              <Badge variant="secondary">
                {assetKindLabel(info.assetKind)}
              </Badge>
            </div>
            <div className="update-meta">
              {publishedDate && <span>发布日期：{publishedDate}</span>}
              {info.assetSize > 0 && (
                <span>更新包：{formatBytes(info.assetSize)}</span>
              )}
            </div>
          </div>
        )}

        {info?.notes && (
          <div className="update-notes-wrap">
            <small>更新说明</small>
            <pre className="update-notes">{info.notes}</pre>
          </div>
        )}

        {(installing || restarting) && (
          <div className="update-progress">
            <div className="update-progress-head">
              <span className="flex items-center gap-2">
                <Loader2 size={14} className="animate-spin" />
                {restarting ? "正在重启应用以完成更新…" : stageLabel(progress)}
              </span>
              {progress && typeof progress.percent === "number" && (
                <small>{Math.round(progress.percent)}%</small>
              )}
            </div>
            <div className="update-progress-track">
              <div
                className="update-progress-bar"
                style={{
                  width: `${Math.min(100, Math.max(4, progress?.percent ?? 10))}%`,
                }}
              />
            </div>
          </div>
        )}

        {error && (
          <div className="dialog-error" role="alert">
            <ShieldAlert size={16} />
            <span>{error}</span>
          </div>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenReleasePage(info?.releaseUrl)}
          >
            <ExternalLink size={14} />在 GitHub 查看
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={installing}
            onClick={onClose}
          >
            稍后
          </Button>
          <Button type="button" disabled={!canInstall} onClick={onInstall}>
            {installing ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <Download size={15} />
            )}
            {restarting ? "正在重启…" : installing ? "正在更新…" : "立即更新"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
