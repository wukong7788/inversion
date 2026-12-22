import type { ReactNode } from "react";
import { Card } from "~/components/ui/card";
import { cn } from "~/lib/utils";

export function ShellCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Card
      className={cn("rounded-2xl border p-5", className)}
      style={{ borderColor: "var(--shell-border)", background: "var(--shell-card)" }}
    >
      {children}
    </Card>
  );
}
