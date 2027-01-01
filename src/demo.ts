import { detectOsGroup } from "./lib/localImages";

type MockDisk = { path: string; parentPath?: string };
type MockVm = {
  id: string;
  name: string;
  state: string;
  switches: string[];
  cpu: number;
  memoryGb: number;
  generation: number;
  dynamicMemory: boolean;
  nestedVirtualization: boolean;
  tpmEnabled: boolean;
  isoPath?: string;
  path: string;
  disks: MockDisk[];
  endpoints: string[];
  dhcp: boolean;
};

const machines: MockVm[] = [
  {
    name: "Win11-Dev",
    id: "demo-000",
    state: "Running",
    switches: ["Default Switch"],
    cpu: 4,
    memoryGb: 16,
    generation: 2,
    dynamicMemory: false,
    nestedVirtualization: true,
    tpmEnabled: true,
    path: "D:\\Dev\\VMs\\Win11-Dev",
    disks: [
      {
        path: "D:\\Dev\\VMs\\Win11-Dev\\Virtual Hard Disks\\Win11-Dev-OS.vhdx",
      },
    ],
    endpoints: ["198.51.100.10:8388"],
    dhcp: true,
  },
  {
    name: "Ubuntu-Lab",
    id: "demo-001",
    state: "Off",
    switches: ["Default Switch"],
    cpu: 4,
    memoryGb: 8,
    generation: 2,
    dynamicMemory: true,
    nestedVirtualization: false,
    tpmEnabled: false,
    path: "D:\\Dev\\VMs\\Ubuntu-Lab",
    disks: [
      { path: "D:\\Dev\\VMs\\Ubuntu-Lab\\Virtual Hard Disks\\Ubuntu-Lab.vhdx" },
    ],
    endpoints: [],
    dhcp: false,
  },
];

let nextDemoId = 2;

type DemoPreset = {
  id: string;
  osGroup: "windows" | "ubuntu" | "debian" | "rhel" | "linux";
  region: "cn" | "us" | "kr" | "jp" | null;
  label: string;
  locale: string;
  title: string;
  subtitle: string;
  fileName: string;
  downloadKind: "microsoft_page" | "direct";
  mirrorUrl: string;
  officialUrl: string;
  sizeBytes: number;
};

