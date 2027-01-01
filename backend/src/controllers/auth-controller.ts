import type { Request, Response } from "express";
import { Webhook } from "svix";
import { prisma } from "../db.js";
import { ensureUserProvisioned } from "../utils/auth.js";
import { env } from "../utils/env.js";

// The current User model has no password hash. Do not issue credentials
// that cannot be verified or reset a user's existing balance on sign-in.
export async function signup(_req: Request, res: Response): Promise<void> {
  res.status(503).json({ error: "Password signup is unavailable; use Clerk sign-in." });
}

export async function signin(_req: Request, res: Response): Promise<void> {
  res.status(503).json({ error: "Password sign-in is unavailable; use Clerk sign-in." });
}

export async function syncUser(req: Request, res: Response): Promise<void> {
  const userId = req.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const { email, username } = req.body || {};
  await ensureUserProvisioned(userId, email, username);

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { balance: true },
  });

  res.status(200).json({
    userId: user?.id,
    username: user?.username,
    email: user?.email,
    balance: user?.balance?.usd ?? 50000.0,
  });
}

export async function clerkWebhook(req: Request, res: Response): Promise<void> {
  const webhookSecret = env.clerkWebhookSecret;
  if (!webhookSecret) {
    console.warn("[Clerk Webhook] CLERK_WEBHOOK_SECRET is not configured");
    res.status(400).json({ error: "Webhook secret not configured" });
    return;
  }

  const svixId = req.headers["svix-id"] as string;
  const svixTimestamp = req.headers["svix-timestamp"] as string;
  const svixSignature = req.headers["svix-signature"] as string;

  if (!svixId || !svixTimestamp || !svixSignature) {
    res.status(400).json({ error: "Missing svix headers" });
    return;
  }

  const payload = req.body;
  const bodyString = Buffer.isBuffer(payload) ? payload.toString("utf8") : typeof payload === "string" ? payload : JSON.stringify(payload);
  const wh = new Webhook(webhookSecret);

  let evt: any;
  try {
    evt = wh.verify(bodyString, {
      "svix-id": svixId,
      "svix-timestamp": svixTimestamp,
      "svix-signature": svixSignature,
    });
  } catch (err) {
    console.error("[Clerk Webhook] Verification failed:", err);
    res.status(400).json({ error: "Verification failed" });
    return;
  }

  const eventType = evt.type;
  console.log(`[Clerk Webhook] Received event: ${eventType}`);

  if (eventType === "user.created" || eventType === "user.updated") {
    const { id, email_addresses, username, first_name } = evt.data;
    const primaryEmail = email_addresses?.[0]?.email_address;
    const displayName = username || first_name || primaryEmail?.split("@")[0] || id;

    await ensureUserProvisioned(id, primaryEmail, displayName);
  }

  res.status(200).json({ received: true });
}
