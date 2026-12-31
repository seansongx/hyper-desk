import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { OS_GROUPS, formatBytes } from "@/lib/localImages";
import { isValidWindowsDir } from "@/lib/settings";
import type { ImageCatalog, LocalIsoRecord } from "@/lib/types";

type IsoPickerProps = {
  imagesDir: string;
  localIsos?: LocalIsoRecord[];
  isoPath: string;
  disabled: boolean;
  onIsoPathChange: (path: string) => void;
  onManageImages?: () => void;
};

export function IsoPicker({
  imagesDir,
  localIsos = [],
  isoPath,
  disabled,
  onIsoPathChange,
  onManageImages,
}: IsoPickerProps) {
  const [catalog, setCatalog] = useState<ImageCatalog>();
  const [loadingCache, setLoadingCache] = useState(false);

  const isValidDir = isValidWindowsDir(imagesDir);

  const refreshCatalog = useCallback(async () => {
    const trimmed = imagesDir.trim();
    if (!isValidWindowsDir(trimmed)) {
      setCatalog(undefined);
      return;
    }
    setLoadingCache(true);
    try {
      const next = await api.listCachedImages(trimmed);
      setCatalog(next);
    } catch {
      setCatalog(undefined);
    } finally {
      setLoadingCache(false);
    }
  }, [imagesDir]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshCatalog();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [refreshCatalog]);

  const groupedLibrary = useMemo(() => {
    const seen = new Set<string>();
    const addUnique = (
      target: { label: string; path: string }[],
      label: string,
      path: string,
    ) => {
      const key = path.trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      target.push({ label, path });
    };

    return OS_GROUPS.map((g) => {
      const items: { label: string; path: string }[] = [];
      for (const c of catalog?.cachedIsos ?? []) {
        if (c.osGroup === g.id) {
          addUnique(
            items,
            `${c.displayName || c.fileName}（${formatBytes(c.sizeBytes)}）`,
            c.path,
          );
        }
      }
      for (const l of localIsos) {
        if (l.osGroup === g.id && l.exists !== false) {
          addUnique(
            items,
            `${l.displayName || l.fileName}（本地 · ${formatBytes(l.sizeBytes)}）`,
            l.path,
          );
        }
      }
      return { ...g, items };
    }).filter((g) => g.items.length > 0);
  }, [catalog, localIsos]);

  const hasIsoInLibrary =
    !!isoPath &&
    groupedLibrary.some((g) => g.items.some((i) => i.path === isoPath));

  return (
    <div className="iso-picker">
      <div className="iso-header">
        <label className="field-label" htmlFor="vm-iso-select">
          系统安装镜像（可选）
        </label>
        <div className="iso-header-meta">
          {onManageImages && (
            <button
              type="button"
              className="iso-manage-link"
              disabled={disabled}
              onClick={onManageImages}
            >
              去镜像管理
            </button>
          )}
          <button
            type="button"
            className="iso-refresh-btn"
            aria-label="刷新镜像列表"
            disabled={!isValidDir || loadingCache || disabled}
            onClick={() => void refreshCatalog()}
          >
            <RefreshCw
              size={13}
              className={loadingCache ? "animate-spin" : ""}
            />
          </button>
        </div>
      </div>

      <select
        id="vm-iso-select"
        className="field-select"
        value={isoPath}
        onChange={(e) => onIsoPathChange(e.target.value)}
        disabled={disabled}
      >
        <option value="">
          {groupedLibrary.length === 0 && !isoPath
            ? "暂无已就绪镜像，请先前往镜像管理下载或添加"
            : "不挂载镜像"}
        </option>
        {isoPath && !hasIsoInLibrary && (
          <option value={isoPath}>{isoPath}</option>
        )}
        {groupedLibrary.map((g) => (
          <optgroup key={g.id} label={g.label}>
            {g.items.map((item) => (
              <option key={item.path} value={item.path}>
                {item.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>

      {isoPath && (
        <small className="iso-selected-path" title={isoPath}>
          {isoPath}
        </small>
      )}
    </div>
  );
}
