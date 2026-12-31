import { useState } from "react";
import { ArrowLeftRight, ArrowRight, Plus, Unlock, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isValidIpv4, isValidPort } from "@/lib/rules";
import type { View } from "@/lib/types";

type ProxyPanelProps = {
  view: View;
  draft: string[];
  busy: boolean;
  sameAsCurrent: boolean;
  canClear: boolean;
  onDraftChange: (next: string[]) => void;
  onPreview: () => void;
  onPreviewClear: () => void;
};

export function ProxyPanel({
  view,
  draft,
  busy,
  sameAsCurrent,
  canClear,
  onDraftChange,
  onPreview,
  onPreviewClear,
}: ProxyPanelProps) {
  const [ip, setIp] = useState("");
  const [port, setPort] = useState("");

  const isOpen = view.status === "open";
  const isBlocked = view.status === "blocked";
  const isProtected = view.status === "protected";
  const isCheck = view.status === "check";

  const portValid = isValidPort(port);
  const candidate =
    isValidIpv4(ip) && portValid ? (port ? `${ip}:${port}` : ip) : "";
  const canAdd = !!candidate && !draft.includes(candidate) && draft.length < 32;
  const canPreview =
    draft.length > 0 && !isCheck && (!isProtected || !sameAsCurrent);

  function addCandidate() {
    if (!canAdd) return;
    onDraftChange([...draft, candidate]);
    setIp("");
    setPort("");
  }

  return (
    <section>
      <h2>
        <ArrowLeftRight />
        代理节点
        <Button
          className="ml-auto"
          variant="outline"
          size="sm"
          disabled={!canClear || busy}
          onClick={onPreviewClear}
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
                disabled={busy || isCheck}
                onClick={() => onDraftChange(draft.filter((x) => x !== ep))}
              >
                <X size={14} />
              </button>
            </div>
          ))
        ) : (
          <div className="endpoint-empty">
            {isOpen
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
            disabled={busy || isCheck}
            aria-invalid={!!ip && !isValidIpv4(ip)}
          />
        </label>
        <label>
          端口（可选）
          <Input
            value={port}
            onChange={(e) => setPort(e.target.value.trim())}
            placeholder="全端口"
            disabled={busy || isCheck}
            inputMode="numeric"
            aria-invalid={!portValid}
          />
        </label>
        <Button
          type="submit"
          variant="outline"
          disabled={!canAdd || busy || isCheck}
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
            disabled={busy}
            onClick={() => onDraftChange(view.endpoints)}
          >
            还原列表
          </Button>
        )}
        <Button
          className="ml-auto"
          disabled={!canPreview || busy}
          onClick={onPreview}
        >
          {isOpen ? "预览启用" : isBlocked ? "预览恢复" : "预览变更"}
          <ArrowRight />
        </Button>
      </div>
    </section>
  );
}