const demoPresets: DemoPreset[] = [
  {
    id: "win11-cn",
    osGroup: "windows",
    region: "cn",
    label: "中国",
    locale: "zh-CN",
    title: "Windows 11（简体中文）",
    subtitle: "微软官网多版本 ISO（需手动选择语言后自动接管）",
    fileName: "Win11_zh-CN_x64.iso",
    downloadKind: "microsoft_page",
    mirrorUrl: "",
    officialUrl: "https://www.microsoft.com/zh-cn/software-download/windows11",
    sizeBytes: 5821440000,
  },
  {
    id: "win11-us",
    osGroup: "windows",
    region: "us",
    label: "美国",
    locale: "en-US",
    title: "Windows 11（英语 · 美国）",
    subtitle: "微软官网多版本 ISO（需手动选择语言后自动接管）",
    fileName: "Win11_en-US_x64.iso",
    downloadKind: "microsoft_page",
    mirrorUrl: "",
    officialUrl: "https://www.microsoft.com/en-us/software-download/windows11",
    sizeBytes: 0,
  },
  {
    id: "win11-kr",
    osGroup: "windows",
    region: "kr",
    label: "韩国",
    locale: "ko-KR",
    title: "Windows 11（韩语）",
    subtitle: "微软官网多版本 ISO（需手动选择语言后自动接管）",
    fileName: "Win11_ko-KR_x64.iso",
    downloadKind: "microsoft_page",
    mirrorUrl: "",
    officialUrl: "https://www.microsoft.com/ko-kr/software-download/windows11",
    sizeBytes: 0,
  },
  {
    id: "win11-jp",
    osGroup: "windows",
    region: "jp",
    label: "日本",
    locale: "ja-JP",
    title: "Windows 11（日语）",
    subtitle: "微软官网多版本 ISO（需手动选择语言后自动接管）",
    fileName: "Win11_ja-JP_x64.iso",
    downloadKind: "microsoft_page",
    mirrorUrl: "",
    officialUrl: "https://www.microsoft.com/ja-jp/software-download/windows11",
    sizeBytes: 0,
  },
  {
    id: "ubuntu-2404-server",
    osGroup: "ubuntu",
    region: null,
    label: "Server",
    locale: "amd64",
    title: "Ubuntu 24.04 LTS Server",
    subtitle: "长期支持服务器版（自动解析最新小版本）",
    fileName: "ubuntu-24.04-live-server-amd64.iso",
    downloadKind: "direct",
    mirrorUrl: "https://mirrors.tuna.tsinghua.edu.cn/ubuntu-releases/24.04/",
    officialUrl: "https://releases.ubuntu.com/24.04/",
    sizeBytes: 0,
  },
  {
    id: "ubuntu-2404-desktop",
    osGroup: "ubuntu",
    region: null,
    label: "Desktop",
    locale: "amd64",
    title: "Ubuntu 24.04 LTS Desktop",
    subtitle: "长期支持桌面版（自动解析最新小版本）",
    fileName: "ubuntu-24.04-desktop-amd64.iso",
    downloadKind: "direct",
    mirrorUrl: "https://mirrors.tuna.tsinghua.edu.cn/ubuntu-releases/24.04/",
    officialUrl: "https://releases.ubuntu.com/24.04/",
    sizeBytes: 0,
  },
  {
    id: "debian-stable-netinst",
    osGroup: "debian",
    region: null,
    label: "Netinst",
    locale: "amd64",
    title: "Debian Stable Netinst",
    subtitle: "当前稳定版网络安装镜像（轻量快速）",
    fileName: "debian-stable-amd64-netinst.iso",
    downloadKind: "direct",
    mirrorUrl:
      "https://mirrors.tuna.tsinghua.edu.cn/debian-cd/current/amd64/iso-cd/",
    officialUrl: "https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/",
    sizeBytes: 0,
  },
  {
    id: "rocky-9-minimal",
    osGroup: "rhel",
    region: null,
    label: "Minimal",
    locale: "x86_64",
    title: "Rocky Linux 9 Minimal",
    subtitle: "RHEL 兼容最小化镜像（南大 / 官方源）",
    fileName: "Rocky-9-latest-x86_64-minimal.iso",
    downloadKind: "direct",
    mirrorUrl:
      "https://mirrors.nju.edu.cn/rocky/9/isos/x86_64/Rocky-9-latest-x86_64-minimal.iso",
    officialUrl:
      "https://download.rockylinux.org/pub/rocky/9/isos/x86_64/Rocky-9-latest-x86_64-minimal.iso",
    sizeBytes: 0,
  },
  {
    id: "alma-9-minimal",
    osGroup: "rhel",
    region: null,
    label: "Minimal",
    locale: "x86_64",
    title: "AlmaLinux 9 Minimal",
    subtitle: "RHEL 兼容最小化镜像（南大 / 官方源）",
    fileName: "AlmaLinux-9-latest-x86_64-minimal.iso",
    downloadKind: "direct",
    mirrorUrl:
      "https://mirrors.nju.edu.cn/almalinux/9/isos/x86_64/AlmaLinux-9-latest-x86_64-minimal.iso",
    officialUrl:
      "https://repo.almalinux.org/almalinux/9/isos/x86_64/AlmaLinux-9-latest-x86_64-minimal.iso",
    sizeBytes: 0,
  },
  {
    id: "arch-latest",
    osGroup: "linux",
    region: null,
    label: "Rolling",
    locale: "x86_64",
    title: "Arch Linux（最新版）",
    subtitle: "滚动发行版最新安装镜像（清华 / 官方源）",
    fileName: "archlinux-x86_64.iso",
    downloadKind: "direct",
    mirrorUrl:
      "https://mirrors.tuna.tsinghua.edu.cn/archlinux/iso/latest/archlinux-x86_64.iso",
    officialUrl:
      "https://geo.mirror.pkgbuild.com/iso/latest/archlinux-x86_64.iso",
    sizeBytes: 0,
  },
  {
    id: "alpine-latest",
    osGroup: "linux",
    region: null,
    label: "Standard",
    locale: "x86_64",
    title: "Alpine Linux Standard",
    subtitle: "超轻量安全 Linux 稳定版（约 200 MB）",
    fileName: "alpine-standard-x86_64.iso",
    downloadKind: "direct",
    mirrorUrl:
      "https://mirrors.tuna.tsinghua.edu.cn/alpine/latest-stable/releases/x86_64/",
    officialUrl:
      "https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/x86_64/",
    sizeBytes: 0,
  },
];

