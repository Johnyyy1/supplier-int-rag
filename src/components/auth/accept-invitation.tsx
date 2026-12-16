"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authApi } from "./auth-api";

/** Joins a workspace from an invitation link: create the invited account, or sign in to an existing one, then accept. */
export function AcceptInvitation({ invitationId }: { invitationId: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    setPending(true);
    setError("");
    const account = mode === "new"
      ? await authApi("/sign-up/email", { email, password, name: String(form.get("name")) })
      : await authApi("/sign-in/email", { email, password });
    if (!account.ok) {
      setPending(false);
      if (mode === "new" && account.status === 403) return setError("Pro tento e-mail nemáme platnou pozvánku.");
      if (mode === "new" && account.status === 422) return setError("Účet s tímto e-mailem už existuje. Přihlaste se.");
      return setError(account.status === 401 ? "Nesprávný e-mail nebo heslo." : account.message);
    }
    const accepted = await authApi("/organization/accept-invitation", { invitationId });
    setPending(false);
    if (!accepted.ok) return setError("Pozvánka je neplatná, vypršela, nebo patří k jinému e-mailu.");
    router.replace("/dashboard");
    router.refresh();
  }

  return (
    <form onSubmit={submit} method="post" className="mt-6 space-y-4">
      <div role="radiogroup" aria-label="Účet" className="grid grid-cols-2 gap-2">
        {(["new", "existing"] as const).map((value) => (
          <Button key={value} type="button" role="radio" aria-checked={mode === value} variant={mode === value ? "default" : "outline"} onClick={() => setMode(value)}>
            {value === "new" ? "Nový účet" : "Mám účet"}
          </Button>
        ))}
      </div>
      {mode === "new" && (
        <div className="space-y-1.5">
          <Label htmlFor="name">Jméno</Label>
          <Input id="name" name="name" autoComplete="name" required maxLength={120} />
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="email">E-mail z pozvánky</Label>
        <Input id="email" name="email" type="email" autoComplete="username" required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">Heslo</Label>
        <Input id="password" name="password" type="password" autoComplete={mode === "new" ? "new-password" : "current-password"} required minLength={12} maxLength={128} />
        {mode === "new" && <p className="text-xs text-muted-foreground">Alespoň 12 znaků.</p>}
      </div>
      <p role="alert" aria-live="polite" className="min-h-5 text-sm text-destructive">{error}</p>
      <Button type="submit" size="lg" className="w-full" disabled={pending}>{pending ? "Připojuji…" : "Přijmout pozvánku"}</Button>
    </form>
  );
}
