import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  ShieldCheck,
  ShieldAlert,
  RefreshCw,
  Monitor,
  ArrowRight,
  ArrowLeftRight,
  Network,
  Globe2,
  Activity,
  Layers3,
  ListFilter,
  Server,
  Info,
  CheckCircle2,
  Copy,
  ChevronRight,
  LockKeyhole,
  Plus,
  X,
  Unlock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import "./index.css";
import "./app.css";

type VM = { id: string; name: string; state: string; switches: string[] };
type Rule = {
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
type Adapter = {
  id: string;
  name: string;
  switch: string;
  connected: boolean;
  rules: Rule[];
  basic: unknown[];
};
type View = {
  status: "protected" | "check" | "open" | "blocked";
  reason: string;
  endpoints: string[];
  adapters: Adapter[];
};
type Probes = Record<string, boolean>;
const statuses = {
  protected: "已保护",
  check: "需检查",
  open: "未保护",
  blocked: "需检查",
};
const valid = (ip: string) =>
  ip.split(".").length === 4 &&
  ip.split(".").every((x) => /^(0|[1-9]\d{0,2})$/.test(x) && +x < 256);
// Presentation only. Preserve all rules in the original backend snapshot.
const anyField = (value: string) => /^(any|\*|)$/i.test(value);
function defaultRulesFor({ rules }: Adapter) {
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
    )
      return false;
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
    const ip = r.remote.replace(/\/32$/, "");
    return (
      r.action === "Allow" &&
      /^(UDP|17)$/i.test(r.protocol) &&
      r.lp === "68" &&
      r.port === "67" &&
      valid(ip) &&
      /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|255\.255\.255\.255$)/.test(
        ip,
      ) &&
      !denies.some((p) => p.direction === r.direction && p.weight >= r.weight)
    );
  });
}
const switches = (vm: VM) =>
  vm.switches.map((s) => s || "未连接").join(" · ") || "无网卡";
const state = (vm: VM) =>
  ({ Running: "运行中", Off: "已关机", Saved: "已保存", Paused: "已暂停" })[
    vm.state
  ] || vm.state;
