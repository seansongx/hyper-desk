import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Disc3,
  Download,
  ExternalLink,
  FolderPlus,
  ShieldAlert,
} from "lucide-react";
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
import {
  OS_GROUPS,
  formatBytes,
  loadMirrorSource,
  saveMirrorSource,
} from "@/lib/localImages";
import { isValidWindowsDir } from "@/lib/settings";
import type {
  DownloadProgress,
  ImageRegion,
  InspectedIso,
  MirrorSource,
  PresetImage,
} from "@/lib/types";

const URL_STORAGE_KEY = "hyperdesk.imageUrls.v1";

function loadSavedUrls(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(URL_STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveUrls(urls: Record<string, string>) {
  try {
    localStorage.setItem(URL_STORAGE_KEY, JSON.stringify(urls));
  } catch {
    // Ignore storage quota errors
  }
}

type AddImageMode = "local" | "download";

type AddImageDialogProps = {
  open: boolean;
  imagesDir: string;
  presets: PresetImage[];
  onClose: () => void;
  onImportLocal: (files: InspectedIso[]) => void;
  onDownloaded: () => Promise<void>;
};

export function AddImageDialog({
  open,
  imagesDir,
  presets,
  onClose,
  onImportLocal,
  onDownloaded,
}: AddImageDialogProps) {
  const [mode, setMode] = useState<AddImageMode>("local");
  const [picking, setPicking] = useState(false);
  const [manualPath, setManualPath] = useState("");
  const [addingManual, setAddingManual] = useState(false);

  const [mirrorSource, setMirrorSource] = useState<MirrorSource>(() =>
    loadMirrorSource(),
  );
  const [downloadingId, setDownloadingId] = useState("");
  const [progress, setProgress] = useState<DownloadProgress>();
  const [urls, setUrls] = useState<Record<string, string>>(loadSavedUrls);
  const [urlOpenId, setUrlOpenId] = useState("");
  const [error, setError] = useState("");

  const urlsRef = useRef(urls);
  urlsRef.current = urls;
  const downloadingRef = useRef(downloadingId);
  downloadingRef.current = downloadingId;
  const imagesDirRef = useRef(imagesDir);
  imagesDirRef.current = imagesDir;
  const presetsRef = useRef(presets);
  presetsRef.current = presets;

  const isValidDir = isValidWindowsDir(imagesDir);

  useEffect(() => {
    if (!open) return;
    setMode("local");
    setManualPath("");
    setUrlOpenId("");
    setError("");
  }, [open]);

  const startDownload = useCallback(
    async (
      presetId: string,
      regionOrId: string,
      rawUrl = "",
      source: MirrorSource = mirrorSource,
    ) => {
      if (downloadingRef.current) {
        setError("已有镜像正在下载，请先等待完成或取消");
        return;
      }
      setError("");
      setProgress(undefined);
      setDownloadingId(presetId);
      try {
        await api.startImageDownload(
          regionOrId,
          imagesDirRef.current.trim(),
          rawUrl.trim(),
          source,
        );
        setUrlOpenId("");
        await onDownloaded();
      } catch (e) {
        setError(String(e));
      } finally {
        setDownloadingId("");
        setProgress(undefined);
      }
    },
    [mirrorSource, onDownloaded],
  );

  useEffect(() => {
    if (!open) return;
    let unlistenProgress: (() => void) | undefined;
    let unlistenCaptured: (() => void) | undefined;
    void api
      .onImageDownloadProgress((p) => {
        setProgress(p);
      })
      .then((fn) => {
        unlistenProgress = fn;
      })
      .catch((e) => setError(String(e)));
    void api
      .onImageDownloadCaptured(({ region, url }) => {
        const next = { ...urlsRef.current, [region]: url };
        setUrls(next);
        saveUrls(next);
        const targetId =
          presetsRef.current.find((p) => p.region === region)?.id ?? region;
        void startDownload(targetId, region, url, "official");
      })
      .then((fn) => {
        unlistenCaptured = fn;
      })
      .catch((e) => setError(String(e)));
    return () => {
      if (unlistenProgress) unlistenProgress();
      if (unlistenCaptured) unlistenCaptured();
    };
  }, [open, startDownload]);

  async function handlePickLocal() {
    setError("");
    setPicking(true);
    try {
      const { files } = await api.pickLocalIso(true);
      if (files.length > 0) {
        onImportLocal(files);
        onClose();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setPicking(false);
    }
  }

  async function handleManualAdd() {
    const trimmed = manualPath.trim();
    if (!trimmed) return;
    setError("");
    setAddingManual(true);
    try {
      const inspected = await api.inspectLocalIsos([trimmed]);
      if (inspected.length === 0) {
        setError(
          "请输入有效的 Windows 绝对 .iso 路径，例如 D:\\ISO\\linux.iso",
        );
        return;
      }
      onImportLocal(inspected);
      setManualPath("");
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setAddingManual(false);
    }
  }

  function getUrlKey(preset: PresetImage) {
    return preset.region ?? preset.id;
  }

  function updateUrl(key: string, value: string) {
    const next = { ...urls, [key]: value };
    setUrls(next);
    saveUrls(next);
  }

  function handleSourceChange(next: MirrorSource) {
    setMirrorSource(next);
    saveMirrorSource(next);
  }

  async function handleOpenOfficial(preset: PresetImage) {
    setError("");
    if (!preset.region) return;
    try {
      await api.openDownloadPage(
        preset.region as ImageRegion,
        imagesDir.trim(),
      );
    } catch (e) {
      setError(String(e));
    }
  }

  const grouped = OS_GROUPS.map((g) => ({
    ...g,
    items: presets.filter((p) => p.osGroup === g.id),
  })).filter((g) => g.items.length > 0);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !downloadingId && !picking && !addingManual) onClose();
      }}
    >
      <DialogContent className="download-dialog">
        <DialogHeader>
          <DialogTitle>添加镜像</DialogTitle>
          <DialogDescription>
            选择从本地导入已有 ISO 文件，或直接从公开镜像源在线下载。
          </DialogDescription>
        </DialogHeader>

        <div
          className="add-image-tabs"
          role="tablist"
          aria-label="添加镜像方式"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "local"}
            className={mode === "local" ? "active" : ""}
            disabled={!!downloadingId}
            onClick={() => {
              setError("");
              setMode("local");
            }}
          >
            本地导入
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "download"}
            className={mode === "download" ? "active" : ""}
            disabled={picking || addingManual}
            onClick={() => {
              setError("");
              setMode("download");
            }}
          >
            在线下载
          </button>
        </div>

        <div className="dialog-scroll">
          {error && (
            <div className="dialog-error" role="alert">
              <ShieldAlert size={16} />
              <span>{error}</span>
            </div>
          )}

          {mode === "local" ? (
            <div className="local-import-box">
              <div className="local-import-card">
                <div>
                  <strong>从本机选择 ISO 文件</strong>
                  <p>
                    仅记录文件路径并自动读取 ISO 9660
                    卷标识别系统与版本，不复制原文件。
                  </p>
                </div>
                <Button
                  type="button"
                  disabled={picking || addingManual}
                  onClick={() => void handlePickLocal()}
                >
                  <FolderPlus size={15} />
                  {picking ? "正在打开..." : "选择本地 ISO 文件"}
                </Button>
              </div>

              <div className="local-import-manual">
                <span className="field-label">手动输入路径</span>
                <div className="iso-download-row">
                  <Input
                    value={manualPath}
                    onChange={(e) => setManualPath(e.target.value)}
                    placeholder="例如 F:\ISO\ubuntu-24.04.iso"
                    disabled={picking || addingManual}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={picking || addingManual || !manualPath.trim()}
                    onClick={() => void handleManualAdd()}
                  >
                    {addingManual ? "正在识别..." : "添加并识别"}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="cache-bar-summary">
                <small>
                  保存目录：<code>{imagesDir}</code>
                </small>
                <div
                  className="mirror-toggle"
                  role="group"
                  aria-label="Linux 下载源"
                >
                  <button
                    type="button"
                    className={mirrorSource === "mirror" ? "active" : ""}
                    disabled={!!downloadingId}
                    onClick={() => handleSourceChange("mirror")}
                  >
                    国内镜像源（清华/南大）
                  </button>
                  <button
                    type="button"
                    className={mirrorSource === "official" ? "active" : ""}
                    disabled={!!downloadingId}
                    onClick={() => handleSourceChange("official")}
                  >
                    官方直连源
                  </button>
                </div>
              </div>

              {grouped.map((group) => (
                <section
                  key={group.id}
                  className="images-section"
                  aria-label={`${group.label} 下载源`}
                >
                  <div className="images-section-head">
                    <h2>
                      <Disc3 size={16} />
                      {group.label}
                    </h2>
                  </div>
                  <div className="iso-list">
                    {group.items.map((p) => {
                      const isCached = !!p.cachedPath;
                      const isDownloading = downloadingId === p.id;
                      const urlKey = getUrlKey(p);
                      const showUrlInput = urlOpenId === p.id;

                      return (
                        <article
                          key={p.id}
                          className={"iso-row" + (isCached ? " cached" : "")}
                          aria-label={p.region ? `${p.label}镜像` : p.title}
                        >
                          <div className="iso-row-main">
                            <div className="iso-row-title">
                              <strong>{p.title}</strong>
                              <span className="region-locale">{p.locale}</span>
                              {isCached && (
                                <Badge className="status protected">
                                  <CheckCircle2 size={12} />
                                  已缓存 · {formatBytes(p.sizeBytes)}
                                </Badge>
                              )}
                            </div>
                            <small>{p.subtitle}</small>
                          </div>

                          <div className="iso-row-actions">
                            {isDownloading ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => void api.cancelImageDownload()}
                              >
                                取消下载
                              </Button>
                            ) : p.downloadKind === "direct" ? (
                              <>
                                <Button
                                  type="button"
                                  variant={isCached ? "outline" : "default"}
                                  size="sm"
                                  disabled={!!downloadingId || !isValidDir}
                                  onClick={() =>
                                    void startDownload(
                                      p.id,
                                      urlKey,
                                      "",
                                      mirrorSource,
                                    )
                                  }
                                >
                                  <Download size={14} />
                                  {isCached ? "重新下载" : "一键下载"}
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={!!downloadingId}
                                  onClick={() =>
                                    setUrlOpenId((cur) =>
                                      cur === p.id ? "" : p.id,
                                    )
                                  }
                                >
                                  自定义直链
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={!!downloadingId || !isValidDir}
                                  onClick={() => void handleOpenOfficial(p)}
                                >
                                  <ExternalLink size={13} />
                                  从微软官网获取
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={!!downloadingId}
                                  onClick={() =>
                                    setUrlOpenId((cur) =>
                                      cur === p.id ? "" : p.id,
                                    )
                                  }
                                >
                                  粘贴直链
                                </Button>
                              </>
                            )}
                          </div>

                          {isDownloading && (
                            <div className="iso-row-extra">
                              <div className="iso-progress">
                                <div className="progress-track">
                                  <div
                                    className="progress-fill"
                                    style={{
                                      width: `${progress?.percent ?? 10}%`,
                                    }}
                                  />
                                </div>
                                <div className="progress-meta">
                                  <span>
                                    {progress
                                      ? `${formatBytes(progress.downloaded)}${progress.total > 0 ? ` / ${formatBytes(progress.total)}` : ""}`
                                      : "正在解析并连接镜像源..."}
                                  </span>
                                  <span>
                                    {progress && progress.speed > 0
                                      ? `${formatBytes(progress.speed)}/s`
                                      : ""}
                                    {progress?.percent != null
                                      ? ` · ${Math.round(progress.percent)}%`
                                      : ""}
                                  </span>
                                </div>
                              </div>
                            </div>
                          )}

                          {showUrlInput && !isDownloading && (
                            <div className="iso-row-extra">
                              <div className="iso-download-row">
                                <Input
                                  value={urls[urlKey] || ""}
                                  onChange={(e) =>
                                    updateUrl(urlKey, e.target.value)
                                  }
                                  placeholder={`粘贴 ${p.title} ISO 直链（https://...）`}
                                  disabled={!!downloadingId}
                                />
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={
                                    !!downloadingId ||
                                    !(urls[urlKey] || "").trim()
                                  }
                                  onClick={() =>
                                    void startDownload(
                                      p.id,
                                      urlKey,
                                      urls[urlKey] || "",
                                      "official",
                                    )
                                  }
                                >
                                  <Download size={14} />
                                  在线下载
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setUrlOpenId("")}
                                >
                                  取消
                                </Button>
                              </div>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
              ))}
            </>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            disabled={!!downloadingId || picking || addingManual}
            onClick={onClose}
          >
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
