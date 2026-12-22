"use client";

import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import "./checkbox.css";
import { CheckIcon, MinusIcon } from "@/lib/icons";

import { cn } from "@/lib/utils";

function Checkbox({ className, ...props }: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root data-slot="checkbox" className={cn("peer", className)} {...props}>
      <span data-slot="checkbox-mark" aria-hidden="true">
        <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="flex">
          <CheckIcon className="check-tick size-3.5" />
          <MinusIcon className="check-minus size-3.5" />
        </CheckboxPrimitive.Indicator>
      </span>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
