export type VM = {
  id: string;
  name: string;
  state: string;
  switches: string[];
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
  switchName: string;
  basePath: string;
  diskMode: DiskMode;
  diskGb: number;
  sourceVhd: string;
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

export type ModalKind =
  "" | "preview" | "clear" | "verify" | "create" | "delete" | "turnoff";
