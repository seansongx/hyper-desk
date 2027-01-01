import { useState } from "react";
import {
  Cpu,
  KeyRound,
  Loader2,
  Monitor,
  MonitorPlay,
  MoreHorizontal,
  Play,
  Plus,
  Power,
  PowerOff,
  Search,
  Shield,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { formatSwitches, formatVmSpec, formatVmState } from "@/lib/rules";
import type { PowerAction, VM } from "@/lib/types";

type VmListViewProps = {
  machines: VM[];
  refreshing: boolean;
  vmBusy: Record<string, string>;
  onEditConfig: (vm: VM) => void;
  onOpenOutbound: (vm: VM) => void;
  onCreate: () => void;
  onPower: (id: string, action: PowerAction) => void;
  onConnect: (id: string) => void;
  onToggleNestedVirt: (id: string, enabled: boolean) => void;
  onToggleTpm: (id: string, enabled: boolean) => void;
  onRequestTurnOff: (vm: VM) => void;
  onRequestDelete: (id: string) => void;
};

export function VmListView({
  machines,
  refreshing,
  vmBusy,
  onEditConfig,
  onOpenOutbound,
  onCreate,
  onPower,
  onConnect,
  onToggleNestedVirt,
  onToggleTpm,
  onRequestTurnOff,
  onRequestDelete,
}: VmListViewProps) {
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLowerCase();
  const filtered = normalized
    ? machines.filter(
        (m) =>
          m.name.toLowerCase().includes(normalized) ||
          m.switches.some((s) => s.toLowerCase().includes(normalized)),
      )
    : machines;

  const runningCount = machines.filter((m) => m.state === "Running").length;

  return (
    <div className="list-view">
      <div className="list-toolbar">
        <div>
          <h1 id="vm-list-title">虚拟机</h1>
          <p className="list-stats">
            共 {machines.length} 台 · 运行中 {runningCount} 台
          </p>
        </div>
        <div className="list-controls">
          <div className="search-box">
            <Search size={15} />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索虚拟机..."
              aria-label="搜索虚拟机"
            />
          </div>
          <Button onClick={onCreate}>
            <Plus size={15} />
            新建虚拟机
          </Button>
        </div>
      </div>

      {machines.length === 0 ? (
        <section className="empty">
          <Monitor size={38} />
          <p>{refreshing ? "正在发现虚拟机" : "暂无 Hyper-V 虚拟机"}</p>
          {!refreshing && (
            <Button onClick={onCreate}>
              <Plus size={15} />
              新建虚拟机
            </Button>
          )}
        </section>
      ) : filtered.length === 0 ? (
        <section className="empty">
          <Search size={32} />
          <p>未找到匹配的虚拟机「{query.trim()}」</p>
          <Button variant="outline" onClick={() => setQuery("")}>
            清除搜索
          </Button>
        </section>
      ) : (
        <section className="table-card">
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="vm-list-title"
            className="table-wrapper"
          >
            <table className="vm-table">
              <thead>
                <tr>
                  <th scope="col">虚拟机</th>
                  <th scope="col">电源状态</th>
                  <th scope="col">配置</th>
                  <th scope="col">虚拟交换机</th>
                  <th scope="col" className="col-actions">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((m) => {
                  const isRunning = m.state === "Running";
                  const ipCount = m.endpoints?.length ?? 0;
                  const rowBusy = vmBusy[m.id] || "";

                  return (
                    <tr key={m.id} className="vm-row">
                      <th scope="row">
                        <div className="vm-name-cell">
                          <Monitor size={17} />
                          <span className="vm-name-text">{m.name}</span>
                          {m.generation ? (
                            <span className="vm-gen-tag">
                              Gen {m.generation}
                            </span>
                          ) : null}
                          {m.nestedVirtualization && (
                            <span className="nested-tag">嵌套虚拟化</span>
                          )}
                          {m.tpmEnabled && (
                            <span className="tpm-tag">TPM 2.0</span>
                          )}
                          {m.status === "protected" && ipCount > 0 && (
                            <span className="outbound-tag active">
                              限 {ipCount} 个 IP
                            </span>
                          )}
                          {(m.status === "protected" ||
                            m.status === "blocked") &&
                            !!m.spares?.length && (
                              <span
                                className="outbound-tag warn"
                                title={`未连接的网卡没有限制规则，接上后可直接联网：${m.spares.join("、")}`}
                              >
                                备用网卡未限制
                              </span>
                            )}
                          {(m.status === "check" || m.status === "blocked") && (
                            <span className="outbound-tag warn">
                              规则需检查
                            </span>
                          )}
                        </div>
                      </th>
                      <td>
                        {rowBusy ? (
                          <span className="state-cell state-busy">
                            <Loader2 size={13} className="animate-spin" />
                            {rowBusy}
                          </span>
                        ) : (
                          <span className="state-cell">
                            <i className={isRunning ? "live" : ""} />
                            {formatVmState(m.state)}
                          </span>
                        )}
                      </td>
                      <td className="spec-cell">{formatVmSpec(m)}</td>
                      <td>{formatSwitches(m)}</td>
                      <td className="col-actions">
                        <div className="row-actions">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={!!rowBusy}
                            onClick={() => onConnect(m.id)}
                          >
                            <MonitorPlay size={14} />
                            打开
                          </Button>
                          {!isRunning ? (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!!rowBusy}
                              onClick={() => onPower(m.id, "start")}
                            >
                              <Play size={14} />
                              启动
                            </Button>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!!rowBusy}
                              onClick={() => onPower(m.id, "shutdown")}
                            >
                              <Power size={14} />
                              关机
                            </Button>
                          )}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!!rowBusy}
                              >
                                <MoreHorizontal size={14} />
                                更多
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent>
                              {isRunning && (
                                <DropdownMenuItem
                                  onSelect={() => onRequestTurnOff(m)}
                                >
                                  <PowerOff size={14} />
                                  强制关闭
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem
                                onSelect={() => onEditConfig(m)}
                              >
                                <SlidersHorizontal size={14} />
                                编辑配置
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => onOpenOutbound(m)}
                              >
                                <Shield size={14} />
                                出站 IP
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                disabled={!!rowBusy || isRunning}
                                title={
                                  isRunning
                                    ? "请先关机后再修改嵌套虚拟化"
                                    : undefined
                                }
                                onSelect={() =>
                                  onToggleNestedVirt(
                                    m.id,
                                    !m.nestedVirtualization,
                                  )
                                }
                              >
                                <Cpu size={14} />
                                {m.nestedVirtualization
                                  ? "关闭嵌套虚拟化"
                                  : "开启嵌套虚拟化"}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                disabled={
                                  !!rowBusy || isRunning || m.generation === 1
                                }
                                title={
                                  m.generation === 1
                                    ? "只有第 2 代虚拟机支持 TPM 2.0"
                                    : isRunning
                                      ? "请先关机后再修改 TPM 2.0"
                                      : undefined
                                }
                                onSelect={() =>
                                  onToggleTpm(m.id, !m.tpmEnabled)
                                }
                              >
                                <KeyRound size={14} />
                                {m.tpmEnabled ? "关闭 TPM 2.0" : "开启 TPM 2.0"}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => onRequestDelete(m.id)}
                              >
                                <Trash2 size={14} />
                                删除
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <p className="note">本机 Hyper-V · 虚拟机电源、磁盘与出站访问管理</p>
    </div>
  );
}
