import * as React from "react"

import { cn } from "@/lib/utils"

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, spellCheck = false, autoCorrect = "off", autoComplete = "off", autoCapitalize = "none", ...props }, ref) => {
    const preventPasswordAutofill = autoComplete === "off" && type !== "password";
    return (
      <input
        type={type}
        spellCheck={spellCheck}
        autoCorrect={autoCorrect}
        autoComplete={autoComplete}
        autoCapitalize={autoCapitalize}
        data-ms-editor="false"
        data-gramm="false"
        data-gramm_editor="false"
        data-enable-grammarly="false"
        data-lpignore={preventPasswordAutofill ? "true" : undefined}
        data-1p-ignore={preventPasswordAutofill ? "true" : undefined}
        data-bwignore={preventPasswordAutofill ? "true" : undefined}
        data-form-type={preventPasswordAutofill ? "other" : undefined}
        className={cn(
          "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
          type === "file" && "cursor-pointer file:cursor-pointer disabled:cursor-not-allowed disabled:file:cursor-not-allowed",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
