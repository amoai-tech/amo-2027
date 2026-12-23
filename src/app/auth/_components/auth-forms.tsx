import Link from "next/link";
import {
  AuthCard,
  inputClassName,
  labelClassName,
  linkClassName,
  primaryButtonClassName,
} from "@/app/auth/_components/auth-shell";

type FormProps = { next: string };

function SignInFields() {
  return (
    <>
      <div className="space-y-1">
        <h2 className="text-base font-semibold">Sign in</h2>
        <p className="text-sm text-[var(--muted-foreground)]">
          Use the email and password for your account.
        </p>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="sign-in-email" className={labelClassName}>
          Email
        </label>
        <input
          id="sign-in-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          className={inputClassName}
        />
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="sign-in-password" className={labelClassName}>
            Password
          </label>
          <Link
            href="/auth/forgot-password"
            className={`${linkClassName} text-xs text-[var(--muted-foreground)]`}
          >
            Forgot password?
          </Link>
        </div>
        <input
          id="sign-in-password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          className={inputClassName}
        />
      </div>
    </>
  );
}

export function SignInForm({ next }: FormProps) {
  return (
    <AuthCard>
      <form method="post" action="/auth/actions/sign-in" className="space-y-4">
        <SignInFields />
        <input type="hidden" name="next" value={next} />
        <button type="submit" className={primaryButtonClassName}>
          Sign in
        </button>
      </form>
    </AuthCard>
  );
}

function SignUpFields() {
  return (
    <>
      <div className="space-y-1">
        <h2 className="text-base font-semibold">Create an account</h2>
        <p className="text-sm text-[var(--muted-foreground)]">
          New to AMO 2027? Create an account with your email.
        </p>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="sign-up-email" className={labelClassName}>
          Email
        </label>
        <input
          id="sign-up-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          className={inputClassName}
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="sign-up-password" className={labelClassName}>
          Password
        </label>
        <input
          id="sign-up-password"
          name="password"
          type="password"
          required
          minLength={6}
          autoComplete="new-password"
          aria-describedby="sign-up-password-hint"
          className={inputClassName}
        />
        <p
          id="sign-up-password-hint"
          className="text-xs text-[var(--muted-foreground)]"
        >
          At least 6 characters.
        </p>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="sign-up-confirm" className={labelClassName}>
          Confirm password
        </label>
        <input
          id="sign-up-confirm"
          name="confirm_password"
          type="password"
          required
          minLength={6}
          autoComplete="new-password"
          className={inputClassName}
        />
      </div>
    </>
  );
}

export function SignUpForm({ next }: FormProps) {
  return (
    <AuthCard>
      <form method="post" action="/auth/actions/sign-up" className="space-y-4">
        <SignUpFields />
        <input type="hidden" name="next" value={next} />
        <button type="submit" className={primaryButtonClassName}>
          Create account
        </button>
      </form>
    </AuthCard>
  );
}
