import { useState } from "react";
import { ArrowRight, CheckCircle2, Copy } from "lucide-react";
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
import { EXIT_CHECK_COMMAND, isValidIpv4 } from "@/lib/rules";
import type { Adapter, VM, View } from "@/lib/types";

type PreviewAclDialogProps = {
  open: boolean;
  vm?: VM;
  nic?: Adapter;
  view?: View;
  currentEndpoints: string[];
  targetEndpoints: string[];
  onClose: () => void;
  onApply: () => void;
};

export function PreviewAclDialog({
  open,
  vm,
  nic,
  view,
  currentEndpoints,
  targetEndpoints,
  onClose,
  onApply,
}: PreviewAclDialogProps) {
  const isOpen = view?.status === "open";
  const isBlocked = view?.status === "blocked";

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {isOpen
              ? "启用默认拒绝"
              : isBlocked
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
              {currentEndpoints.length ? currentEndpoints.join("、") : "无节点"}
            </strong>
          </div>
          <ArrowRight size={18} />
          <div>
            <small>变更后放行</small>
            <strong>{targetEndpoints.join("、")}</strong>
          </div>
        </div>
        <p>
          {isOpen
            ? "将拒绝所有其他入站和出站流量，可能中断 DHCP、DNS 和远程桌面。请确保可通过 Hyper-V 控制台访问，且已安排静态地址或 DHCP 规则。"
            : isBlocked
              ? "保留默认拒绝和 DHCP 规则。"
              : "先撤销旧节点，再放行目标列表，期间会短暂断网。现有 DHCP 规则保持不变。"}
        </p>
        <p>
          仅为列表中的 IP 添加有状态出站 TCP 和 UDP 放行（未指定端口表示该 IP
          全部端口）。请手动切换 Clash 节点并复测。
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button onClick={onApply}>{isOpen ? "启用并应用" : "应用"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ClearAclDialogProps = {
  open: boolean;
  vm?: VM;
  nic?: Adapter;
  view?: View;
  onClose: () => void;
  onConfirm: () => void;
};

export function ClearAclDialog({
  open,
  vm,
  nic,
  view,
  onClose,
  onConfirm,
}: ClearAclDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) onClose();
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
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            确认完全开放
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type VerifyExitDialogProps = {
  open: boolean;
  vm?: VM;
  currentEndpoints: string[];
  onClose: () => void;
  onRecord: (ip: string) => void;
};

export function VerifyExitDialog({
  open,
  vm,
  currentEndpoints,
  onClose,
  onRecord,
}: VerifyExitDialogProps) {
  const [entry, setEntry] = useState("");
  const [copied, setCopied] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) {
          setCopied(false);
          setEntry("");
          onClose();
        }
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
        <code>{EXIT_CHECK_COMMAND}</code>
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(EXIT_CHECK_COMMAND);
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
            disabled={!isValidIpv4(entry)}
            onClick={() => {
              onRecord(entry);
              setCopied(false);
              setEntry("");
              onClose();
            }}
          >
            记录结果
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
