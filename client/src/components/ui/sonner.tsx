import { isCapacitorNative } from "@/utils/environment";
import { useTheme } from "next-themes";
import { Toaster as Sonner } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();

  // Aucun message toast affiché sur les applications mobiles APK (Chasse, Alerte, e-CITES)
  if (isCapacitorNative()) {
    return null;
  }

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      position="bottom-right"
      visibleToasts={4}
      duration={4500}
      closeButton={false}
      className="toaster group scodi-sonner-toaster"
      toastOptions={{
        classNames: {
          toast:
            "group toast max-w-[calc(100vw-2rem)] rounded-xl group-[.toaster]:bg-white dark:group-[.toaster]:bg-slate-900 group-[.toaster]:text-slate-900 dark:group-[.toaster]:text-slate-100 group-[.toaster]:border group-[.toaster]:border-slate-200/90 dark:group-[.toaster]:border-slate-700 group-[.toaster]:shadow-lg group-[.toaster]:px-4 group-[.toaster]:py-3",
          title: "text-sm font-medium leading-snug text-slate-900 dark:text-slate-100",
          description:
            "text-xs leading-relaxed group-[.toast]:text-slate-600 dark:group-[.toast]:text-slate-300",
          actionButton:
            "group-[.toast]:bg-slate-900 group-[.toast]:text-white dark:group-[.toast]:bg-slate-100 dark:group-[.toast]:text-slate-950 rounded-lg text-xs font-medium",
          cancelButton:
            "group-[.toast]:bg-slate-100 group-[.toast]:text-slate-700 dark:group-[.toast]:bg-slate-800 dark:group-[.toast]:text-slate-300 rounded-lg text-xs",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