const demo = import.meta.env.DEV && !isTauri();
async function api<T>(
  cmd: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  if (demo) return (await import("./demo")).mock(cmd, args) as T;
  return invoke<T>(cmd, args);
}
const command = "curl.exe -fsS --max-time 10 https://api.ipify.org";
function App() {
  const [showDefaults, setShowDefaults] = useState(false);
  const [machines, setMachines] = useState<VM[]>([]),
    [id, setId] = useState(""),
    [view, setView] = useState<View>();
  const [busy, setBusy] = useState("正在发现虚拟机"),
    [error, setError] = useState(""),
    [time, setTime] = useState("");
  const [ip, setIp] = useState(""),
    [port, setPort] = useState(""),
    [draft, setDraft] = useState<string[]>([]),
    [modal, setModal] = useState(""),
    [probes, setProbes] = useState<Probes>(),
    [write, setWrite] = useState("");
  const [exit, setExit] = useState(""),
    [entry, setEntry] = useState(""),
    [copied, setCopied] = useState(false);
  const vm = machines.find((m) => m.id === id);
  const needsAccess =
    !view &&
    /required permission|access is denied|所需的权限|拒绝访问/i.test(error);
  const good = view?.status === "protected",
    open = view?.status === "open",
    blocked = view?.status === "blocked";
  const nic = view?.adapters.find((n) => n.connected);
  const defaultRules = new Set(view?.adapters.flatMap(defaultRulesFor));
  const adapters =
    view?.adapters.map((a) => ({
      ...a,
      hasDefaults: a.rules.some((r) => defaultRules.has(r)),
      rules: showDefaults
        ? a.rules
        : a.rules.filter((r) => !defaultRules.has(r)),
    })) ?? [];
  const stamp = () =>
    setTime(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
  function reset() {
    setProbes(undefined);
    setExit("");
    setWrite("");
    setEntry("");
  }
  async function refresh(selected?: string) {
    if (selected && selected !== id) setShowDefaults(false);
    setBusy(selected ? "正在读取规则" : "正在发现虚拟机");
    setError("");
    setView(undefined);
    setDraft([]);
    reset();
    setTime("");
    setIp("");
    setPort("");
    try {
      let key = selected;
      if (!key) {
        setMachines([]);
        const list = await api<VM[]>("list_vms");
        setMachines(list);
        key = (
          list.find((m) => m.id === id) ||
          list.find((m) => m.name === "Claude-Seoul") ||
          list[0]
        )?.id;
      }
      setId(key || "");
      if (key) {
        const next = await api<View>("read_rules", { id: key });
        setView(next);
        setDraft(next.endpoints);
      }
      stamp();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  const sortedDraft = [...draft].sort();
  const currentEndpoints = [...(view?.endpoints ?? [])].sort();
  const sameAsCurrent =
    sortedDraft.length === currentEndpoints.length &&
    sortedDraft.every((item, i) => item === currentEndpoints[i]);
  async function act(
    cmd: "preview" | "apply" | "preview_clear" | "clear_rules" | "check_tcp",
  ) {
    setError("");
    setModal("");
    setBusy(
      {
        preview: "正在核对配置",
        apply: "正在写入并检测端口",
        preview_clear: "正在核对配置",
        clear_rules: "正在清除规则",
        check_tcp: "正在检测端口",
      }[cmd],
    );
    try {
      if (cmd === "preview") {
        const v = await api<View>(cmd, { id, targets: sortedDraft });
        if (JSON.stringify(v) !== JSON.stringify(view)) reset();
        setView(v);
        setModal("preview");
      } else if (cmd === "preview_clear") {
        const v = await api<View>(cmd, { id });
        if (JSON.stringify(v) !== JSON.stringify(view)) reset();
        setView(v);
        setModal("clear");
      } else if (cmd === "clear_rules") {
        reset();
        const res = await api<{ view: View }>(cmd, { id });
        setView(res.view);
        setDraft(res.view.endpoints);
        setWrite("已清除并回读确认");
      } else {
        if (cmd === "apply") reset();
        const res = await api<{ view: View; probes: Probes }>(
          cmd,
          cmd === "apply" ? { id, targets: sortedDraft } : { id },
        );
        if (cmd === "apply") {
          setWrite("已回读确认");
          setIp("");
          setPort("");
          setDraft(res.view.endpoints);
        } else if (JSON.stringify(res.view) !== JSON.stringify(view)) reset();
        setView(res.view);
        setProbes(res.probes);
      }
      stamp();
    } catch (e) {
      reset();
      setError(String(e));
      if (cmd === "apply" || cmd === "clear_rules") setWrite("未确认成功");
      try {
        const latest = await api<View>("read_rules", { id });
        setView(latest);
        if (cmd === "apply" || cmd === "clear_rules")
          setDraft(latest.endpoints);
        stamp();
      } catch {
        setView(undefined);
      }
    } finally {
      setBusy("");
    }
  }
  const portValid =
    !port || (/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535);
  const candidate = valid(ip) && portValid ? (port ? `${ip}:${port}` : ip) : "";
  const canAdd = !!candidate && !draft.includes(candidate) && draft.length < 32;
  const canPreview =
    sortedDraft.length > 0 &&
    view?.status !== "check" &&
    (!good || !sameAsCurrent);
  const activeAdapters = view?.adapters.filter((a) => a.connected) ?? [];
  const canClear =
    activeAdapters.length === 1 && activeAdapters[0].rules.length > 0 && !busy;
  const portEndpoints = (view?.endpoints ?? []).filter((e) => e.includes(":"));
  const probeEntries = probes ? Object.entries(probes) : [];
  const probeOk = probeEntries.filter(([, ok]) => ok).length;
  const probeTitle = probeEntries
    .map(([ep, ok]) => `${ep} ${ok ? "可连接" : "连接失败"}`)
    .join("\n");
  const probeText =
    probes === undefined
      ? "未检测"
      : probeEntries.length === 0
        ? "未指定端口"
        : probeEntries.length === 1
          ? probeOk === 1
            ? "可连接"
            : "连接失败"
          : `${probeOk}/${probeEntries.length} 可连接`;
  function addCandidate() {
    if (!canAdd) return;
    setDraft((prev) => [...prev, candidate]);
    setIp("");
    setPort("");
  }
  return (
    <>
      <header>
        <div className="brand">
          <span>
            <ShieldCheck size={22} />
          </span>
          VM Proxy Guard
        </div>
        <div className="flex items-center gap-4">
          <small>
            {demo
              ? "模拟环境 · 不写入宿主机"
              : busy || (time ? "上次刷新  " + time : "")}
          </small>
          <Button variant="outline" disabled={!!busy} onClick={() => refresh()}>
            <RefreshCw className={busy ? "animate-spin" : ""} />
            刷新
          </Button>
        </div>
      </header>
      <div className="layout">
        <aside>
          <div className="asideTitle">
            虚拟机 <Badge variant="secondary">{machines.length}</Badge>
          </div>
          {machines.map((m) => (
            <button
              className={"machine " + (m.id === id ? "selected" : "")}
              disabled={!!busy}
              key={m.id}
              onClick={() => refresh(m.id)}
            >
              <Monitor size={18} />
              <div>
                <strong>{m.name}</strong>
                <small>
                  <i className={m.state === "Running" ? "live" : ""} />
                  {state(m)} · {switches(m)}
                </small>
              </div>
            </button>
          ))}
          <footer>
            <Server size={16} />
            本机 Hyper-V
          </footer>
        </aside>
        <main>
          {error && (
            <div className="warning" role="alert">
              <ShieldAlert size={18} />
              {needsAccess ? (
                <div>
                  <strong>当前进程无法读取 Hyper-V</strong>
                  <p>
                    {import.meta.env.DEV
                      ? "请确认 Windows 管理员授权，或直接双击发布版 EXE。"
                      : "请联系管理员检查宿主机的 Hyper-V 授权策略。"}
                  </p>
                  <details>
                    <summary>原始错误</summary>
                    {error}
                  </details>
                </div>
              ) : (
                <div>{error}</div>
              )}
              <Button
                variant="outline"
                onClick={() => refresh()}
                disabled={!!busy}
              >
                重新读取
              </Button>
            </div>
          )}
          {!vm || !view ? (
            <section className="empty">
              <Monitor size={38} />
              {busy || (error ? "无法读取 Hyper-V 配置" : "未发现虚拟机")}
            </section>
          ) : (
            <>
              <div className="headline">
                <h1>{vm.name}</h1>
                <Badge className={"status " + view.status}>
                  {good ? <ShieldCheck /> : <ShieldAlert />}
                  {statuses[view.status]}
                </Badge>
              </div>
              <div className="metadata">
                <span>
                  <i className={vm.state === "Running" ? "live" : ""} />
                  {state(vm)}
                </span>
                <span>
                  <Network />
                  {switches(vm)}
                </span>
                <span title={vm.id}>VM ID　{vm.id.slice(0, 8)}…</span>
              </div>
              {!good && (
                <div className="warning">
                  <Info size={17} />
                  {view.reason}
                </div>
              )}
              <div className="columns">
                <section>
                  <h2>
                    <ArrowLeftRight />
                    代理节点
                    <Button
                      className="ml-auto"
                      variant="outline"
                      size="sm"
                      disabled={!canClear}
                      onClick={() => act("preview_clear")}
                    >
                      <Unlock size={14} />
                      完全开放
                    </Button>
                  </h2>
                  <div className="endpoint-list">
                    {draft.length > 0 ? (
                      draft.map((ep) => (
                        <div className="endpoint-chip" key={ep}>
                          <b>{ep}</b>
                          <Badge variant="outline">
                            {ep.includes(":") ? "TCP + UDP" : "全端口"}
                          </Badge>
                          <button
                            type="button"
                            className="chip-remove"
                            aria-label={"移除 " + ep}
                            disabled={!!busy || view.status === "check"}
                            onClick={() =>
                              setDraft((prev) => prev.filter((x) => x !== ep))
                            }
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ))
                    ) : (
                      <div className="endpoint-empty">
                        {open
                          ? "当前完全开放，添加代理 IP 后可启用白名单"
                          : "暂无待放行节点，请添加节点或点击右上角「完全开放」"}
                      </div>
                    )}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      addCandidate();
                    }}
                  >
                    <label>
                      代理 IPv4
                      <Input
                        value={ip}
                        onChange={(e) => setIp(e.target.value.trim())}
                        placeholder="输入 IPv4 地址"
                        disabled={!!busy || view.status === "check"}
                        aria-invalid={!!ip && !valid(ip)}
                      />
                    </label>
                    <label>
                      端口（可选）
                      <Input
                        value={port}
                        onChange={(e) => setPort(e.target.value.trim())}
                        placeholder="全端口"
                        disabled={!!busy || view.status === "check"}
                        inputMode="numeric"
                        aria-invalid={!portValid}
                      />
                    </label>
                    <Button
                      type="submit"
                      variant="outline"
                      disabled={!canAdd || !!busy || view.status === "check"}
                    >
                      <Plus size={15} />
                      添加
                    </Button>
                  </form>
                  <div className="submit-row">
                    {!sameAsCurrent && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={!!busy}
                        onClick={() => setDraft(view.endpoints)}
                      >
                        还原列表
                      </Button>
                    )}
                    <Button
                      className="ml-auto"
                      disabled={!canPreview || !!busy}
                      onClick={() => act("preview")}
                    >
                      {open ? "预览启用" : blocked ? "预览恢复" : "预览变更"}
                      <ArrowRight />
                    </Button>
                  </div>
                </section>
                <section>
                  <h2>
                    <Activity />
                    操作结果
                  </h2>
                  <div className="result">
                    <Layers3 />
                    规则写入{" "}
                    <strong
                      className={
                        write.includes("已") && write.includes("确认")
                          ? "ok"
                          : ""
                      }
                    >
                      {write || "本次未写入"}
                    </strong>
                  </div>
                  <div className="result">
                    <Network />
                    宿主机 TCP{" "}
                    <strong
                      className={
                        probeEntries.length > 0 &&
                        probeOk === probeEntries.length
                          ? "ok"
                          : ""
                      }
                      title={probeTitle}
                    >
                      {probeText}
                    </strong>
                  </div>
                  <div className="result">
                    <Globe2 />
                    虚拟机出口{" "}
                    <strong title={exit ? "手动记录" : ""}>
                      {exit ? "手动 · " + exit : "未实测"}
                    </strong>
                  </div>
                  <div className="actions">
                    <Button
                      variant="outline"
                      disabled={!good || !portEndpoints.length || !!busy}
                      onClick={() => act("check_tcp")}
                    >
                      检测端口
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!good || !!busy}
                      onClick={() => {
                        setModal("verify");
                        setCopied(false);
                      }}
                    >
                      验证出口
                      <ChevronRight />
                    </Button>
                  </div>
                </section>
              </div>
              <section className="acl">
                <h2>
                  <ListFilter />
                  实际访问规则{" "}
                  <Badge variant="secondary">
                    {adapters.reduce(
                      (n, a) => n + a.rules.length + a.basic.length,
                      0,
                    )}
                  </Badge>
                  {defaultRules.size > 0 && (
                    <Button
                      className="ml-auto"
                      variant="ghost"
                      size="sm"
                      aria-expanded={showDefaults}
                      title="默认拒绝和 DHCP 规则"
                      onClick={() => setShowDefaults((visible) => !visible)}
                    >
                      {showDefaults ? "收起" : "显示"}默认规则（
                      {defaultRules.size}）
                    </Button>
                  )}
                </h2>
                {adapters.map((a) => (
                  <div key={a.id}>
                    <div className="adapter" title={a.id}>
                      <Network size={15} />
                      {a.name} · {a.connected ? a.switch : "未连接"}
                      <small>{a.id.split("\\").pop()}</small>
                    </div>
                    {a.basic.length > 0 && (
                      <pre>普通 ACL {JSON.stringify(a.basic, null, 2)}</pre>
                    )}
                    {a.rules.length ? (
                      <div className="scroll">
                        <table>
                          <thead>
                            <tr>
                              {[
                                "动作",
                                "方向",
                                "协议",
                                "远程地址",
                                "远程端口",
                                "本地地址 / 端口",
                                "有状态",
                                "权重",
                              ].map((x) => (
                                <th key={x}>{x}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {a.rules.map((r, i) => (
                              <tr
                                key={i}
                                title={
                                  "空闲超时 " +
                                  r.timeout +
                                  " 秒 · 隔离 ID " +
                                  r.isolation
                                }
                              >
                                <td>
                                  <span
                                    className={
                                      r.action === "Allow" ? "allow" : "deny"
                                    }
                                  >
                                    {r.action === "Allow"
                                      ? "允许"
                                      : r.action === "Deny"
                                        ? "拒绝"
                                        : r.action}
                                  </span>
                                </td>
                                <td>
                                  {r.direction === "Outbound" ? "出站" : "入站"}
                                </td>
                                <td>{r.protocol || "Any"}</td>
                                <td>{r.remote || "Any"}</td>
                                <td>{r.port || "Any"}</td>
                                <td>
                                  {r.local || "Any"} / {r.lp || "Any"}
                                </td>
                                <td>{r.stateful ? "是" : "否"}</td>
                                <td>{r.weight}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="p-5">
                        {a.hasDefaults && !showDefaults
                          ? "仅有默认规则，当前未放行代理节点"
                          : "暂无扩展 ACL"}
                      </p>
                    )}
                  </div>
                ))}
              </section>
              <p className="note">
                <LockKeyhole size={14} />
                白名单对虚拟机内所有进程生效。应用后请在 Clash
                中选择对应节点，并在虚拟机内验证出口。
              </p>
            </>
          )}
        </main>
      </div>

      <Dialog
        open={modal === "preview"}
        onOpenChange={(v) => {
          if (!v) setModal("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {open
                ? "启用默认拒绝"
                : blocked
                  ? "恢复节点放行"
                  : "更新代理白名单"}
            </DialogTitle>
            <DialogDescription>
              {vm?.name} · {nic?.name} · {nic?.switch}
            </DialogDescription>
          </DialogHeader>
          <div className="endpoint preview-diff">
            <div>
              <small>当前放行</small>
              <strong>
                {currentEndpoints.length
                  ? currentEndpoints.join("、")
                  : "无节点"}
              </strong>
            </div>
            <ArrowRight size={18} />
            <div>
              <small>变更后放行</small>
              <strong>{sortedDraft.join("、")}</strong>
            </div>
          </div>
          <p>
            {open
              ? "将拒绝所有其他入站和出站流量，可能中断 DHCP、DNS 和远程桌面。请确保可通过 Hyper-V 控制台访问，且已安排静态地址或 DHCP 规则。"
              : blocked
                ? "保留默认拒绝和 DHCP 规则。"
                : "先撤销旧节点，再放行目标列表，期间会短暂断网。现有 DHCP 规则保持不变。"}
          </p>
          <p>
            仅为列表中的 IP 添加有状态出站 TCP 和 UDP 放行（未指定端口表示该 IP
            全部端口）。请手动切换 Clash 节点并复测。
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModal("")}>
              取消
            </Button>
            <Button onClick={() => act("apply")}>
              {open ? "启用并应用" : "应用"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={modal === "clear"}
        onOpenChange={(v) => {
          if (!v) setModal("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>清除规则并完全开放</DialogTitle>
            <DialogDescription>
              {vm?.name} · {nic?.name} · {nic?.switch}
            </DialogDescription>
          </DialogHeader>
          <p>
            将清除该虚拟网卡上的<strong>全部扩展 ACL</strong>
            （包括默认拒绝、代理放行和 DHCP 规则），恢复为未保护状态。
          </p>
          {view?.status === "check" && (
            <p>
              当前网卡包含未接管的自定义或旧版规则，确认后将一并清除，之后即可重新添加代理
              IP 启用白名单。
            </p>
          )}
          <p>
            清除后虚拟机内的所有入站和出站流量均不再受 Hyper-V 扩展 ACL 限制。
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModal("")}>
              取消
            </Button>
            <Button variant="destructive" onClick={() => act("clear_rules")}>
              确认完全开放
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={modal === "verify"}
        onOpenChange={(v) => {
          if (!v) setModal("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>验证虚拟机出口</DialogTitle>
            <DialogDescription>
              在 {vm?.name} 的 Clash 中选中已放行节点（
              {currentEndpoints.join("、")}
              ），然后在虚拟机终端运行以下命令。仅使用系统代理时，请按实际端口为
              curl 添加 --proxy http://127.0.0.1:端口。
            </DialogDescription>
          </DialogHeader>
          <code>{command}</code>
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(command);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? <CheckCircle2 /> : <Copy />}
            {copied ? "已复制" : "复制命令"}
          </Button>
          <label>
            实测出口 IPv4
            <Input
              placeholder="输入命令返回的 IP"
              value={entry}
              onChange={(e) => setEntry(e.target.value.trim())}
            />
          </label>
          <small>请与预期出口核对。此处仅手动记录，本次刷新前有效。</small>
          <DialogFooter>
            <Button
              disabled={!valid(entry)}
              onClick={() => {
                setExit(entry);
                setModal("");
              }}
            >
              记录结果
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
