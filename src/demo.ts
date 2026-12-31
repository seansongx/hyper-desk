const vms = ["Claude-Seoul", "REA"].map((name, i) => ({
  name,
  id: "demo-00" + i,
  state: i ? "Off" : "Running",
  switches: ["Default Switch"],
}));
const nodes: string[][] = [["91.193.233.136:8388"], []];
export function mock(cmd: string, args: Record<string, unknown>) {
  if (cmd === "list_vms") return vms;
  const index = vms.findIndex((m) => m.id === args.id);
  if (cmd === "apply") {
    nodes[index] = [...(args.targets as string[])].sort();
  } else if (cmd === "clear_rules") {
    nodes[index] = [];
  }
  const endpoints = nodes[index] ?? [];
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
        switch: "Default Switch",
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
