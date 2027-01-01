import { useEffect, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Info,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AclTable } from "@/components/AclTable";
import { api } from "@/lib/api";
import {
  EXIT_CHECK_COMMAND,
  formatSwitches,
  isValidIpv4,
  isValidPort,
  STATUS_LABELS,
  summarizeProbes,
} from "@/lib/rules";
import type { Probes, VM, View } from "@/lib/types";

type ConfirmMode = "" | "apply" | "clear";

type OutboundIpDialogProps = {
  open: boolean;
  vm?: VM;
  onClose: () => void;
  onSyncProtection: (vmId: string, view: View) => void;
  onCleared: (vmId: string) => void;
};

export function OutboundIpDialog({
  open,
  vm,
  onClose,
  onSyncProtection,
  onCleared,
}: OutboundIpDialogProps) {
  const [view, setView] = useState<View>();
  const [draft, setDraft] = useState<string[]>([]);
  const [ip, setIp] = useState("");
  const [port, setPort] = useState("");
  const [allowDhcp, setAllowDhcp] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirmMode, setConfirmMode] = useState<ConfirmMode>("");

  const [probes, setProbes] = useState<Probes>();
  const [writeStatus, setWriteStatus] = useState("");
  const [showRules, setShowRules] = useState(false);
  const [showDefaults, setShowDefaults] = useState(false);
  const [showVerify, setShowVerify] = useState(false);
  const [exitIp, setExitIp] = useState("");
  const [exitEntry, setExitEntry] = useState("");
  const [copied, setCopied] = useState(false);

  function resetResults() {
    setProbes(undefined);
    setWriteStatus("");
    setExitIp("");
    setExitEntry("");
    setCopied(false);
  }

  useEffect(() => {
    if (!open || !vm) return;
    let cancelled = false;
    setView(undefined);
    setDraft([]);
    setIp("");
    setPort("");
    setError("");
    setConfirmMode("");
    setShowRules(false);
    setShowDefaults(false);
    setShowVerify(false);
    resetResults();
    setBusy("正在读取规则");
    api
      .readRules(vm.id)
      .then((next) => {
        if (cancelled) return;
        setView(next);
        setDraft(next.endpoints);
        setAllowDhcp(next.status === "protected" ? Boolean(next.dhcp) : true);
        onSyncProtection(vm.id, next);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setBusy("");
      });
    return () => {
      cancelled = true;
    };
  }, [open, vm?.id]);

  const isOpen = view?.status === "open";
  const isBlocked = view?.status === "blocked";
  const isProtected = view?.status === "protected";
  const isCheck = view?.status === "check";

  const sortedDraft = [...draft].sort();
  const currentEndpoints = [...(view?.endpoints ?? [])].sort();
  const sameAsCurrent =
    sortedDraft.length === currentEndpoints.length &&
    sortedDraft.every((item, i) => item === currentEndpoints[i]);

  const activeAdapters = view?.adapters.filter((a) => a.connected) ?? [];
  const canClear =
    activeAdapters.length === 1 && activeAdapters[0].rules.length > 0 && !busy;
  const totalRules =
    view?.adapters.reduce((n, a) => n + a.rules.length + a.basic.length, 0) ??
    0;
  const hasPortEndpoints = (view?.endpoints ?? []).some((e) => e.includes(":"));
  const hasAllPortDraft = draft.some((e) => !e.includes(":"));
  const spares = isProtected || isBlocked ? (view?.spares ?? []) : [];
  const probeSummary = summarizeProbes(probes);

  const portValid = isValidPort(port);
  const candidate =
    isValidIpv4(ip) && portValid ? (port ? `${ip}:${port}` : ip) : "";
  const canAdd =
    !!candidate && !draft.includes(candidate) && draft.length < 32 && !isCheck;
  const dhcpMissing =
    isProtected && !(view?.dhcpComplete ?? view?.dhcp) && allowDhcp;
  const canSubmit =
    draft.length > 0 &&
    !isCheck &&
    (!isProtected || !sameAsCurrent || dhcpMissing) &&
    !busy;

  function updateDraft(next: string[]) {
    setDraft(next);
    setConfirmMode("");
  }

  function addCandidate() {
    if (!canAdd || busy) return;
    updateDraft([...draft, candidate]);
    setIp("");
    setPort("");
  }

  async function runAclAction(
    action: "preview" | "apply" | "preview_clear" | "clear_rules" | "check_tcp",
  ) {
    if (!vm) return;
    setError("");
    setBusy(
      {
        preview: "正在核对配置",
        apply: "正在写入规则",
        preview_clear: "正在核对配置",
        clear_rules: "正在清除规则",
        check_tcp: "正在检测端口",
      }[action],
    );
    try {
      if (action === "preview") {
        const next = await api.previewAcl(vm.id, sortedDraft, allowDhcp);
        if (JSON.stringify(next) !== JSON.stringify(view)) resetResults();
        setView(next);
        setConfirmMode("apply");
      } else if (action === "preview_clear") {
        const next = await api.previewClearAcl(vm.id);
        if (JSON.stringify(next) !== JSON.stringify(view)) resetResults();
        setView(next);
        setConfirmMode("clear");
      } else if (action === "clear_rules") {
        setConfirmMode("");
        resetResults();
        const res = await api.clearAcl(vm.id);
        setView(res.view);
        setDraft(res.view.endpoints);
        onSyncProtection(vm.id, res.view);
        onCleared(vm.id);
        setWriteStatus("已清除并回读确认");
      } else if (action === "apply") {
        setConfirmMode("");
        resetResults();
        const res = await api.applyAcl(vm.id, sortedDraft, allowDhcp);
        setView(res.view);
        setDraft(res.view.endpoints);
        setAllowDhcp(Boolean(res.view.dhcp));
        onSyncProtection(vm.id, res.view);
        setProbes(res.probes);
        setWriteStatus("已回读确认");
      } else {
        const res = await api.checkTcp(vm.id);
        if (JSON.stringify(res.view) !== JSON.stringify(view)) resetResults();
        setView(res.view);
        onSyncProtection(vm.id, res.view);
        setProbes(res.probes);
      }
    } catch (e) {
      setConfirmMode("");
      resetResults();
      setError(String(e));
      if (action === "apply" || action === "clear_rules") {
        setWriteStatus("未确认成功");
      }
      try {
        const latest = await api.readRules(vm.id);
        setView(latest);
        onSyncProtection(vm.id, latest);
        if (action === "apply" || action === "clear_rules") {
          setDraft(latest.endpoints);
        }
      } catch {
        setView(undefined);
      }
    } finally {
      setBusy("");
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) onClose();
      }}
    >
      <DialogContent className="outbound-dialog">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>{vm?.name} · 出站 IP 设置</span>
            {view && (
              <Badge className={"status " + view.status}>
                {isProtected ? <ShieldCheck /> : <ShieldAlert />}
                {STATUS_LABELS[view.status]}
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            {vm ? formatSwitches(vm) : ""} · 留空端口表示放行该 IP 全部端口。
          </DialogDescription>
        </DialogHeader>

        <div className="dialog-scroll">
          {error && (
            <div className="dialog-error" role="alert">
              <ShieldAlert size={16} />
              <span>{error}</span>
            </div>
          )}

          {!view ? (
            <div className="outbound-loading">
              {busy || "无法读取该虚拟机的访问规则"}
            </div>
          ) : (
            <div className="outbound-body">
              {(isCheck || isBlocked) && (
                <div className="warning">
                  <Info size={16} />
                  <span>{view.reason}</span>
                </div>
              )}

              {spares.length > 0 && (
                <div className="warning">
                  <ShieldAlert size={16} />
                  <span>
                    未连接的网卡「{spares.join("、")}
                    」没有限制规则，接上后可以绕过限制直接联网。用不到的话，请在
                    Hyper-V 管理器中删除。
                  </span>
                </div>
              )}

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
                        disabled={!!busy || isCheck}
                        onClick={() =>
                          updateDraft(draft.filter((x) => x !== ep))
                        }
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))
                ) : (
                  <div className="endpoint-empty">
                    {isOpen
                      ? "当前未限制出站流量，添加 IP 后可启用白名单"
                      : "暂无允许出站 IP，请添加 IP 或点击下方「完全开放」"}
                  </div>
                )}
              </div>

              {hasAllPortDraft && (
                <div className="warning">
                  <Info size={16} />
                  <span>
                    没填端口会放行该 IP
                    的全部端口。如果它是宿主机或路由器，域名查询可能不经过代理，建议填写代理端口。
                  </span>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addCandidate();
                }}
              >
                <label>
                  允许 IPv4
                  <Input
                    value={ip}
                    onChange={(e) => setIp(e.target.value.trim())}
                    placeholder="输入 IPv4 地址"
                    disabled={!!busy || isCheck}
                    aria-invalid={!!ip && !isValidIpv4(ip)}
                  />
                </label>
                <label>
                  端口（可选）
                  <Input
                    value={port}
                    onChange={(e) => setPort(e.target.value.trim())}
                    placeholder="全端口"
                    disabled={!!busy || isCheck}
                    inputMode="numeric"
                    aria-invalid={!portValid}
                  />
                </label>
                <Button
                  type="submit"
                  variant="outline"
                  disabled={!canAdd || !!busy}
                >
                  <Plus size={15} />
                  添加
                </Button>
              </form>

              <label className="check-row">
                <input
                  type="checkbox"
                  checked={allowDhcp}
                  disabled={!!busy || isCheck}
                  onChange={(e) => {
                    setAllowDhcp(e.target.checked);
                    setConfirmMode("");
                  }}
                />
                <span>
                  同时放行私网 DHCP（仅 UDP 68 ↔ 67，避免重启或换网段后无法获取
                  IP）
                </span>
              </label>

              {confirmMode === "apply" && (
                <div
                  className="inline-confirm"
                  role="region"
                  aria-label="确认变更"
                >
                  <div className="preview-diff endpoint">
                    <div>
                      <small>当前放行</small>
                      <strong>
                        {currentEndpoints.length
                          ? currentEndpoints.join("、")
                          : "无限制"}
                      </strong>
                    </div>
                    <ArrowRight size={16} />
                    <div>
                      <small>变更后放行</small>
                      <strong>{sortedDraft.join("、")}</strong>
                    </div>
                  </div>
                  <p>
                    {isOpen
                      ? allowDhcp
                        ? "将启用双向默认拒绝、放行上述 IP，并添加最小 DHCP 规则（仅 UDP 68 ↔ 67 到私网段与广播，不放行 DNS 或直连）。"
                        : "将启用双向默认拒绝并仅放行上述 IP（保留现有 DHCP 规则），可能中断其他直连、DHCP 与 DNS。"
                      : isBlocked
                        ? allowDhcp
                          ? "保留默认拒绝，恢复上述 IP 放行并补充私网 DHCP 规则（仅 UDP 68 ↔ 67）。"
                          : "保留默认拒绝和 DHCP 规则，恢复上述 IP 放行。"
                        : allowDhcp
                          ? "先撤销旧规则再写入新列表，并确保放行私网 DHCP 规则（仅 UDP 68 ↔ 67，不放行 DNS 或直连）。"
                          : "先撤销旧规则再写入新列表，期间会短暂断网；现有 DHCP 规则保持不变。"}
                  </p>
                  <div className="inline-confirm-actions">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!!busy}
                      onClick={() => setConfirmMode("")}
                    >
                      取消
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!!busy}
                      onClick={() => runAclAction("apply")}
                    >
                      确认应用
                    </Button>
                  </div>
                </div>
              )}

              {confirmMode === "clear" && (
                <div
                  className="inline-confirm danger"
                  role="region"
                  aria-label="确认完全开放"
                >
                  <p>
                    将清除该虚拟网卡上的<strong>全部扩展 ACL</strong>
                    （含默认拒绝、出站白名单与 DHCP 规则），恢复完全开放。
                  </p>
                  {isCheck && <p>当前未接管的自定义或旧版规则也将一并清除。</p>}
                  <div className="inline-confirm-actions">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!!busy}
                      onClick={() => setConfirmMode("")}
                    >
                      取消
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={!!busy}
                      onClick={() => runAclAction("clear_rules")}
                    >
                      确认完全开放
                    </Button>
                  </div>
                </div>
              )}

              {(writeStatus || probes !== undefined || exitIp) && (
                <div className="outbound-status">
                  {writeStatus && (
                    <span
                      className={
                        writeStatus.includes("已") &&
                        writeStatus.includes("确认")
                          ? "ok"
                          : ""
                      }
                    >
                      {writeStatus}
                    </span>
                  )}
                  {probes !== undefined && (
                    <span
                      className={probeSummary.allOk ? "ok" : ""}
                      title={probeSummary.title}
                    >
                      TCP：{probeSummary.text}
                    </span>
                  )}
                  {exitIp && <span>出口：{exitIp}</span>}
                </div>
              )}

              <div className="acl-toggle-row">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-expanded={showRules}
                  onClick={() => setShowRules((v) => !v)}
                >
                  {showRules ? (
                    <ChevronUp size={15} />
                  ) : (
                    <ChevronDown size={15} />
                  )}
                  {showRules
                    ? "收起底层 ACL 规则"
                    : `查看底层 ACL 规则（${totalRules}）`}
                </Button>
                {busy && <small>{busy}</small>}
              </div>

              {showRules && (
                <div className="outbound-more">
                  {isProtected && (
                    <div className="outbound-tools">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!hasPortEndpoints || !!busy}
                        onClick={() => runAclAction("check_tcp")}
                      >
                        检测端口
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!!busy}
                        onClick={() => setShowVerify((v) => !v)}
                      >
                        {showVerify ? "收起出口验证" : "验证出口"}
                      </Button>
                    </div>
                  )}

                  {showVerify && isProtected && (
                    <div className="verify-inline">
                      <code>{EXIT_CHECK_COMMAND}</code>
                      <div className="verify-inline-row">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(
                                EXIT_CHECK_COMMAND,
                              );
                              setCopied(true);
                            } catch {
                              setCopied(false);
                            }
                          }}
                        >
                          {copied ? (
                            <CheckCircle2 size={14} />
                          ) : (
                            <Copy size={14} />
                          )}
                          {copied ? "已复制" : "复制命令"}
                        </Button>
                        <Input
                          value={exitEntry}
                          onChange={(e) => setExitEntry(e.target.value.trim())}
                          placeholder="输入实测出口 IP"
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={!isValidIpv4(exitEntry)}
                          onClick={() => {
                            setExitIp(exitEntry);
                            setShowVerify(false);
                          }}
                        >
                          记录
                        </Button>
                      </div>
                    </div>
                  )}

                  <AclTable
                    view={view}
                    showDefaults={showDefaults}
                    onToggleDefaults={() => setShowDefaults((v) => !v)}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="outbound-footer">
          <div className="outbound-footer-left">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canClear}
              onClick={() => runAclAction("preview_clear")}
            >
              <Unlock size={14} />
              完全开放
            </Button>
            {view && !sameAsCurrent && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!!busy}
                onClick={() => updateDraft(view.endpoints)}
              >
                还原列表
              </Button>
            )}
          </div>
          <div className="outbound-footer-right">
            <Button
              type="button"
              variant="outline"
              disabled={!!busy}
              onClick={onClose}
            >
              关闭
            </Button>
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={() => runAclAction("preview")}
            >
              {isOpen ? "启用限制" : isBlocked ? "恢复放行" : "保存并应用"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
