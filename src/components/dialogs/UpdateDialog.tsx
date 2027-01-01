import {
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RotateCw,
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
  downloading: boolean;
  ready: boolean;
  deferred: boolean;
  installing: boolean;
  restarting: boolean;
  error: string;
  onClose: () => void;
  onDefer: () => void;
  onDownload: () => void;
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
  if (progress.stage === "verifying") return "正在校验签名与 SHA-256 完整性…";
  if (progress.stage === "installing") return "正在启动安装程序并准备重启应用…";
  if (progress.stage === "ready") return "新版本已下载并校验完成";
  const pct =
    typeof progress.percent === "number"
      ? `${Math.round(progress.percent)}%`
      : "下载中";
  const speed = progress.speed > 0 ? ` · ${formatBytes(progress.speed)}/s` : "";
  return `正在后台下载更新包（${pct}${speed}）`;
}

export function UpdateDialog({
  open,
  info,
  progress,
  downloading,
  ready,
  deferred,
  installing,
  restarting,
  error,
  onClose,
  onDefer,
  onDownload,
  onInstall,
  onOpenReleasePage,
}: UpdateDialogProps) {
  const busyInstalling = installing || restarting;
  const canInstall = ready && !busyInstalling;
  const canDownload =
    Boolean(info?.assetName) && !downloading && !busyInstalling;
  const publishedDate = info?.publishedAt ? info.publishedAt.slice(0, 10) : "";

  const title = ready
    ? "新版本已准备就绪"
    : downloading
      ? "正在下载新版本"
      : "发现新版本";

  const description = ready
    ? `HyperDesk v${info?.latestVersion ?? ""} 已下载并校验完成，是否立即重启并安装？`
    : info?.releaseName || `HyperDesk v${info?.latestVersion ?? ""}`;

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !busyInstalling) {
          if (ready) {
            onDefer();
          } else {
            onClose();
          }
        }
      }}
    >
      <DialogContent className="update-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {ready ? (
              <CheckCircle2 size={18} className="text-[var(--primary)]" />
            ) : (
              <Sparkles size={18} className="text-[var(--primary)]" />
            )}
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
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
              {info.mandatory && <Badge>重要更新，请尽快安装</Badge>}
            </div>
            <div className="update-meta">
              {publishedDate && <span>发布日期：{publishedDate}</span>}
              {info.assetSize > 0 && (
                <span>更新包：{formatBytes(info.assetSize)}</span>
              )}
              {ready && deferred && <span>已计划在下次启动时自动安装</span>}
            </div>
          </div>
        )}

        {info?.notes && (
          <div className="update-notes-wrap">
            <small>更新说明</small>
            <pre className="update-notes">{info.notes}</pre>
          </div>
        )}

        {(downloading || busyInstalling) && (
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
          {ready ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={busyInstalling}
                onClick={onDefer}
              >
                稍后（下次启动安装）
              </Button>
              <Button type="button" disabled={!canInstall} onClick={onInstall}>
                {busyInstalling ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <RotateCw size={15} />
                )}
                {restarting
                  ? "正在重启…"
                  : installing
                    ? "正在安装…"
                    : "立即重启安装"}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={busyInstalling}
                onClick={onClose}
              >
                {downloading ? "后台下载" : "稍后"}
              </Button>
              {!downloading && (
                <Button
                  type="button"
                  disabled={!canDownload}
                  onClick={onDownload}
                >
                  <Download size={15} />
                  下载更新
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
