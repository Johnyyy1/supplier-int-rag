"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { authApi } from "@/components/auth/auth-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Role = "owner" | "admin" | "analyst" | "viewer";
const ROLE_LABEL: Record<Role, string> = { owner: "Vlastník", admin: "Správce", analyst: "Nákupní analytik", viewer: "Jen čtení" };
const ROLE_HINT: Record<Role, string> = {
  owner: "Vše včetně vlastníků prostoru.",
  admin: "Vše a správa členů (kromě vlastníků).",
  analyst: "Nahrává nabídky, kontroluje, páruje, porovnává a exportuje.",
  viewer: "Čte data, exportuje a ptá se Copilota.",
};
interface Organization {
  id: string;
  name: string;
  members: { id: string; role: Role; userId: string; user: { name: string; email: string } }[];
  invitations: { id: string; email: string; role: Role; status: string; expiresAt: string }[];
}

async function fetchMembers() {
  const [full, member] = await Promise.all([authApi<Organization>("/organization/get-full-organization"), authApi<{ userId: string; role: Role }>("/organization/get-active-member")]);
  return full.ok && full.data ? { org: full.data, me: member.data } : null;
}

/** Members and invitations of the active workspace. Authorization is enforced by the server; the UI only hides what a role cannot do. */
export function WorkspaceMembers() {
  const [org, setOrg] = useState<Organization | null>(null);
  const [me, setMe] = useState<{ userId: string; role: Role } | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [role, setRole] = useState<Role>("analyst");
  const [link, setLink] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();

  const load = useCallback(() => fetchMembers().then((next) => {
    if (!next) return setUnavailable(true);
    setOrg(next.org);
    setMe(next.me);
  }), []);
  useEffect(() => { void load(); }, [load]);

  if (unavailable) return (
    <section aria-labelledby="members-heading" className="card px-5 py-4">
      <h2 id="members-heading" className="text-[15px] font-semibold">Členové prostoru</h2>
      <p className="mt-0.5 text-sm text-muted-foreground">Správa členů je dostupná po přihlášení účtem (ne v lokálním ani náhledovém režimu).</p>
    </section>
  );
  if (!org) return <div role="status" aria-label="Načítám členy…" className="space-y-3"><div className="skeleton h-5 w-48 rounded" /><div className="skeleton h-32 rounded-2xl" /></div>;
  const manager = me?.role === "owner" || me?.role === "admin";
  const assignable = (Object.keys(ROLE_LABEL) as Role[]).filter((r) => r !== "owner" || me?.role === "owner");

  async function invite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = String(new FormData(form).get("email"));
    setPending(true);
    const result = await authApi<{ id: string }>("/organization/invite-member", { email, role, organizationId: org!.id });
    setPending(false);
    if (!result.ok || !result.data) return toast.error(result.message || "Pozvánku se nepodařilo vytvořit.");
    // No email provider yet: the inviter sends the link through their own channel.
    setLink(`${window.location.origin}/invite/${result.data.id}`);
    form.reset();
    await load();
  }
  async function act(path: string, body: unknown, done: string) {
    const result = await authApi(path, body);
    if (!result.ok) return toast.error(result.message || "Akce se nepodařila.");
    toast.success(done);
    await load();
  }

  return (
    <div className="space-y-8">
      <section aria-labelledby="members-heading">
        <h2 id="members-heading" className="text-[15px] font-semibold">Členové prostoru {org.name}</h2>
        <ul className="card mt-3 divide-y overflow-hidden">
          {org.members.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{m.user.name}{m.userId === me?.userId && <span className="text-muted-foreground"> (vy)</span>}</p>
                <p className="truncate text-xs text-muted-foreground">{m.user.email}</p>
              </div>
              {manager && m.userId !== me?.userId && (m.role !== "owner" || me?.role === "owner") ? (
                <>
                  <Select value={m.role} onValueChange={(value) => act("/organization/update-member-role", { memberId: m.id, role: value, organizationId: org.id }, "Role změněna.")}>
                    <SelectTrigger className="w-44" aria-label={`Role: ${m.user.name}`}><SelectValue /></SelectTrigger>
                    <SelectContent>{assignable.map((r) => <SelectItem key={r} value={r}>{ROLE_LABEL[r]}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button variant="outline" size="sm" onClick={() => act("/organization/remove-member", { memberIdOrEmail: m.id, organizationId: org.id }, "Člen odebrán. Přístup ztratil okamžitě.")}>Odebrat</Button>
                </>
              ) : (
                <span className="text-xs text-muted-foreground">{ROLE_LABEL[m.role]}</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      {manager && (
        <section aria-labelledby="invite-heading">
          <h2 id="invite-heading" className="text-[15px] font-semibold">Pozvat kolegu</h2>
          <form onSubmit={invite} className="card mt-3 flex flex-wrap items-end gap-3 p-5">
            <div className="min-w-56 flex-1 space-y-1.5">
              <Label htmlFor="invite-email">E-mail</Label>
              <Input id="invite-email" name="email" type="email" required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invite-role">Role</Label>
              <Select value={role} onValueChange={(value) => setRole(value as Role)}>
                <SelectTrigger id="invite-role" className="w-48"><SelectValue /></SelectTrigger>
                <SelectContent>{assignable.map((r) => <SelectItem key={r} value={r}>{ROLE_LABEL[r]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Button type="submit" disabled={pending}>Vytvořit pozvánku</Button>
          </form>
          <p className="mt-2 text-xs text-muted-foreground">{ROLE_HINT[role]}</p>
          {link && (
            <div className="mt-3 rounded-xl bg-primary-subtle/60 p-4 text-sm" aria-live="polite">
              <p>Pošlete kolegovi tento odkaz (platí 7 dní, jen pro zadaný e-mail):</p>
              <div className="mt-2 flex gap-2">
                <Input readOnly value={link} aria-label="Odkaz pozvánky" onFocus={(e) => e.currentTarget.select()} />
                <Button type="button" variant="outline" onClick={() => navigator.clipboard.writeText(link).then(() => toast.success("Odkaz zkopírován."))}>Kopírovat</Button>
              </div>
            </div>
          )}
          {org.invitations.some((i) => i.status === "pending") && (
            <ul className="card mt-4 divide-y overflow-hidden">
              {org.invitations.filter((i) => i.status === "pending").map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                  <span className="min-w-0 flex-1 truncate">{i.email} · {ROLE_LABEL[i.role]}</span>
                  <span className="text-xs text-muted-foreground">platí do {new Date(i.expiresAt).toLocaleDateString("cs-CZ")}</span>
                  <Button variant="outline" size="sm" onClick={() => act("/organization/cancel-invitation", { invitationId: i.id }, "Pozvánka zrušena.")}>Zrušit</Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-labelledby="account-heading">
        <h2 id="account-heading" className="text-[15px] font-semibold">Účet</h2>
        <Button className="mt-3" variant="outline" onClick={async () => { await authApi("/sign-out", {}); router.replace("/sign-in"); }}>Odhlásit se</Button>
      </section>
    </div>
  );
}
