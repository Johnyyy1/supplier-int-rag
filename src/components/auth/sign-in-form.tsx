"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authApi, safeNext } from "./auth-api";

export function SignInForm() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    const result = await authApi("/sign-in/email", { email: String(form.get("email")), password: String(form.get("password")) });
    setPending(false);
    if (!result.ok) return setError(result.status === 401 ? "Nesprávný e-mail nebo heslo." : result.message);
    router.replace(next);
    router.refresh();
  }

  // method=post: a submit before hydration must never put the password in the URL.
  return (
    <form onSubmit={submit} method="post" className="mt-6 space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="email">E-mail</Label>
        <Input id="email" name="email" type="email" autoComplete="username" required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">Heslo</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required minLength={12} />
      </div>
      <p role="alert" aria-live="polite" className="min-h-5 text-sm text-destructive">{error}</p>
      <Button type="submit" size="lg" className="w-full" disabled={pending}>{pending ? "Přihlašuji…" : "Přihlásit se"}</Button>
      <p className="text-xs leading-relaxed text-muted-foreground">Zapomenuté heslo obnoví správce vašeho prostoru nebo podpora. Účet vzniká jen z pozvánky.</p>
    </form>
  );
}
