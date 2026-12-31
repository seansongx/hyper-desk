import {
  Info,
  Network,
  Play,
  Power,
  PowerOff,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatSwitches, formatVmState, STATUS_LABELS } from "@/lib/rules";
import type { PowerAction, VM, View } from "@/lib/types";

type VmHeaderProps = {
  vm: VM;
  view: View;
  disabled: boolean;
  onPower: (action: PowerAction) => void;
  onRequestTurnOff: () => void;
  onRequestDelete: () => void;
};

export function VmHeader({
  vm,
  view,
  disabled,
  onPower,
  onRequestTurnOff,
  onRequestDelete,
}: VmHeaderProps) {
  const isProtected = view.status === "protected";

  return (
    <>
      <div className="headline">
        <h1>{vm.name}</h1>
        <Badge className={"status " + view.status}>
          {isProtected ? <ShieldCheck /> : <ShieldAlert />}
          {STATUS_LABELS[view.status]}
        </Badge>
        <div className="vm-controls">
          {vm.state !== "Running" ? (
            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => onPower("start")}
            >
              <Play size={14} />
              启动
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => onPower("shutdown")}
              >
                <Power size={14} />
                关机
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={onRequestTurnOff}
              >
                <PowerOff size={14} />
                强制关闭
              </Button>
            </>
          )}
          <Button
            className="btn-danger-outline"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={onRequestDelete}
          >
            <Trash2 size={14} />
            删除
          </Button>
        </div>
      </div>
      <div className="metadata">
        <span>
          <i className={vm.state === "Running" ? "live" : ""} />
          {formatVmState(vm.state)}
        </span>
        <span>
          <Network />
          {formatSwitches(vm)}
        </span>
        <span title={vm.id}>VM ID　{vm.id.slice(0, 8)}…</span>
      </div>
      {!isProtected && (
        <div className="warning">
          <Info size={17} />
          {view.reason}
        </div>
      )}
    </>
  );
}
