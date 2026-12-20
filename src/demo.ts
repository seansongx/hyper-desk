const vms = ["Claude-Seoul", "REA"].map((name, i) => ({
  name,
  id: "demo-00" + i,
  state: i ? "Off" : "Running",
  switches: ["Default Switch"],
}));
const nodes = ["91.193.233.136:8388", ""];
export function mock(cmd: string, args: Record<string, unknown>) {
  if (cmd === "list_vms") return vms;
  const index = vms.findIndex((m) => m.id === args.id);
  if (cmd === "apply") nodes[index] = args.ip + ":" + args.port;
  const endpoint = nodes[index];
  const [remote, port] = endpoint.split(":");
  const rules = endpoint
    ? ["TCP", "UDP", "Any", "Any"].map((protocol, i) => ({
        protocol,
        action: i < 2 ? "Allow" : "Deny",
        direction: i === 3 ? "Inbound" : "Outbound",
        stateful: i < 2,
        weight: i < 2 ? 102 - i : 1,
        remote: i < 2 ? remote + "/32" : "Any",
        port: i < 2 ? port : "Any",
        local: "Any",
        lp: "Any",
        timeout: i < 2 ? 300 : 0,
        isolation: 0,
      }))
    : [];
  const view = {
    endpoint,
    status: endpoint ? "protected" : "open",
    reason: "当前网卡没有访问控制规则",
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
  return ["apply", "check_tcp"].includes(cmd) ? { view, tcp: true } : view;
}
