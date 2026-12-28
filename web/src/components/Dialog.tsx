// What opens on top of a page. Apart from ui.tsx, so that the public pages do not load it.
import { X } from "lucide-react";
import { AlertDialog, Dialog } from "radix-ui";
import { useRef, type ReactNode } from "react";
import { Button } from "./ui";

const overlay = "anim-fade fixed inset-0 z-40 bg-black/60";

// Puts the keyboard back where it was when a dialog closes. Radix does that only
// for a dialog with its own trigger button.
export function useFocusBack(open: boolean) {
  const back = useRef<Element | null>(null);
  const was = useRef(false);
  if (open && !was.current) back.current = document.activeElement; // before the dialog takes the focus
  was.current = open;
  return (e: Event) => {
    e.preventDefault();
    if (back.current instanceof HTMLElement) back.current.focus({ preventScroll: true });
  };
}

export function Modal({
  title,
  note,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  note?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const focusBack = useFocusBack(open);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlay} />
        <Dialog.Content
          onCloseAutoFocus={focusBack}
          {...(!note && { "aria-describedby": undefined })}
          className="anim-rise fixed top-1/2 left-1/2 z-50 max-h-[92dvh] w-[min(28rem,calc(100vw-2rem))] -translate-1/2 overflow-y-auto rounded-md border border-line bg-card p-5 shadow-lg"
        >
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="display text-xl font-semibold">{title}</Dialog.Title>
              {note && <Dialog.Description className="mt-1 text-sm text-muted">{note}</Dialog.Description>}
            </div>
            <CloseButton />
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const CloseButton = () => (
  <Dialog.Close
    aria-label="Close"
    className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-raised hover:text-ink"
  >
    <X className="size-4" />
  </Dialog.Close>
);

export function Drawer({
  title,
  open,
  onClose,
  children,
}: {
  title: ReactNode;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const focusBack = useFocusBack(open);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlay} />
        <Dialog.Content
          onCloseAutoFocus={focusBack}
          aria-describedby={undefined}
          className="anim-slide fixed inset-y-0 right-0 z-50 flex w-[min(32rem,100vw)] flex-col border-l border-line bg-card shadow-lg"
        >
          <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
            <Dialog.Title className="display text-xl font-semibold">{title}</Dialog.Title>
            <CloseButton />
          </div>
          <div className="flex-1 overflow-y-auto p-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Confirm({
  trigger,
  title,
  children,
  action,
  danger = false,
  onConfirm,
}: {
  trigger: ReactNode;
  title: string;
  children: ReactNode;
  action: string;
  danger?: boolean;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={overlay} />
        <AlertDialog.Content className="anim-rise fixed top-1/2 left-1/2 z-50 w-[min(26rem,calc(100vw-2rem))] -translate-1/2 rounded-md border border-line bg-card p-5 shadow-lg">
          <AlertDialog.Title className="display text-xl font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-soft">{children}</AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button>Go back</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild onClick={onConfirm}>
              <Button tone={danger ? "danger" : "primary"}>{action}</Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
