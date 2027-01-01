export type VM = {
  id: string;
  name: string;
  state: string;
  switches: string[];
  /** 编辑配置时会修改的那块网卡所连的交换机 */
  currentSwitch?: string;
  cpu?: number;
  memoryGb?: number;
  generation?: number;
  dynamicMemory?: boolean;
  nestedVirtualization?: boolean;
  tpmEnabled?: boolean;
  isoPath?: string;
  status?: "protected" | "check" | "open" | "blocked";
  endpoints?: string[];
  /** false 表示有网卡可能直接联网 */
  restricted?: boolean;
  /** 未连接且没有限制规则的网卡 */
  spares?: string[];
};

export type Rule = {
  direction: string;
  action: string;
  protocol: string;
  local: string;
  lp: string;
  remote: string;
  port: string;
  stateful: boolean;
  weight: number;
  timeout: number;
  isolation: number;
};

export type Adapter = {
  id: string;
  name: string;
  switch: string;
  connected: boolean;
  rules: Rule[];
  basic: unknown[];
};

export type View = {
  status: "protected" | "check" | "open" | "blocked";
  reason: string;
  endpoints: string[];
  dhcp?: boolean;
  dhcpComplete?: boolean;
  dhcpCount?: number;
  spares?: string[];
  adapters: Adapter[];
};

export type Probes = Record<string, boolean>;

export type HostInfo = {
  switches: { name: string; type: string }[];
  defaultPath: string;
  suggestedPaths: string[];
  maxCpu: number;
  existingVhds: string[];
};

export type DeleteInfo = {
  id: string;
  name: string;
  state: string;
  path: string;
  snapshotsCount: number;
  disks: { path: string; shared: boolean }[];
};

export type DiskMode = "blank" | "copy" | "diff";

export type PowerAction = "start" | "shutdown" | "turnoff";

export type CreateVmInput = {
  name: string;
  generation: number;
  cpu: number;
  memoryGb: number;
  dynamicMemory: boolean;
  nestedVirtualization: boolean;
  tpmEnabled: boolean;
  switchName: string;
  basePath: string;
  diskMode: DiskMode;
  diskGb: number;
  sourceVhd: string;
  isoPath: string;
};

export type UpdateVmInput = {
  name: string;
  cpu: number;
  memoryGb: number;
  dynamicMemory: boolean;
  nestedVirtualization: boolean;
  tpmEnabled: boolean;
  switchName: string;
  isoPath: string;
};

export type DeleteVmInput = {
  id: string;
  confirmName: string;
  force: boolean;
  deleteFiles: boolean;
};

export type DeleteVmResult = {
  deleted: boolean;
  name: string;
  deletedFiles: string[];
  skippedFiles: string[];
};

export type NavPage = "vms" | "images" | "settings";

export type AppSettings = {
  vmBasePath: string;
  imagesDir: string;
  defaultSwitch: string;
  defaultGeneration: 1 | 2;
  defaultCpu: number;
  defaultMemoryGb: number;
  defaultDynamicMemory: boolean;
  defaultNestedVirtualization: boolean;
  defaultTpmEnabled: boolean;
  defaultDiskGb: number;
};

export type ModalKind =
  "" | "create" | "edit" | "delete" | "turnoff" | "outbound" | "update";

export type ImageRegion = "cn" | "us" | "kr" | "jp";

export type OsGroup =
  "windows" | "ubuntu" | "debian" | "rhel" | "linux" | "other";

export type MirrorSource = "mirror" | "official";

export type PresetImage = {
  id: string;
  osGroup: OsGroup;
  region: ImageRegion | null;
  label: string;
  locale: string;
  title: string;
  subtitle: string;
  fileName: string;
  downloadKind: "microsoft_page" | "direct";
  mirrorUrl: string;
  officialUrl: string;
  cachedPath: string;
  sizeBytes: number;
};

export type RegionImage = {
  region: ImageRegion;
  label: string;
  locale: string;
  title: string;
  fileName: string;
  officialUrl: string;
  cachedPath: string;
  sizeBytes: number;
};

export type ExtraIso = {
  fileName: string;
  path: string;
  sizeBytes: number;
  osGroup: OsGroup;
  displayName?: string;
  version?: string;
  arch?: string;
  locale?: string;
  volumeId?: string;
};

export type CachedIso = {
  fileName: string;
  path: string;
  sizeBytes: number;
  osGroup: OsGroup;
  displayName: string;
  version: string;
  arch: string;
  locale: string;
  volumeId: string;
};

export type LocalIsoRecord = {
  path: string;
  fileName: string;
  osGroup: OsGroup;
  sizeBytes: number;
  exists?: boolean;
  displayName?: string;
  version?: string;
  arch?: string;
  locale?: string;
  volumeId?: string;
};

export type InspectedIso = {
  path: string;
  fileName: string;
  sizeBytes: number;
  exists: boolean;
  osGroup: OsGroup;
  displayName?: string;
  version?: string;
  arch?: string;
  locale?: string;
  volumeId?: string;
};

export type ImageCatalog = {
  cacheDir: string;
  presets: PresetImage[];
  regions: RegionImage[];
  extraIsos: ExtraIso[];
  cachedIsos: CachedIso[];
};

export type DownloadProgress = {
  id?: string;
  region: ImageRegion | "";
  downloaded: number;
  total: number;
  speed: number;
  percent: number | null;
};

export type DownloadResult = {
  id?: string;
  region: ImageRegion | "";
  path: string;
  sizeBytes: number;
};

export type AppUpdateInfo = {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  noReleases: boolean;
  installKind: "portable" | "nsis" | "installed";
  releaseName: string;
  notes: string;
  publishedAt: string;
  releaseUrl: string;
  assetName: string;
  assetKind: "" | "portable" | "nsis" | "msi";
  assetSize: number;
  ready?: boolean;
  deferred?: boolean;
  /** 当前版本低于官网设定的最低可用版本 */
  mandatory?: boolean;
};

export type AppUpdateProgress = {
  stage: "downloading" | "verifying" | "ready" | "installing";
  downloaded: number;
  total: number;
  speed: number;
  percent: number | null;
};

export type DownloadUpdateResult = {
  ready: boolean;
  version: string;
  deferred: boolean;
};

export type DeferUpdateResult = {
  deferred: boolean;
  version: string;
};

export type InstallUpdateResult = {
  started: boolean;
  restarting: boolean;
};
