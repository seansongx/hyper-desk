import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { VM } from "@/lib/types";

type TurnOffDialogProps = {
  open: boolean;
  vm?: VM;
  disabled: boolean;
  onClose: () => void;
  onConfirm: () => void;
};

export function TurnOffDialog({
  open,
  vm,
  disabled,
  onClose,
  onConfirm,
}: TurnOffDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !disabled) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>强制关闭虚拟机</DialogTitle>
          <DialogDescription>{vm?.name}</DialogDescription>
        </DialogHeader>
        <p>
          强制关闭相当于直接断电，可能导致虚拟机内未保存的数据丢失。如无卡死，建议优先使用「关机」。
        </p>
        <DialogFooter>
          <Button variant="outline" disabled={disabled} onClick={onClose}>
            取消
          </Button>
          <Button variant="destructive" disabled={disabled} onClick={onConfirm}>
            确认强制关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
