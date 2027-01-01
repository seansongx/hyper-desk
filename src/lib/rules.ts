import type { Adapter, Probes, VM, View } from "./types";

export const STATUS_LABELS: Record<View["status"], string> = {
  protected: "已限制出站",
  check: "需检查",
  open: "未限制",
  blocked: "已阻断",
};

export const EXIT_CHECK_COMMAND =
  "curl.exe -fsS --max-time 10 https://api.ipify.org";

export const isValidIpv4 = (ip: string) =>
  ip.split(".").length === 4 &&
  ip.split(".").every((x) => /^(0|[1-9]\d{0,2})$/.test(x) && +x < 256);

export const isValidPort = (port: string) =>
  !port || (/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535);

const anyField = (value: string) => /^(any|\*|)$/i.test(value);

const DHCP_PRIVATE_CIDRS = new Set([
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
]);

function isDhcpRemote(remote: string) {
  if (DHCP_PRIVATE_CIDRS.has(remote)) return true;
  const ip = remote.replace(/\/32$/, "");
  return (
    isValidIpv4(ip) &&
    /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|255\.255\.255\.255$)/.test(ip)
  );
}

// Presentation only. Preserve all rules in the original backend snapshot.
export function defaultRulesFor({ rules }: Adapter) {
  const denies = rules.filter(
    (r) =>
      r.action === "Deny" &&
      !r.stateful &&
      anyField(r.lp) &&
      anyField(r.port) &&
      (anyField(r.protocol) || r.protocol === "256") &&
      (anyField(r.remote) || ["0.0.0.0/0", "::/0"].includes(r.remote)),
  );
  return rules.filter((r) => {
    if (
      r.isolation !== 0 ||
      !anyField(r.local) ||
      !["Inbound", "Outbound"].includes(r.direction)
    ) {
      return false;
    }
    const peers = rules.filter((p) => p !== r && p.direction === r.direction);
    if (peers.some((p) => p.weight === r.weight)) return false;
    if (denies.includes(r)) {
      return !peers.some(
        (p) =>
          (p.action === "Allow" && p.weight <= r.weight) ||
          (denies.includes(p) &&
            (anyField(p.remote) ||
              anyField(r.remote) ||
              p.remote === r.remote)),
      );
    }
    return (
      r.action === "Allow" &&
      /^(UDP|17)$/i.test(r.protocol) &&
      r.lp === "68" &&
      r.port === "67" &&
      isDhcpRemote(r.remote) &&
      !denies.some((p) => p.direction === r.direction && p.weight >= r.weight)
    );
  });
}

export const isRestricted = (view: View) =>
  view.status === "protected" ||
  view.status === "blocked" ||
  !view.adapters.some((a) => a.connected);

export const formatSwitches = (vm: Pick<VM, "switches">) =>
  vm.switches.map((s) => s || "未连接").join(" · ") || "无网卡";

export const formatVmState = (rawState: string) =>
  ({ Running: "运行中", Off: "已关机", Saved: "已保存", Paused: "已暂停" })[
    rawState
  ] || rawState;

export function formatVmSpec(
  vm: Pick<VM, "cpu" | "memoryGb" | "dynamicMemory">,
) {
  const parts: string[] = [];
  if (typeof vm.cpu === "number" && vm.cpu > 0) parts.push(`${vm.cpu} vCPU`);
  if (typeof vm.memoryGb === "number" && vm.memoryGb > 0) {
    parts.push(`${vm.memoryGb} GB`);
  }
  if (!parts.length) return "—";
  return vm.dynamicMemory ? `${parts.join(" · ")} · 动态` : parts.join(" · ");
}

export const isAccessDeniedError = (error: string) =>
  /required permission|access is denied|所需的权限|拒绝访问/i.test(error);

export function summarizeProbes(probes?: Probes) {
  const entries = probes ? Object.entries(probes) : [];
  const okCount = entries.filter(([, ok]) => ok).length;
  const title = entries
    .map(([ep, ok]) => `${ep} ${ok ? "可连接" : "连接失败"}`)
    .join("\n");
  const text =
    probes === undefined
      ? "未检测"
      : entries.length === 0
        ? "未指定端口"
        : entries.length === 1
          ? okCount === 1
            ? "可连接"
            : "连接失败"
          : `${okCount}/${entries.length} 可连接`;
  return {
    text,
    title,
    allOk: entries.length > 0 && okCount === entries.length,
  };
}
