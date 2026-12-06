"use client";

import { useTheme } from "@/components/theme-provider";
import { useAuth } from "@/features/auth/AuthProvider";
import { safeNext } from "@/features/auth/next-path";
import { supabase } from "@/lib/supabase";
import { Roboto } from "next/font/google";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import styles from "./google-sign-in-button.module.css";

const roboto = Roboto({
  weight: "500",
  subsets: ["latin"],
  display: "swap",
});

const year = new Date().getFullYear();
const site = "https://yanisapoongthaisong.vercel.app/";

const socials = [
  {
    label: "GitHub",
    href: "https://github.com/yanisapths",
    path: "M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0 0 22 12.017C22 6.484 17.522 2 12 2z",
  },
  {
    label: "LinkedIn",
    href: "https://www.linkedin.com/in/yanisa-poongthaisong",
    path: "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z",
  },
  {
    label: "Instagram",
    href: "https://www.instagram.com/yani.mmmx/",
    path: "M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324zM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881z",
  },
] as const;

export function SignIn() {
  const { status } = useAuth();
  const { theme } = useTheme();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reason = searchParams.get("reason");
  const notice =
    reason === "expired"
      ? "Your session expired. Sign in again."
      : reason === "invited"
        ? "Your email is not on the invite list."
        : null;

  useEffect(() => {
    if (status !== "signed-in") return;
    router.replace(safeNext(searchParams.get("next")));
  }, [status, router, searchParams]);

  const signIn = async () => {
    setPending(true);
    setError(null);
    const redirectTo = `${window.location.origin}/login`;
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo },
    });
    if (oauthError) {
      setPending(false);
      setError(oauthError.message);
    }
  };

  const wordmark =
    theme === "dark" ? "/assets/logo-dark.svg" : "/assets/logo-light.svg";

  return (
    <main className="flex min-h-screen flex-col bg-background px-4">
      <div className="flex flex-1 items-center justify-center">
        <div className="w-full max-w-md rounded-2xl border border-border bg-surface px-6 py-8 text-center shadow-sm">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={wordmark}
          alt="Groundwork"
          className="mx-auto h-8 w-auto"
        />
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Ground and assist with any project you're working on.
        </p>
       
        {notice ? <p className="mt-4 text-sm text-rose-600">{notice}</p> : null}
        {error ? <p className="mt-4 text-sm text-rose-600">{error}</p> : null}
        <button
          type="button"
          className={`${styles.button} ${roboto.className}`}
          disabled={pending}
          onClick={() => void signIn()}
        >
          <div className={styles.state} />
          <div className={styles.wrapper}>
            <div className={styles.icon}>
              <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
                <path fill="none" d="M0 0h48v48H0z" />
              </svg>
            </div>
            <span className={styles.contents}>
              {pending ? "Redirecting…" : "Sign in with Google"}
            </span>
            <span className={styles.hidden}>Sign in with Google</span>
          </div>
        </button>
        </div>
      </div>
      <footer className="flex flex-col items-center gap-3 pb-6 text-center text-xs text-muted">
        <p>
          ©{" "}
          <a
            href={site}
            target="_blank"
            rel="noreferrer"
            className="hover:text-foreground underline-offset-2 hover:underline"
          >
            Yanisa Poongthaisong
          </a>{" "}
          {year} all rights reserved
        </p>
        <nav aria-label="Social" className="flex items-center gap-4">
          {socials.map((item) => (
            <a
              key={item.label}
              href={item.href}
              target="_blank"
              rel="noreferrer"
              aria-label={item.label}
              className="hover:text-foreground"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
                <path d={item.path} />
              </svg>
            </a>
          ))}
        </nav>
      </footer>
    </main>
  );
}
