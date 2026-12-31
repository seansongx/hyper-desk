type MockDisk = { path: string; parentPath?: string };
type MockVm = {
  id: string;
  name: string;
  state: string;
  switches: string[];
  path: string;
  disks: MockDisk[];
  endpoints: string[];
};

const machines: MockVm[] = [
  {
    name: "Claude-Seoul",
    id: "demo-000",
    state: "Running",
    switches: ["Default Switch"],
    path: "D:\\Dev\\VMs\\Claude-Seoul",
    disks: [
      {
        path: "D:\\Dev\\VMs\\Claude-Seoul\\Virtual Hard Disks\\Claude-Seoul-OS.vhdx",
      },
    ],
    endpoints: ["91.193.233.136:8388"],
  },
  {
    name: "REA",
    id: "demo-001",
    state: "Off",
    switches: ["Default Switch"],
    path: "D:\\Dev\\VMs\\REA",
    disks: [{ path: "D:\\Dev\\VMs\\REA\\Virtual Hard Disks\\REA.vhdx" }],
    endpoints: [],
  },
];

let nextDemoId = 2;

const norm = (p: string) => p.replace(/\\+$/, "").toLowerCase();
const summary = (vm: MockVm) => ({
  id: vm.id,
  name: vm.name,
  state: vm.state,
  switches: [...vm.switches],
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

export function mock(cmd: string, args: Record<string, unknown>) {
  if (cmd === "list_vms") return machines.map(summary);
  if (cmd === "host_info") {
    const existingVhds = Array.from(
      new Set(machines.flatMap((m) => m.disks.map((d) => d.path))),
    ).sort();
    return {
      switches: [{ name: "Default Switch", type: "Internal" }],
      defaultPath: "D:\\Dev\\VMs",
      suggestedPaths: [
        "D:\\Dev\\VMs",
        "C:\\ProgramData\\Microsoft\\Windows\\Hyper-V",
      ],
      maxCpu: 16,
      existingVhds,
    };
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
    const created: MockVm = {
      id: `demo-00${nextDemoId++}`,
      name,
      state: "Off",
      switches: [switchName],
      path: vmPath,
      disks: [
        {
          path: `${vmPath}\\Virtual Hard Disks\\${name}.vhdx`,
          parentPath: diskMode === "diff" && sourceVhd ? sourceVhd : undefined,
        },
      ],
      endpoints: [],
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
  if (cmd === "apply") {
    vm.endpoints = [...(args.targets as string[])].sort();
  } else if (cmd === "clear_rules") {
    vm.endpoints = [];
  }
  const endpoints = vm.endpoints;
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