let cancelDemoDownload = false;

const norm = (p: string) => p.replace(/\\+$/, "").toLowerCase();

function mockIsoMeta(
  fileName: string,
  fallbackTitle?: string,
  fallbackLocale?: string,
) {
  const lower = fileName.toLowerCase();
  const osGroup = detectOsGroup(fileName);
  let arch = "";
  if (lower.includes("arm64")) arch = "arm64";
  else if (lower.includes("amd64")) arch = "amd64";
  else if (lower.includes("x86_64")) arch = "x86_64";
  else if (lower.includes("x64")) arch = "x64";

  let locale = fallbackLocale || "";
  if (!locale) {
    if (lower.includes("zh-cn")) locale = "zh-CN";
    else if (lower.includes("en-us")) locale = "en-US";
    else if (lower.includes("ja-jp")) locale = "ja-JP";
    else if (lower.includes("ko-kr")) locale = "ko-KR";
  }

  let version = "";
  const verMatch = fileName.match(/\d+\.\d+(?:\.\d+)?/);
  if (verMatch) version = verMatch[0];

  let displayName = fallbackTitle || fileName.replace(/\.iso$/i, "");
  let volumeId = "";
  if (osGroup === "windows") {
    displayName = lower.includes("win10") ? "Windows 10" : "Windows 11";
    volumeId = locale
      ? `CCCOMA_X64FRE_${locale.toUpperCase()}_DV9`
      : "CCCOMA_X64FRE_DV9";
    if (!arch) arch = "x64";
  } else if (osGroup === "ubuntu") {
    const edition = lower.includes("server")
      ? " Server"
      : lower.includes("desktop")
        ? " Desktop"
        : "";
    displayName = version
      ? `Ubuntu ${version} LTS${edition}`
      : `Ubuntu${edition}`;
    volumeId = version
      ? `Ubuntu${edition.trim() ? "-" + edition.trim() : ""} ${version} LTS ${arch || "amd64"}`
      : "";
  }
  return {
    osGroup,
    displayName,
    version,
    arch,
    locale,
    volumeId,
  };
}
const summary = (vm: MockVm) => ({
  id: vm.id,
  name: vm.name,
  state: vm.state,
  switches: [...vm.switches],
  cpu: vm.cpu,
  memoryGb: vm.memoryGb,
  generation: vm.generation,
  dynamicMemory: vm.dynamicMemory,
  nestedVirtualization: vm.nestedVirtualization,
  tpmEnabled: vm.tpmEnabled,
  isoPath: vm.isoPath ?? "",
  status: vm.endpoints.length ? "protected" : "open",
  endpoints: [...vm.endpoints],
  currentSwitch: vm.switches[0] ?? "",
  restricted: vm.endpoints.length > 0,
  spares: [],
});

function protectedDisks(excludeId: string): Set<string> {
  const set = new Set<string>();
  const byPath = new Map<string, string | undefined>();
  for (const vm of machines) {
    for (const d of vm.disks) {
      byPath.set(norm(d.path), d.parentPath);
    }
  }
  for (const vm of machines) {
    if (vm.id === excludeId) continue;
    for (const d of vm.disks) {
      let cur: string | undefined = d.path;
      const seen = new Set<string>();
      while (cur) {
        const key = norm(cur);
        if (seen.has(key)) break;
        seen.add(key);
        set.add(key);
        cur = byPath.get(key);
      }
    }
  }
  return set;
}

let demoUpdateDeferred = false;
let demoUpdateReadyVersion = "";

