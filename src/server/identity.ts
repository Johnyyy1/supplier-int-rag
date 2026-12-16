import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements, memberAc, ownerAc } from "better-auth/plugins/organization/access";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { controlPlaneDb, schema } from "./db/client.ts";

/**
 * Identity (docs/authentication.md): Better Auth with email and password,
 * database sessions in HttpOnly cookies, its Origin and Fetch-Metadata CSRF
 * checks, database-backed rate limits, and the organization plugin for
 * workspaces, memberships and invitations. A Better Auth organization is a
 * workspace (same table, same id).
 */

type Env = Record<string, string | undefined>;

/** local | preview | production. A production build without APP_ENV counts as production. */
export const appEnv = (env: Env = process.env) =>
  env.APP_ENV === "local" || env.APP_ENV === "preview" || env.APP_ENV === "production" ? env.APP_ENV : env.NODE_ENV === "production" ? "production" : "local";

// Membership roles. analyst and viewer get no rights over memberships; the app maps
// roles to its own read/write/admin permissions in src/server/auth.ts.
const ac = createAccessControl(defaultStatements);
export const ROLES = { owner: ownerAc, admin: adminAc, analyst: memberAc, viewer: memberAc };

/** Lets the operator CLI create the first owner without an invitation. Never set in the web server. */
export const signupGate = { bypass: false };

const number = (value: string | undefined, fallback: number) => (value && Number.isFinite(Number(value)) ? Number(value) : fallback);

export function authConfig(env: Env = process.env) {
  const stage = appEnv(env);
  const baseURL = env.APP_URL ?? (stage === "local" ? "http://localhost:3000" : undefined);
  const secret = env.AUTH_SECRET;
  if (stage !== "local" && (!baseURL || !baseURL.startsWith("https://"))) throw new Error("APP_URL must be an https:// URL outside local development");
  if (stage !== "local" && (!secret || secret.length < 32)) throw new Error("AUTH_SECRET must be at least 32 random characters outside local development");
  const db = controlPlaneDb();
  const day = 24 * 60 * 60;
  return {
    appName: "Supplier Intelligence",
    baseURL,
    // Local only: a fixed development secret so `npm run dev` works without setup. Refused above elsewhere.
    secret: secret ?? "local-development-secret-not-for-any-deployment",
    trustedOrigins: baseURL ? [new URL(baseURL).origin] : [],
    telemetry: { enabled: false },
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.authUsers, session: schema.authSessions, account: schema.authAccounts, verification: schema.authVerifications,
        rateLimit: schema.authRateLimits, organization: schema.workspaces, member: schema.workspaceMembers, invitation: schema.workspaceInvitations,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: number(env.AUTH_MIN_PASSWORD_LENGTH, 12),
      maxPasswordLength: 128,
      autoSignIn: true,
      revokeSessionsOnPasswordReset: true,
      // No transactional email provider is configured yet (release gate). Locally the link goes to the server log.
      ...(stage === "local" && env.EMAIL_DRIVER === "log"
        ? { sendResetPassword: async ({ url }: { url: string }) => console.log(JSON.stringify({ event: "dev.email.reset_password", url })) }
        : {}),
    },
    session: {
      expiresIn: number(env.AUTH_SESSION_DAYS, 7) * day,
      updateAge: day,
      freshAge: day,
    },
    rateLimit: {
      enabled: env.AUTH_RATE_LIMIT !== "off" || stage === "production",
      storage: "database" as const,
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: number(env.AUTH_SIGNIN_PER_MINUTE, 5) },
        "/sign-up/email": { window: 3600, max: 10 },
        "/request-password-reset": { window: 3600, max: 5 },
        "/reset-password": { window: 3600, max: 10 },
        "/change-password": { window: 3600, max: 10 },
        "/organization/invite-member": { window: 3600, max: 50 },
      },
    },
    advanced: {
      cookiePrefix: "si",
      useSecureCookies: stage !== "local",
      database: { generateId: "uuid" as const },
      // Only headers the deployment's proxy overwrites (docs/deployment.md).
      ipAddress: { ipAddressHeaders: (env.AUTH_IP_HEADERS ?? "x-forwarded-for").split(",").map((h) => h.trim()).filter(Boolean) },
    },
    databaseHooks: {
      user: {
        create: {
          // Invitation-only sign-up: an account can be created for an email with a pending invitation.
          before: async (user: { email: string }) => {
            if (signupGate.bypass || (env.AUTH_SIGNUP === "open" && stage !== "production")) return; // open sign-up never in production
            const [invited] = await controlPlaneDb().select({ id: schema.workspaceInvitations.id }).from(schema.workspaceInvitations)
              .where(and(sql`lower(${schema.workspaceInvitations.email}) = lower(${user.email})`, eq(schema.workspaceInvitations.status, "pending"), gt(schema.workspaceInvitations.expiresAt, new Date())))
              .limit(1);
            if (!invited) throw new APIError("FORBIDDEN", { message: "Registrace je možná jen s pozvánkou." });
          },
        },
      },
      session: {
        create: {
          // A new session opens the user's first workspace; switching is explicit (organization.setActive).
          before: async (session: { userId: string }) => {
            const [member] = await controlPlaneDb().select({ workspaceId: schema.workspaceMembers.workspaceId }).from(schema.workspaceMembers)
              .where(eq(schema.workspaceMembers.userId, session.userId)).orderBy(asc(schema.workspaceMembers.createdAt)).limit(1);
            return { data: { ...session, activeOrganizationId: member?.workspaceId ?? null } };
          },
        },
      },
    },
    plugins: [
      organization({
        ac,
        roles: ROLES,
        creatorRole: "owner",
        // Pilot workspaces are created by the operator (src/server/identity-admin.ts), not by any signed-up user.
        allowUserToCreateOrganization: env.AUTH_ALLOW_WORKSPACE_CREATION === "true",
        disableOrganizationDeletion: true,
        invitationExpiresIn: number(env.AUTH_INVITATION_DAYS, 7) * day,
        cancelPendingInvitationsOnReInvite: true,
        membershipLimit: number(env.AUTH_MEMBERSHIP_LIMIT, 50),
        schema: {
          session: { fields: { activeOrganizationId: "activeWorkspaceId" } },
          member: { fields: { organizationId: "workspaceId" } },
          invitation: { fields: { organizationId: "workspaceId" } },
        },
      }),
    ],
  };
}

const createAuth = () => betterAuth(authConfig());
type Auth = ReturnType<typeof createAuth>;
const globalRef = globalThis as typeof globalThis & { __siAuth?: Auth };

/** Created on first use: the configuration needs the database and the environment. */
export const getAuth = (): Auth => (globalRef.__siAuth ??= createAuth());
