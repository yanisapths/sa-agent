"use client";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { ThemeProvider } from "@/components/theme-provider";
import { AuthProvider, useAuth } from "@/features/auth/AuthProvider";
import { safeNext } from "@/features/auth/next-path";
import { ChatSessionProvider } from "@/features/chat-session/ChatSessionProvider";
import { ChatHistoryProvider } from "@/features/chats/ChatHistoryProvider";
import { ConnectionsDialog } from "@/features/connections/ConnectionsDialog";
import { GatewayProvider } from "@/features/gateway/GatewayProvider";
import { AddProductDialog } from "@/features/product/AddProductDialog";
import { ProductProvider } from "@/features/product/ProductProvider";
import { NotificationSounds } from "@/features/workflow/useNotificationSounds";
import { WorkspaceProvider } from "@/features/workspace/WorkspaceProvider";
import { useNoScroll } from "@/hooks/use-no-scroll";
import { devTokenBypass } from "@/lib/api";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useEffect } from "react";

interface providersProps {
  children: ReactNode;
}

function FullPageSpinner() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-muted border-t-primary" />
    </div>
  );
}

function RedirectToLogin() {
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    const next = safeNext(pathname);
    router.replace(`/login?next=${encodeURIComponent(next)}`);
  }, [pathname, router]);
  return <FullPageSpinner />;
}

/** Data providers mount only after sign-in, so a signed-out page does not burst 401s. */
function SignedInApp({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { status } = useAuth();
  const bypass = devTokenBypass();

  if (pathname === "/login") return children;
  if (status === "loading" && !bypass) return <FullPageSpinner />;
  if (status !== "signed-in" && !bypass) return <RedirectToLogin />;

  return (
    <GatewayProvider>
      <ChatSessionProvider>
        <NotificationSounds />
        <ProductProvider
          dialogs={
            <>
              <AddProductDialog />
              <ConnectionsDialog />
            </>
          }
        >
          <WorkspaceProvider>
            <ChatHistoryProvider>
              <DashboardLayout>{children}</DashboardLayout>
            </ChatHistoryProvider>
          </WorkspaceProvider>
        </ProductProvider>
      </ChatSessionProvider>
    </GatewayProvider>
  );
}

export const Providers = ({ children }: providersProps) => {
  useNoScroll(true);

  return (
    <ThemeProvider>
      <AuthProvider>
        <SignedInApp>{children}</SignedInApp>
      </AuthProvider>
    </ThemeProvider>
  );
};
