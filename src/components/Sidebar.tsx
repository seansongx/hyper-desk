import { Monitor, Plus, Server } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatSwitches, formatVmState } from "@/lib/rules";
import type { VM } from "@/lib/types";

type SidebarProps = {
  machines: VM[];
  selectedId: string;
  disabled: boolean;
  onSelect: (id: string) => void;
  onCreate: () => void;
};

export function Sidebar({
  machines,
  selectedId,
  disabled,
  onSelect,
  onCreate,
}: SidebarProps) {
  return (
    <aside>
      <div className="asideTitle">
        虚拟机 <Badge variant="secondary">{machines.length}</Badge>
        <Button
          className="ml-auto"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={onCreate}
        >
          <Plus size={14} />
          新建
        </Button>
      </div>
      {machines.map((m) => (
        <button
          className={"machine " + (m.id === selectedId ? "selected" : "")}
          disabled={disabled}
          key={m.id}
          onClick={() => onSelect(m.id)}
        >
          <Monitor size={18} />
          <div>
            <strong>{m.name}</strong>
            <small>
              <i className={m.state === "Running" ? "live" : ""} />
              {formatVmState(m.state)} · {formatSwitches(m)}
            </small>
          </div>
        </button>
      ))}
      <footer>
        <Server size={16} />
        本机 Hyper-V
      </footer>
    </aside>
  );
}