export async function mock(cmd: string, args: Record<string, unknown>) {
  if (cmd === "check_app_update") {
    const injected = (
      window as { __DEMO_UPDATE_INFO__?: Record<string, unknown> }
    ).__DEMO_UPDATE_INFO__;
    if (injected) {
      const latestVersion = String(injected.latestVersion ?? "");
      return {
        ready:
          Boolean(injected.ready) ||
          (latestVersion !== "" && demoUpdateReadyVersion === latestVersion),
        deferred: Boolean(injected.deferred) || demoUpdateDeferred,
        ...injected,
      };
    }
    return {
      currentVersion: "0.1.0",
      latestVersion: "0.1.0",
      hasUpdate: false,
      noReleases: false,
      installKind: "portable",
      releaseName: "",
      notes: "",
      publishedAt: "",
      releaseUrl: "https://github.com/seansongx/hyper-desk/releases",
      assetName: "",
      assetKind: "",
      assetSize: 0,
      ready: false,
      deferred: false,
    };
  }
  if (cmd === "download_app_update") {
    const injected = (
      window as { __DEMO_UPDATE_INFO__?: Record<string, unknown> }
    ).__DEMO_UPDATE_INFO__;
    const version = String(injected?.latestVersion ?? "0.2.0");
    const emit = (detail: Record<string, unknown>) =>
      window.dispatchEvent(
        new CustomEvent("demo-app-update-progress", { detail }),
      );
    emit({
      stage: "downloading",
      downloaded: 1_200_000,
      total: 2_400_000,
      speed: 2_400_000,
      percent: 50,
    });
    await new Promise((r) => setTimeout(r, 60));
    emit({
      stage: "verifying",
      downloaded: 2_400_000,
      total: 2_400_000,
      speed: 0,
      percent: 100,
    });
    await new Promise((r) => setTimeout(r, 60));
    demoUpdateReadyVersion = version;
    emit({
      stage: "ready",
      downloaded: 2_400_000,
      total: 2_400_000,
      speed: 0,
      percent: 100,
    });
    return { ready: true, version, deferred: demoUpdateDeferred };
  }
  if (cmd === "defer_app_update") {
    demoUpdateDeferred = true;
    return { deferred: true, version: demoUpdateReadyVersion || "0.2.0" };
  }
  if (cmd === "install_app_update") {
    const emit = (detail: Record<string, unknown>) =>
      window.dispatchEvent(
        new CustomEvent("demo-app-update-progress", { detail }),
      );
    emit({
      stage: "installing",
      downloaded: 2_400_000,
      total: 2_400_000,
      speed: 0,
      percent: 100,
    });
    return { started: true, restarting: true };
  }
  if (cmd === "open_release_page") return { opened: true };
  if (cmd === "list_vms") return machines.map(summary);
  if (cmd === "list_cached_images") {
    const cacheDir = String(args.imagesDir ?? "D:\\Dev\\VMs\\_images").replace(
      /\\+$/,
      "",
    );
    const cachedIsos = demoPresets
      .filter((p) => p.sizeBytes > 0)
      .map((p) => ({
        fileName: p.fileName,
        path: `${cacheDir}\\${p.fileName}`,
        sizeBytes: p.sizeBytes,
        ...mockIsoMeta(p.fileName, p.title, p.locale),
      }));
    return {
      cacheDir,
      presets: demoPresets.map((p) => ({
        ...p,
        cachedPath: p.sizeBytes > 0 ? `${cacheDir}\\${p.fileName}` : "",
      })),
      regions: demoPresets
        .filter((p) => p.region !== null)
        .map((p) => ({
          region: p.region,
          label: p.label,
          locale: p.locale,
          title: p.title,
          fileName: p.fileName,
          officialUrl: p.officialUrl,
          sizeBytes: p.sizeBytes,
          cachedPath: p.sizeBytes > 0 ? `${cacheDir}\\${p.fileName}` : "",
        })),
      extraIsos: [],
      cachedIsos,
    };
  }
  if (cmd === "pick_local_iso") {
    return {
      files: [
        {
          path: "F:\\Downloads\\ubuntu-24.04.5-live-server-amd64.iso",
          fileName: "ubuntu-24.04.5-live-server-amd64.iso",
          sizeBytes: 2576980377,
          exists: true,
          osGroup: "ubuntu",
          displayName: "Ubuntu 24.04.5 LTS Server",
          version: "24.04.5 LTS",
          arch: "amd64",
          locale: "",
          volumeId: "Ubuntu-Server 24.04.5 LTS amd64",
        },
      ],
    };
  }
  if (cmd === "inspect_local_isos") {
    const paths = Array.isArray(args.paths) ? args.paths : [];
    return paths.map((raw) => {
      const p = String(raw ?? "").trim();
      const fileName = p.split(/[/\\]/).pop() || p;
      return {
        path: p,
        fileName,
        sizeBytes: 2576980377,
        exists: true,
        ...mockIsoMeta(fileName),
      };
    });
  }
  if (cmd === "delete_cached_image") {
    const fileName = String(args.fileName ?? "");
    const target = demoPresets.find((p) => p.fileName === fileName);
    if (target) target.sizeBytes = 0;
    return { deleted: true, fileName };
  }
  if (cmd === "open_images_dir") {
    const imagesDir = String(args.imagesDir ?? "D:\\Dev\\VMs\\_images").replace(
      /\\+$/,
      "",
    );
    return { opened: true, path: imagesDir };
  }
  if (cmd === "open_download_page") {
    const regionCode = String(args.region ?? "");
    const target = demoPresets.find(
      (p) => p.region === regionCode || p.id === regionCode,
    );
    if (!target) throw new Error("不支持的预设镜像");
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("demo-iso-download-captured", {
          detail: {
            region: target.region ?? target.id,
            url: `https://software.download.prss.microsoft.com/dbazure/${target.fileName}?t=demo`,
          },
        }),
      );
    }, 80);
    return { opened: true };
  }
  if (cmd === "cancel_image_download") {
    cancelDemoDownload = true;
    return { cancelled: true };
  }
  if (cmd === "start_image_download") {
    const targetKey = String(args.region ?? "");
    const url = String(args.url ?? "").trim();
    const imagesDir = String(args.imagesDir ?? "D:\\Dev\\VMs\\_images").replace(
      /\\+$/,
      "",
    );
    const target = demoPresets.find(
      (p) => p.id === targetKey || p.region === targetKey,
    );
    if (!target) throw new Error("不支持的预设镜像");
    if (!url) {
      if (target.downloadKind !== "direct") {
        throw new Error(
          "请先粘贴该地区 Windows ISO 的直链地址或通过微软官网获取",
        );
      }
    } else if (!/^https?:\/\/\S+$/i.test(url)) {
      throw new Error("下载链接必须以 http:// 或 https:// 开头");
    }
    cancelDemoDownload = false;
    const total = target.osGroup === "windows" ? 5400000000 : 2800000000;
    for (const percent of [35, 72, 100]) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (cancelDemoDownload) throw new Error("已取消下载");
      window.dispatchEvent(
        new CustomEvent("demo-iso-download-progress", {
          detail: {
            id: target.id,
            region: target.region ?? "",
            downloaded: Math.round((total * percent) / 100),
            total,
            speed: 98000000,
            percent,
          },
        }),
      );
    }
    target.sizeBytes = total;
    return {
      id: target.id,
      region: target.region ?? "",
      path: `${imagesDir}\\${target.fileName}`,
      sizeBytes: total,
    };
  }
  if (cmd === "host_info") {
    return {
      switches: [{ name: "Default Switch", type: "Internal" }],
      defaultPath: "D:\\Dev\\VMs",
      suggestedPaths: [
        "D:\\Dev\\VMs",
        "C:\\ProgramData\\Microsoft\\Windows\\Hyper-V",
      ],
      maxCpu: 16,
      existingVhds: [],
    };
  }
  if (cmd === "list_vhds") {
    return Array.from(
      new Set(machines.flatMap((m) => m.disks.map((d) => d.path))),
    ).sort();
  }
  if (cmd === "create_vm") {
    const spec = (args.spec ?? args) as Record<string, unknown>;
    const name = String(spec.name ?? "").trim();
    if (!name) throw new Error("请输入虚拟机名称");
    if (machines.some((m) => m.name.toLowerCase() === name.toLowerCase())) {
      throw new Error("已存在同名虚拟机");
    }
    const basePath = String(spec.basePath ?? "D:\\Dev\\VMs").replace(
      /\\+$/,
      "",
    );
    const vmPath = `${basePath}\\${name}`;
    const diskMode = String(spec.diskMode ?? "blank");
    const sourceVhd = String(spec.sourceVhd ?? "").trim();
    const switchName = String(spec.switchName ?? "").trim();
    const generation = Number(spec.generation ?? 2);
    const nestedVirtualization = Boolean(spec.nestedVirtualization);
    const tpmEnabled =
      generation === 2 ? Boolean(spec.tpmEnabled ?? true) : false;
    const created: MockVm = {
      id: `demo-00${nextDemoId++}`,
      name,
      state: "Off",
      switches: [switchName],
      cpu: Number(spec.cpu ?? 4),
      memoryGb: Number(spec.memoryGb ?? 8),
      generation,
      dynamicMemory: nestedVirtualization ? false : Boolean(spec.dynamicMemory),
      nestedVirtualization,
      tpmEnabled,
      path: vmPath,
      disks: [
        {
          path: `${vmPath}\\Virtual Hard Disks\\${name}.vhdx`,
          parentPath: diskMode === "diff" && sourceVhd ? sourceVhd : undefined,
        },
      ],
      endpoints: [],
      dhcp: false,
    };
    machines.push(created);
    return summary(created);
  }
  const index = machines.findIndex((m) => m.id === args.id);
  const vm = machines[index];
  if (!vm) throw new Error("未找到目标虚拟机");
  if (cmd === "inspect_delete_vm") {
    const locked = protectedDisks(vm.id);
    return {
      id: vm.id,
      name: vm.name,
      state: vm.state,
      path: vm.path,
      snapshotsCount: 0,
      disks: vm.disks.map((d) => ({
        path: d.path,
        shared: locked.has(norm(d.path)),
      })),
    };
  }
  if (cmd === "delete_vm") {
    if (String(args.confirmName ?? "") !== vm.name) {
      throw new Error("虚拟机名称不匹配，已取消删除");
    }
    if (vm.state !== "Off" && !args.force) {
      throw new Error("虚拟机当前未关机，请先关机或勾选强制关闭后删除");
    }
    const locked = protectedDisks(vm.id);
    machines.splice(index, 1);
    const deletedFiles: string[] = [];
    const skippedFiles: string[] = [];
    if (args.deleteFiles) {
      for (const d of vm.disks) {
        if (locked.has(norm(d.path))) skippedFiles.push(d.path);
        else deletedFiles.push(d.path);
      }
      if (!skippedFiles.length) deletedFiles.push(vm.path);
    }
    return { deleted: true, name: vm.name, deletedFiles, skippedFiles };
  }
  if (cmd === "power_vm") {
    const action = String(args.action ?? "");
    if (action === "start") vm.state = "Running";
    else if (action === "shutdown" || action === "turnoff") vm.state = "Off";
    else throw new Error("无效电源操作");
    return summary(vm);
  }
  if (cmd === "connect_vm") {
    return summary(vm);
  }
  if (cmd === "set_nested_virt") {
    if (vm.state !== "Off") {
      throw new Error("修改嵌套虚拟化前请先关闭虚拟机");
    }
    const enabled = Boolean(args.enabled);
    vm.nestedVirtualization = enabled;
    if (enabled) vm.dynamicMemory = false;
    return summary(vm);
  }
  if (cmd === "set_tpm") {
    if (vm.generation !== 2) {
      throw new Error("只有第 2 代虚拟机支持 TPM 2.0");
    }
    if (vm.state !== "Off") {
      throw new Error("修改 TPM 2.0 前请先关闭虚拟机");
    }
    vm.tpmEnabled = Boolean(args.enabled);
    return summary(vm);
  }
  if (cmd === "update_vm") {
    const spec = (args.spec ?? {}) as Record<string, unknown>;
    const name = String(spec.name ?? "").trim();
    if (!name) throw new Error("虚拟机名称不能为空");
    const cpu = Number(spec.cpu ?? vm.cpu);
    const memoryGb = Number(spec.memoryGb ?? vm.memoryGb);
    const nestedVirtualization = Boolean(spec.nestedVirtualization);
    const dynamicMemory = nestedVirtualization
      ? false
      : Boolean(spec.dynamicMemory);
    const tpmEnabled = vm.generation === 2 ? Boolean(spec.tpmEnabled) : false;
    const switchName = String(spec.switchName ?? "").trim();
    const isoPath = String(spec.isoPath ?? "").trim();

    const hardwareChanged =
      name !== vm.name ||
      cpu !== vm.cpu ||
      memoryGb !== vm.memoryGb ||
      dynamicMemory !== vm.dynamicMemory ||
      nestedVirtualization !== vm.nestedVirtualization ||
      (vm.generation === 2 && tpmEnabled !== vm.tpmEnabled);

    if (vm.state !== "Off" && hardwareChanged) {
      throw new Error(
        "虚拟机运行中，仅支持修改虚拟交换机和 ISO 镜像；修改名称、CPU、内存、嵌套虚拟化或 TPM 2.0 请先关机",
      );
    }
    if (
      name.toLowerCase() !== vm.name.toLowerCase() &&
      machines.some(
        (m) => m.id !== vm.id && m.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      throw new Error("已存在同名虚拟机");
    }

    vm.name = name;
    vm.cpu = cpu;
    vm.memoryGb = memoryGb;
    vm.dynamicMemory = dynamicMemory;
    vm.nestedVirtualization = nestedVirtualization;
    vm.tpmEnabled = tpmEnabled;
    if (vm.switches.length > 0) {
      vm.switches = [switchName, ...vm.switches.slice(1)];
    } else if (switchName) {
      vm.switches = [switchName];
    }
    vm.isoPath = isoPath;
    return summary(vm);
  }
  if (cmd === "apply") {
    vm.endpoints = [...(args.targets as string[])].sort();
    if (args.allowDhcp) vm.dhcp = true;
  } else if (cmd === "clear_rules") {
    vm.endpoints = [];
    vm.dhcp = false;
  }
  const endpoints = vm.endpoints;
  const dhcpRules = vm.dhcp
    ? [
        { direction: "Outbound", remote: "255.255.255.255/32", weight: 51 },
        { direction: "Outbound", remote: "10.0.0.0/8", weight: 52 },
        { direction: "Outbound", remote: "172.16.0.0/12", weight: 53 },
        { direction: "Outbound", remote: "192.168.0.0/16", weight: 54 },
        { direction: "Inbound", remote: "10.0.0.0/8", weight: 55 },
        { direction: "Inbound", remote: "172.16.0.0/12", weight: 56 },
        { direction: "Inbound", remote: "192.168.0.0/16", weight: 57 },
      ].map(({ direction, remote, weight }) => ({
        protocol: "UDP",
        action: "Allow",
        direction,
        stateful: false,
        weight,
        remote,
        port: "67",
        local: "Any",
        lp: "68",
        timeout: 0,
        isolation: 0,
      }))
    : [];
  const rules = endpoints.length
    ? [
        ...endpoints.flatMap((ep, idx) => {
          const [remote, port] = ep.split(":");
          return ["TCP", "UDP"].map((protocol, j) => ({
            protocol,
            action: "Allow",
            direction: "Outbound",
            stateful: true,
            weight: 101 + idx * 2 + j,
            remote: remote + "/32",
            port: port || "Any",
            local: "Any",
            lp: "Any",
            timeout: 300,
            isolation: 0,
          }));
        }),
        ...dhcpRules,
        ...["Outbound", "Inbound"].map((direction) => ({
          protocol: "Any",
          action: "Deny",
          direction,
          stateful: false,
          weight: 1,
          remote: "Any",
          port: "Any",
          local: "Any",
          lp: "Any",
          timeout: 0,
          isolation: 0,
        })),
      ]
    : [];
  const view = {
    endpoints,
    dhcp: vm.dhcp,
    dhcpComplete: vm.dhcp,
    dhcpCount: dhcpRules.length,
    status: endpoints.length ? "protected" : "open",
    reason: endpoints.length
      ? "已核对默认拒绝和有状态 TCP / UDP 放行"
      : "当前网卡没有访问控制规则",
    adapters: [
      {
        id: "demo-nic",
        name: "网络适配器",
        connected: true,
        switch: vm.switches[0] || "",
        rules,
        basic: [],
      },
    ],
  };
  if (cmd === "clear_rules") return { view };
  if (cmd === "apply" || cmd === "check_tcp") {
    const probes = Object.fromEntries(
      endpoints.filter((ep) => ep.includes(":")).map((ep) => [ep, true]),
    );
    return { view, probes };
  }
  return view;
}
