import { Activity, ChevronRight, Globe2, Layers3, Network } from "lucide-react";
import { Button } from "@/components/ui/button";
import { summarizeProbes } from "@/lib/rules";
import type { Probes, View } from "@/lib/types";

type ResultPanelProps = {
  view: View;
  writeStatus: string;
  probes?: Probes;
  exitIp: string;
  busy: boolean;
  onCheckTcp: () => void;
  onVerifyExit: () => void;
};

export function ResultPanel({
  view,
  writeStatus,
  probes,
  exitIp,
  busy,
  onCheckTcp,
  onVerifyExit,
}: ResultPanelProps) {
  const isProtected = view.status === "protected";
  const hasPortEndpoints = view.endpoints.some((e) => e.includes(":"));
  const probeSummary = summarizeProbes(probes);

  return (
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
            writeStatus.includes("已") && writeStatus.includes("确认")
              ? "ok"
              : ""
          }
        >
          {writeStatus || "本次未写入"}
        </strong>
      </div>
      <div className="result">
        <Network />
        宿主机 TCP{" "}
        <strong
          className={probeSummary.allOk ? "ok" : ""}
          title={probeSummary.title}
        >
          {probeSummary.text}
        </strong>
      </div>
      <div className="result">
        <Globe2 />
        虚拟机出口{" "}
        <strong title={exitIp ? "手动记录" : ""}>
          {exitIp ? "手动 · " + exitIp : "未实测"}
        </strong>
      </div>
      <div className="actions">
        <Button
          variant="outline"
          disabled={!isProtected || !hasPortEndpoints || busy}
          onClick={onCheckTcp}
        >
          检测端口
        </Button>
        <Button
          variant="outline"
          disabled={!isProtected || busy}
          onClick={onVerifyExit}
        >
          验证出口
          <ChevronRight />
        </Button>
      </div>
    </section>
  );
}
