import type { Metadata } from "next";
import "@fontsource-variable/inter";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "HookTrace",
    template: "%s · HookTrace",
  },
  description:
    "A webhook debugger for Stripe, GitHub, and Razorpay. Capture the raw request, see why the signature failed, and replay it.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-background text-foreground antialiased">
        <TooltipProvider>{children}</TooltipProvider>
      </body>
    </html>
  );
}
