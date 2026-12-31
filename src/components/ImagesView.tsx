import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Disc3,
  FolderOpen,
  HardDrive,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AddImageDialog } from "@/components/dialogs/AddImageDialog";
import { api } from "@/lib/api";
import {
  OS_GROUPS,
  formatBytes,
  mergeLocalIsos,
  removeLocalIso,
} from "@/lib/localImages";
import { isValidWindowsDir } from "@/lib/settings";
import type { ImageCatalog, LocalIsoRecord, OsGroup } from "@/lib/types";

type ImagesViewProps = {
  imagesDir: string;
  localIsos: LocalIsoRecord[];
  onLocalIsosChange: (next: LocalIsoRecord[]) => void;
  onCreateWithIso: (isoPath: string) => void;
  onCacheCountChange?: (count: number) => void;
};

type OwnedImageItem = {
  key: string;
  source: "cache" | "local";
  path: string;
  fileName: string;
  displayName: string;
  osGroup: OsGroup;
  sizeBytes: number;
  exists: boolean;
  arch: string;
  locale: string;
  volumeId: string;
};

export function ImagesView({
  imagesDir,
  localIsos,
  onLocalIsosChange,
  onCreateWithIso,
  onCacheCountChange,
}: ImagesViewProps) {
  const [catalog, setCatalog] = useState<ImageCatalog>();
  const [loading, setLoading] = useState(false);
  const [activeGroup, setActiveGroup] = useState<"all" | OsGroup>("all");
  const [confirmDelete, setConfirmDelete] = useState("");
  const [deleting, setDeleting] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState("");

  const localIsosRef = useRef(localIsos);
  localIsosRef.current = localIsos;

  const isValidDir = isValidWindowsDir(imagesDir);

  const refreshCatalog = useCallback(async () => {
    const trimmed = imagesDir.trim();
    if (!isValidWindowsDir(trimmed)) {
      setCatalog(undefined);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const next = await api.listCachedImages(trimmed);
      setCatalog(next);
      let mergedLocal = localIsosRef.current;
      if (mergedLocal.length > 0) {
        const inspected = await api.inspectLocalIsos(
          mergedLocal.map((x) => x.path),
        );
        if (inspected.length > 0) {
          mergedLocal = mergeLocalIsos(mergedLocal, inspected);
          onLocalIsosChange(mergedLocal);
        }
      }
      const seen = new Set(
        next.cachedIsos.map((c) => c.path.trim().toLowerCase()),
      );
      const uniqueLocalCount = mergedLocal.filter(
        (l) => !seen.has(l.path.trim().toLowerCase()),
      ).length;
      onCacheCountChange?.(next.cachedIsos.length + uniqueLocalCount);
    } catch (e) {
      setError(String(e));
      setCatalog(undefined);
    } finally {
      setLoading(false);
    }
  }, [imagesDir, onCacheCountChange, onLocalIsosChange]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshCatalog();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [refreshCatalog]);

  async function handleOpenDir() {
    setError("");
    try {
      await api.openImagesDir(imagesDir.trim());
    } catch (e) {
      setError(String(e));
    }
  }

  async function handleDelete(fileName: string) {
    setError("");
    setDeleting(fileName);
    try {
      await api.deleteCachedImage(imagesDir.trim(), fileName);
      setConfirmDelete("");
      await refreshCatalog();
    } catch (e) {
      setError(String(e));
    } finally {
      setDeleting("");
    }
  }

  const ownedItems = useMemo<OwnedImageItem[]>(() => {
    const items: OwnedImageItem[] = [];
    const seen = new Set<string>();
    for (const c of catalog?.cachedIsos ?? []) {
      const key = c.path.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        key,
        source: "cache",
        path: c.path,
        fileName: c.fileName,
        displayName: c.displayName || c.fileName,
        osGroup: c.osGroup,
        sizeBytes: c.sizeBytes,
        exists: true,
        arch: c.arch || "",
        locale: c.locale || "",
        volumeId: c.volumeId || "",
      });
    }
    for (const l of localIsos) {
      const key = l.path.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        key,
        source: "local",
        path: l.path,
        fileName: l.fileName,
        displayName: l.displayName || l.fileName,
        osGroup: l.osGroup,
        sizeBytes: l.sizeBytes,
        exists: l.exists !== false,
        arch: l.arch || "",
        locale: l.locale || "",
        volumeId: l.volumeId || "",
      });
    }
    return items;
  }, [catalog?.cachedIsos, localIsos]);

  const nonEmptyGroups = useMemo(() => {
    return OS_GROUPS.map((g) => ({
      ...g,
      items: ownedItems.filter((item) => item.osGroup === g.id),
    })).filter((g) => g.items.length > 0);
  }, [ownedItems]);

  useEffect(() => {
    if (
      activeGroup !== "all" &&
      !nonEmptyGroups.some((g) => g.id === activeGroup)
    ) {
      setActiveGroup("all");
    }
  }, [activeGroup, nonEmptyGroups]);

  const totalCount = ownedItems.length;
  const totalCacheBytes = (catalog?.cachedIsos ?? []).reduce(
    (sum, i) => sum + i.sizeBytes,
    0,
  );
  const visibleGroups =
    activeGroup === "all"
      ? nonEmptyGroups
      : nonEmptyGroups.filter((g) => g.id === activeGroup);

  return (
    <div className="images-view">
      <div className="list-toolbar">
        <div>
          <h1>镜像管理</h1>
          <p className="list-stats">
            已添加 {totalCount} 个镜像 · 缓存目录占用{" "}
            {formatBytes(totalCacheBytes)}
          </p>
        </div>
        <div className="list-controls">
          <Button onClick={() => setShowAdd(true)}>
            <Plus size={15} />
            添加镜像
          </Button>
          <Button
            variant="outline"
            disabled={!isValidDir || loading}
            onClick={() => void handleOpenDir()}
          >
            <FolderOpen size={15} />
            打开目录
          </Button>
          <Button
            variant="outline"
            disabled={!isValidDir || loading}
            onClick={() => void refreshCatalog()}
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            刷新
          </Button>
        </div>
      </div>

      {error && (
        <div className="dialog-error" role="alert">
          <ShieldAlert size={16} />
          <span>{error}</span>
        </div>
      )}

      {nonEmptyGroups.length > 0 && (
        <div className="os-filter-bar" role="tablist" aria-label="系统分组筛选">
          <button
            type="button"
            role="tab"
            aria-selected={activeGroup === "all"}
            className={activeGroup === "all" ? "active" : ""}
            onClick={() => setActiveGroup("all")}
          >
            全部
            <span>{totalCount}</span>
          </button>
          {nonEmptyGroups.map((g) => (
            <button
              key={g.id}
              type="button"
              role="tab"
              aria-selected={activeGroup === g.id}
              className={activeGroup === g.id ? "active" : ""}
              onClick={() => setActiveGroup(g.id)}
            >
              {g.label}
              <span>{g.items.length}</span>
            </button>
          ))}
        </div>
      )}

      {totalCount === 0 ? (
        <section className="empty">
          <Disc3 size={38} />
          <p>{loading ? "正在扫描镜像目录..." : "暂无已添加的镜像"}</p>
          {!loading && (
            <Button onClick={() => setShowAdd(true)}>
              <Plus size={15} />
              添加镜像
            </Button>
          )}
        </section>
      ) : (
        visibleGroups.map((group) => (
          <section
            key={group.id}
            className="images-section"
            aria-label={`${group.label} 镜像分组`}
          >
            <div className="images-section-head">
              <h2>
                <Disc3 size={18} />
                {group.label}
                <Badge variant="secondary">{group.items.length}</Badge>
              </h2>
            </div>

            <div className="iso-list">
              {group.items.map((item) => (
                <article
                  key={item.key}
                  className={"iso-row" + (item.exists ? " cached" : "")}
                  aria-label={item.fileName}
                >
                  <div className="iso-row-main">
                    <div className="iso-row-title">
                      <strong>{item.displayName}</strong>
                      {item.arch && (
                        <span className="iso-meta-tag">{item.arch}</span>
                      )}
                      {item.locale && (
                        <span className="iso-meta-tag">{item.locale}</span>
                      )}
                      <Badge variant="secondary">
                        {item.source === "local" && <HardDrive size={11} />}
                        {item.source === "cache" ? "缓存目录" : "本地文件"}
                      </Badge>
                      {item.exists ? (
                        <Badge className="status protected">
                          {formatBytes(item.sizeBytes)}
                        </Badge>
                      ) : (
                        <Badge className="status open">文件不存在</Badge>
                      )}
                    </div>
                    <small>
                      {item.source === "cache" ? item.fileName : item.path}
                      {item.volumeId && <> · 卷标：{item.volumeId}</>}
                    </small>
                  </div>

                  <div className="iso-row-actions">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!item.exists || !!deleting}
                      onClick={() => onCreateWithIso(item.path)}
                    >
                      <Plus size={14} />
                      用此镜像新建 VM
                    </Button>

                    {item.source === "cache" ? (
                      confirmDelete === item.fileName ? (
                        <>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={!!deleting}
                            onClick={() => void handleDelete(item.fileName)}
                          >
                            {deleting === item.fileName
                              ? "删除中..."
                              : "确认删除"}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={!!deleting}
                            onClick={() => setConfirmDelete("")}
                          >
                            取消
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          className="btn-danger-outline"
                          variant="outline"
                          size="sm"
                          disabled={!!deleting}
                          onClick={() => setConfirmDelete(item.fileName)}
                        >
                          <Trash2 size={14} />
                          删除
                        </Button>
                      )
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          onLocalIsosChange(
                            removeLocalIso(localIsos, item.path),
                          )
                        }
                      >
                        移除
                      </Button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))
      )}

      <AddImageDialog
        open={showAdd}
        imagesDir={imagesDir}
        presets={catalog?.presets ?? []}
        onClose={() => setShowAdd(false)}
        onImportLocal={(files) =>
          onLocalIsosChange(mergeLocalIsos(localIsos, files))
        }
        onDownloaded={refreshCatalog}
      />
    </div>
  );
}
