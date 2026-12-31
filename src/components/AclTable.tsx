import { ListFilter, Network } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { defaultRulesFor } from "@/lib/rules";
import type { View } from "@/lib/types";

type AclTableProps = {
  view: View;
  showDefaults: boolean;
  onToggleDefaults: () => void;
};

export function AclTable({
  view,
  showDefaults,
  onToggleDefaults,
}: AclTableProps) {
  const defaultRules = new Set(view.adapters.flatMap(defaultRulesFor));
  const adapters = view.adapters.map((a) => ({
    ...a,
    hasDefaults: a.rules.some((r) => defaultRules.has(r)),
    rules: showDefaults ? a.rules : a.rules.filter((r) => !defaultRules.has(r)),
  }));

  return (
    <section className="acl">
      <h2>
        <ListFilter />
        实际访问规则{" "}
        <Badge variant="secondary">
          {adapters.reduce((n, a) => n + a.rules.length + a.basic.length, 0)}
        </Badge>
        {defaultRules.size > 0 && (
          <Button
            className="ml-auto"
            variant="ghost"
            size="sm"
            aria-expanded={showDefaults}
            title="默认拒绝和 DHCP 规则"
            onClick={onToggleDefaults}
          >
            {showDefaults ? "收起" : "显示"}默认规则（{defaultRules.size}）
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
                        "空闲超时 " + r.timeout + " 秒 · 隔离 ID " + r.isolation
                      }
                    >
                      <td>
                        <span
                          className={r.action === "Allow" ? "allow" : "deny"}
                        >
                          {r.action === "Allow"
                            ? "允许"
                            : r.action === "Deny"
                              ? "拒绝"
                              : r.action}
                        </span>
                      </td>
                      <td>{r.direction === "Outbound" ? "出站" : "入站"}</td>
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
  );
}
