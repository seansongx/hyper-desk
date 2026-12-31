import { Disc3, Monitor, Server, Settings } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { NavPage } from "@/lib/types";

type NavSidebarProps = {
  activePage: NavPage;
  vmCount: number;
  cachedImageCount?: number;
  onSelect: (page: NavPage) => void;
};

export function NavSidebar({
  activePage,
  vmCount,
  cachedImageCount,
  onSelect,
}: NavSidebarProps) {
  return (
    <aside className="nav-sidebar" aria-label="主导航">
      <nav className="nav-list">
        <button
          type="button"
          className={"nav-item" + (activePage === "vms" ? " active" : "")}
          aria-current={activePage === "vms" ? "page" : undefined}
          onClick={() => onSelect("vms")}
        >
          <Monitor size={17} />
          <span>虚拟机管理</span>
          <Badge variant="secondary">{vmCount}</Badge>
        </button>
        <button
          type="button"
          className={"nav-item" + (activePage === "images" ? " active" : "")}
          aria-current={activePage === "images" ? "page" : undefined}
          onClick={() => onSelect("images")}
        >
          <Disc3 size={17} />
          <span>镜像管理</span>
          {typeof cachedImageCount === "number" && (
            <Badge variant="secondary">{cachedImageCount}</Badge>
          )}
        </button>
        <button
          type="button"
          className={"nav-item" + (activePage === "settings" ? " active" : "")}
          aria-current={activePage === "settings" ? "page" : undefined}
          onClick={() => onSelect("settings")}
        >
          <Settings size={17} />
          <span>设置</span>
        </button>
      </nav>
      <footer className="nav-footer">
        <Server size={15} />
        本机 Hyper-V
      </footer>
    </aside>
  );
}
