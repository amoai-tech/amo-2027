import type { Metadata } from "next";
import { EmailRequestPage } from "@/app/auth/_components/email-request-form";
import { authErrorMessage } from "@/lib/auth/messages";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Resend confirmation email — AMO 2027",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ResendConfirmationPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  return (
    <EmailRequestPage
      title="Resend confirmation email"
      description="Enter your account email and we will send a new confirmation link."
      action="/auth/actions/resend-confirmation"
      submitLabel="Send confirmation email"
      sent={first(params.sent) === "1"}
      sentMessage="If an account exists for that email and is still unconfirmed, a new confirmation link is on its way. Check your inbox, then sign in."
      error={authErrorMessage(first(params.error))}
      configured={isSupabaseConfigured()}
    />
  );
}
