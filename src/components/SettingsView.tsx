import { useEffect, useState } from "react";
import {
  CheckCircle2,
  FolderOpen,
  HardDrive,
  RotateCcw,
  Save,
  ShieldAlert,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import {
  DEFAULT_SETTINGS,
  isValidWindowsDir,
  resolveImagesDir,
  resolveVmBasePath,
} from "@/lib/settings";
import type { AppSettings, HostInfo } from "@/lib/types";

type SettingsViewProps = {
  settings: AppSettings;
  hostInfo?: HostInfo;
  onSave: (next: AppSettings) => void;
};

export function SettingsView({
  settings,
  hostInfo,
  onSave,
}: SettingsViewProps) {
  const [vmBasePath, setVmBasePath] = useState(settings.vmBasePath);
  const [imagesDir, setImagesDir] = useState(settings.imagesDir);
  const [defaultSwitch, setDefaultSwitch] = useState(settings.defaultSwitch);
  const [defaultGeneration, setDefaultGeneration] = useState<1 | 2>(
    settings.defaultGeneration,
  );
  const [defaultCpu, setDefaultCpu] = useState(String(settings.defaultCpu));
  const [defaultMemoryGb, setDefaultMemoryGb] = useState(
    String(settings.defaultMemoryGb),
  );
  const [defaultDynamicMemory, setDefaultDynamicMemory] = useState(
    settings.defaultDynamicMemory,
  );
  const [defaultNestedVirtualization, setDefaultNestedVirtualization] =
    useState(settings.defaultNestedVirtualization);
  const [defaultTpmEnabled, setDefaultTpmEnabled] = useState(
    settings.defaultTpmEnabled,
  );
  const [defaultDiskGb, setDefaultDiskGb] = useState(
    String(settings.defaultDiskGb),
  );
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setVmBasePath(settings.vmBasePath);
    setImagesDir(settings.imagesDir);
    setDefaultSwitch(settings.defaultSwitch);
    setDefaultGeneration(settings.defaultGeneration);
    setDefaultCpu(String(settings.defaultCpu));
    setDefaultMemoryGb(String(settings.defaultMemoryGb));
    setDefaultDynamicMemory(settings.defaultDynamicMemory);
    setDefaultNestedVirtualization(settings.defaultNestedVirtualization);
    setDefaultTpmEnabled(settings.defaultTpmEnabled);
    setDefaultDiskGb(String(settings.defaultDiskGb));
  }, [settings]);

  const draftSettings: AppSettings = {
    vmBasePath: vmBasePath.trim(),
    imagesDir: imagesDir.trim(),
    defaultSwitch,
    defaultGeneration,
    defaultCpu: Number(defaultCpu),
    defaultMemoryGb: Number(defaultMemoryGb),
    defaultDynamicMemory,
    defaultNestedVirtualization,
    defaultTpmEnabled,
    defaultDiskGb: Number(defaultDiskGb),
  };

  const effectiveVmPath = resolveVmBasePath(draftSettings, hostInfo);
  const effectiveImagesDir = resolveImagesDir(draftSettings, hostInfo);

  function markDirty() {
    setSaved(false);
    setError("");
  }

  function handleSave() {
    setError("");
    const trimmedVm = vmBasePath.trim();
    const trimmedImg = imagesDir.trim();
    if (trimmedVm && !isValidWindowsDir(trimmedVm)) {
      setError(
        "虚拟机默认保存位置必须是有效的 Windows 绝对路径，例如 E:\\HyperV",
      );
      return;
    }
    if (trimmedImg && !isValidWindowsDir(trimmedImg)) {
      setError("镜像保存目录必须是有效的 Windows 绝对路径，例如 E:\\ISOs");
      return;
    }
    const cpu = Number(defaultCpu);
    if (!Number.isInteger(cpu) || cpu < 1 || cpu > 64) {
      setError("默认 CPU 核心数必须是 1 到 64 之间的整数");
      return;
    }
    const mem = Number(defaultMemoryGb);
    if (!Number.isInteger(mem) || mem < 1 || mem > 256) {
      setError("默认内存（GB）必须是 1 到 256 之间的整数");
      return;
    }
    const disk = Number(defaultDiskGb);
    if (!Number.isInteger(disk) || disk < 10 || disk > 4096) {
      setError("默认空白盘上限（GB）必须是 10 到 4096 之间的整数");
      return;
    }

    onSave({
      vmBasePath: trimmedVm,
      imagesDir: trimmedImg,
      defaultSwitch,
      defaultGeneration,
      defaultCpu: cpu,
      defaultMemoryGb: mem,
      defaultDynamicMemory: defaultNestedVirtualization
        ? false
        : defaultDynamicMemory,
      defaultNestedVirtualization,
      defaultTpmEnabled: defaultGeneration === 2 ? defaultTpmEnabled : false,
      defaultDiskGb: disk,
    });
    setSaved(true);
  }

  function handleReset() {
    setError("");
    setVmBasePath(DEFAULT_SETTINGS.vmBasePath);
    setImagesDir(DEFAULT_SETTINGS.imagesDir);
    setDefaultSwitch(DEFAULT_SETTINGS.defaultSwitch);
    setDefaultGeneration(DEFAULT_SETTINGS.defaultGeneration);
    setDefaultCpu(String(DEFAULT_SETTINGS.defaultCpu));
    setDefaultMemoryGb(String(DEFAULT_SETTINGS.defaultMemoryGb));
    setDefaultDynamicMemory(DEFAULT_SETTINGS.defaultDynamicMemory);
    setDefaultNestedVirtualization(
      DEFAULT_SETTINGS.defaultNestedVirtualization,
    );
    setDefaultTpmEnabled(DEFAULT_SETTINGS.defaultTpmEnabled);
    setDefaultDiskGb(String(DEFAULT_SETTINGS.defaultDiskGb));
    onSave({ ...DEFAULT_SETTINGS });
    setSaved(true);
  }

  async function handleOpenImagesDir() {
    setError("");
    if (!isValidWindowsDir(effectiveImagesDir)) {
      setError("请先填写有效的镜像保存目录");
      return;
    }
    try {
      await api.openImagesDir(effectiveImagesDir);
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <div className="settings-view">
      <div className="list-toolbar">
        <div>
          <h1>设置</h1>
          <p className="list-stats">
            配置新建虚拟机默认值、虚拟机保存位置与镜像缓存目录
          </p>
        </div>
        <div className="list-controls">
          {saved && (
            <span className="saved-pill" role="status">
              <CheckCircle2 size={14} />
              已保存
            </span>
          )}
          <Button variant="outline" onClick={handleReset}>
            <RotateCcw size={15} />
            恢复默认
          </Button>
          <Button onClick={handleSave}>
            <Save size={15} />
            保存设置
          </Button>
        </div>
      </div>

      {error && (
        <div className="dialog-error" role="alert">
          <ShieldAlert size={16} />
          <span>{error}</span>
        </div>
      )}

      <section className="settings-section">
        <div className="images-section-head">
          <h2>
            <HardDrive size={18} />
            存储路径设置
          </h2>
          <small>所有设置保存在本机浏览器配置中，下次启动自动生效</small>
        </div>

        <div className="settings-field">
          <label>
            虚拟机默认保存位置
            <Input
              value={vmBasePath}
              onChange={(e) => {
                markDirty();
                setVmBasePath(e.target.value);
              }}
              placeholder={hostInfo?.defaultPath || "D:\\Dev\\VMs"}
            />
          </label>
          <small className="settings-hint">
            当前生效路径（留空时使用宿主机默认）：
            <code>{effectiveVmPath}</code>
          </small>
          {(hostInfo?.suggestedPaths ?? []).length > 0 && (
            <div className="path-chips">
              {hostInfo?.suggestedPaths.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    markDirty();
                    setVmBasePath(p);
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="settings-field">
          <label>
            镜像保存目录
            <div className="settings-input-row">
              <Input
                value={imagesDir}
                onChange={(e) => {
                  markDirty();
                  setImagesDir(e.target.value);
                }}
                placeholder={`${effectiveVmPath}\\_images`}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleOpenImagesDir()}
              >
                <FolderOpen size={15} />
                打开目录
              </Button>
            </div>
          </label>
          <small className="settings-hint">
            当前生效目录：<code>{effectiveImagesDir}</code>
          </small>
          <div className="path-chips">
            <button
              type="button"
              onClick={() => {
                markDirty();
                setImagesDir(`${effectiveVmPath}\\_images`);
              }}
            >
              设为 {effectiveVmPath}\_images
            </button>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="images-section-head">
          <h2>
            <SlidersHorizontal size={18} />
            基础设置（新建虚拟机默认值）
          </h2>
          <small>打开「新建虚拟机」弹窗时将自动填入以下默认值</small>
        </div>

        <div className="settings-grid">
          <label>
            默认虚拟交换机
            <select
              className="field-select"
              value={defaultSwitch}
              onChange={(e) => {
                markDirty();
                setDefaultSwitch(e.target.value);
              }}
            >
              <option value="">自动选择（优先 Default Switch）</option>
              {(hostInfo?.switches ?? []).map((sw) => (
                <option key={sw.name} value={sw.name}>
                  {sw.name}（{sw.type}）
                </option>
              ))}
            </select>
          </label>
          <label>
            默认代数
            <select
              className="field-select"
              value={defaultGeneration}
              onChange={(e) => {
                markDirty();
                const nextGen = Number(e.target.value) === 1 ? 1 : 2;
                setDefaultGeneration(nextGen);
                setDefaultTpmEnabled(
                  nextGen === 2 ? DEFAULT_SETTINGS.defaultTpmEnabled : false,
                );
              }}
            >
              <option value={2}>第 2 代（推荐）</option>
              <option value={1}>第 1 代</option>
            </select>
          </label>
          <label>
            默认 CPU 核心
            <Input
              type="number"
              min={1}
              max={64}
              value={defaultCpu}
              onChange={(e) => {
                markDirty();
                setDefaultCpu(e.target.value);
              }}
            />
          </label>
          <label>
            默认内存（GB）
            <Input
              type="number"
              min={1}
              max={256}
              value={defaultMemoryGb}
              onChange={(e) => {
                markDirty();
                setDefaultMemoryGb(e.target.value);
              }}
            />
          </label>
          <label>
            默认空白盘上限（GB）
            <Input
              type="number"
              min={10}
              max={4096}
              value={defaultDiskGb}
              onChange={(e) => {
                markDirty();
                setDefaultDiskGb(e.target.value);
              }}
            />
          </label>
        </div>

        <label className="check-row">
          <input
            type="checkbox"
            checked={defaultDynamicMemory}
            onChange={(e) => {
              markDirty();
              const checked = e.target.checked;
              setDefaultDynamicMemory(checked);
              if (checked) setDefaultNestedVirtualization(false);
            }}
          />
          <span>默认启用动态内存（最低 2 GB，最高为上方设定值）</span>
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={defaultNestedVirtualization}
            onChange={(e) => {
              markDirty();
              const checked = e.target.checked;
              setDefaultNestedVirtualization(checked);
              if (checked) setDefaultDynamicMemory(false);
            }}
          />
          <span>
            默认启用嵌套虚拟化（支持 WSL2 / Docker /
            Hyper-V；将自动关闭动态内存）
          </span>
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={defaultGeneration === 2 && defaultTpmEnabled}
            disabled={defaultGeneration !== 2}
            onChange={(e) => {
              markDirty();
              setDefaultTpmEnabled(e.target.checked);
            }}
          />
          <span>
            默认启用 TPM 2.0（仅第 2 代虚拟机支持，安装 Windows 11 必需）
          </span>
        </label>
      </section>
    </div>
  );
}
