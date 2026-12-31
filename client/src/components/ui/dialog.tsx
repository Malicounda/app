import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import * as React from "react"

import { cn } from "@/lib/utils"

const restoreBodyInteraction = () => {
  try {
    document.body.style.removeProperty('pointer-events');
    document.body.style.pointerEvents = "";
    document.body.style.removeProperty('overflow');
    document.body.style.overflow = "";
    document.documentElement.style.removeProperty('overflow');
    document.documentElement.style.overflow = "";
    document.body.removeAttribute('data-scroll-locked');
    document.documentElement.removeAttribute('data-scroll-locked');
  } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
}

const scheduleRestore = (triesLeft = 8) => {
  setTimeout(() => {
    restoreBodyInteraction()
    if (triesLeft > 0 && document.body?.style?.pointerEvents === 'none') {
      scheduleRestore(triesLeft - 1)
    }
  }, 80)
}

const Dialog = ({ onOpenChange, ...props }: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Root>) => (
  <DialogPrimitive.Root
    {...props}
    onOpenChange={(open) => {
      if (!open && document.body.hasAttribute("data-session-locked")) {
        // Session verrouillée : empêcher la fermeture du dialog pour préserver les données du formulaire
        return;
      }
      if (!open) {
        scheduleRestore()
      }
      onOpenChange?.(open)
    }}
  />
)

const DialogTrigger = DialogPrimitive.Trigger

const DialogPortal = DialogPrimitive.Portal

const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    onAnimationEnd={(e) => {
      try {
        const state = (e.currentTarget as HTMLElement)?.dataset?.state
        if (state === 'closed') {
          scheduleRestore()
        }
      } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
      props.onAnimationEnd?.(e)
    }}
    ref={ref}
    className={cn(
      "fixed inset-0 z-[10000] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:pointer-events-none",
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

type DialogContentProps = React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  hideClose?: boolean;
  overlayClassName?: string;
}

function extractNodeText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join(" ");
  if (React.isValidElement(node) && (node.props as any)?.children) {
    return extractNodeText((node.props as any).children);
  }
  return "";
}

function hasExplicitCloseButton(nodes: React.ReactNode): boolean {
  let found = false;
  React.Children.forEach(nodes, (child) => {
    if (found || !React.isValidElement(child)) return;
    const props = child.props as any;
    const typeName =
      typeof child.type === "string"
        ? child.type.toLowerCase()
        : (child.type as any)?.displayName || (child.type as any)?.name || "";

    const isButtonLike =
      typeName === "button" ||
      typeName === "Button" ||
      child.type === DialogPrimitive.Close;

    if (isButtonLike && props?.children !== undefined) {
      const text = extractNodeText(props.children).trim().toLowerCase();
      if (text === "fermer" || text === "close") {
        found = true;
        return;
      }
    }

    if (props?.children && hasExplicitCloseButton(props.children)) {
      found = true;
    }
  });
  return found;
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(({ className, children, hideClose, overlayClassName, ...props }, ref) => {
  const { ["aria-describedby"]: ariaDescribedBy, ...restProps } = props as React.ComponentPropsWithoutRef<
    typeof DialogPrimitive.Content
  > & { ["aria-describedby"]?: string }
  const shouldHideClose = hideClose ?? hasExplicitCloseButton(children);

  return (
    <DialogPortal>
      <DialogOverlay className={overlayClassName} />
      <DialogPrimitive.Content
        ref={ref}
        data-scodi-dialog="true"
        onAnimationEnd={(e) => {
          try {
            const state = (e.currentTarget as HTMLElement)?.dataset?.state
            if (state === 'closed') {
              scheduleRestore()
            }
          } catch (e) { if (import.meta.env.DEV) console.warn('[SCODI-DEBUG] Silenced error', e);  }
          ;(restProps as any).onAnimationEnd?.(e)
        }}
        onInteractOutside={(e) => {
          e.preventDefault();
          ;(restProps as any).onInteractOutside?.(e);
        }}
        className={cn(
          "fixed left-[50%] top-[50%] z-[10010] grid grid-cols-[minmax(0,1fr)] w-full max-w-[min(32rem,calc(100vw-1.5rem))] max-h-[calc(100dvh-1.5rem)] overflow-y-auto overflow-x-hidden overscroll-contain translate-x-[-50%] translate-y-[-50%] gap-4 border border-slate-300 bg-white p-5 sm:p-6 shadow-xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:rounded-lg data-[state=closed]:pointer-events-none",
          className
        )}
        aria-describedby={ariaDescribedBy ?? undefined}
        {...restProps}
      >
        {children}
        {!shouldHideClose && (
          <DialogPrimitive.Close
            aria-label="Fermer"
            title="Fermer"
            className="absolute right-3.5 top-3.5 h-7 w-7 inline-flex items-center justify-center rounded-md bg-red-600 hover:bg-red-700 text-white border border-red-700 shadow-xs ring-offset-background transition-colors focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-1 disabled:pointer-events-none"
          >
            <X className="h-4 w-4" />
            <span className="sr-only">Fermer</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
})
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-scodi-dialog-header="true"
    className={cn(
      "flex flex-col space-y-1.5 pr-8 text-center sm:text-left",
      className
    )}
    {...props}
  />
)
DialogHeader.displayName = "DialogHeader"

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-scodi-dialog-footer="true"
    className={cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2 gap-2 sm:gap-0",
      className
    )}
    {...props}
  />
)
DialogFooter.displayName = "DialogFooter"

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      "text-lg font-semibold leading-none tracking-tight",
      className
    )}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
    Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogOverlay, DialogPortal, DialogTitle, DialogTrigger
}

