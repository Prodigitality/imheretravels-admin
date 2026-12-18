import { toast } from "@/hooks/use-toast";

/**
 * Show a message to the guest as an in-page toast instead of the browser's
 * alert() box, which looks like a crash on a phone and blocks the page.
 * Errors stay up longer so they aren't missed; the guest can close either.
 */
export function formNotice(message: string, kind: "error" | "info" = "error"): void {
  toast({
    description: message,
    variant: kind === "error" ? "destructive" : "default",
    duration: kind === "error" ? 15000 : 10000,
  });
}
