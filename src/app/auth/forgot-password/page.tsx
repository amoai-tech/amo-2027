import type { Metadata } from "next";
import { EmailRequestPage } from "@/app/auth/_components/email-request-form";
import { authErrorMessage } from "@/lib/auth/messages";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Reset password — AMO 2027",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  return (
    <EmailRequestPage
      title="Reset your password"
      description="Enter your account email and we will send you a reset link."
      action="/auth/actions/forgot-password"
      submitLabel="Send reset link"
      sent={first(params.sent) === "1"}
      sentMessage="If an account exists for that email, a reset link is on its way. Check your inbox and follow the link to choose a new password."
      error={authErrorMessage(first(params.error))}
      configured={isSupabaseConfigured()}
    />
  );
}
