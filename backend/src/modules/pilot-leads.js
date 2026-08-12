import { HttpError, jsonResponse, readJson } from "../runtime.js";

const FACILITY_COUNTS = new Set(["1", "2-5", "6-20", "21-plus"]);
const TIMELINES = new Set(["30-days", "this-quarter", "planning"]);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanLine(value, maxLength) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function hasConsent(value) {
  return value === true || value === 1 || ["1", "true", "on", "yes"].includes(String(value || "").toLowerCase());
}

async function enforceRateLimit(context) {
  const ip = context.request.headers.get("cf-connecting-ip") || "";
  if (!ip || !context.env.PILOT_RATE_LIMITER?.limit) return;
  const result = await context.env.PILOT_RATE_LIMITER.limit({ key: `pilot:${ip}` });
  if (!result.success) throw new HttpError(429, "Too many pilot requests. Please try again in a minute.");
}

function enforceBrowserOrigin(context) {
  const origin = context.request.headers.get("origin") || "";
  if (!origin) return;
  if (origin !== "https://highpoints.work" && origin !== "https://www.highpoints.work") {
    throw new HttpError(403, "Pilot requests must be submitted from highpoints.work.");
  }
}

function validatePilotLead(body) {
  const lead = {
    name: cleanLine(body.name, 80),
    workEmail: cleanLine(body.email, 254).toLowerCase(),
    organization: cleanLine(body.organization, 120),
    role: cleanLine(body.role, 80),
    facilityCount: cleanLine(body.facilityCount, 20),
    primaryChallenge: cleanLine(body.challenge, 1000),
    timeline: cleanLine(body.timeline, 30),
    contactConsent: hasConsent(body.contactConsent),
    sourcePage: cleanLine(body.sourcePage, 160) || "/pricing",
    utmSource: cleanLine(body.utmSource, 100),
    utmMedium: cleanLine(body.utmMedium, 100),
    utmCampaign: cleanLine(body.utmCampaign, 100),
  };

  if (lead.name.length < 2) throw new HttpError(400, "Please enter your name.");
  if (!EMAIL_PATTERN.test(lead.workEmail)) throw new HttpError(400, "Please enter a valid work email.");
  if (lead.organization.length < 2) throw new HttpError(400, "Please enter your organization.");
  if (!FACILITY_COUNTS.has(lead.facilityCount)) throw new HttpError(400, "Please select your facility count.");
  if (lead.primaryChallenge.length < 10) throw new HttpError(400, "Please describe the operational challenge in at least 10 characters.");
  if (!TIMELINES.has(lead.timeline)) throw new HttpError(400, "Please select a rollout timeline.");
  if (!lead.contactConsent) throw new HttpError(400, "Consent is required so HighPoints can respond to this request.");
  return lead;
}

function notificationMime(lead, leadId) {
  const lines = [
    `Lead ID: ${leadId}`,
    `Name: ${lead.name}`,
    `Email: ${lead.workEmail}`,
    `Organization: ${lead.organization}`,
    `Role: ${lead.role || "Not provided"}`,
    `Facilities: ${lead.facilityCount}`,
    `Timeline: ${lead.timeline}`,
    `Challenge: ${lead.primaryChallenge}`,
    `Source page: ${lead.sourcePage}`,
    `UTM source: ${lead.utmSource || "Not provided"}`,
    `UTM medium: ${lead.utmMedium || "Not provided"}`,
    `UTM campaign: ${lead.utmCampaign || "Not provided"}`,
    "Contact consent: yes",
  ];
  return [
    "From: HighPoints Pilot <nk@highpoints.work>",
    "To: nrk8286@gmail.com",
    `Reply-To: ${lead.workEmail}`,
    "Subject: New HighPoints pilot request",
    `Message-ID: <${leadId}@highpoints.work>`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    "A new consented pilot request was submitted at highpoints.work.",
    "",
    ...lines,
    "",
  ].join("\r\n");
}

async function notifyOwner(env, lead, leadId) {
  if (!env.PILOT_EMAIL?.send) return "not_configured";
  const { EmailMessage } = await import("cloudflare:email");
  const message = new EmailMessage(
    "nk@highpoints.work",
    "nrk8286@gmail.com",
    notificationMime(lead, leadId),
  );
  await env.PILOT_EMAIL.send(message);
  return "sent";
}

export async function submitPilotLead(context) {
  const contentLength = Number(context.request.headers.get("content-length") || 0);
  if (contentLength > 12_000) throw new HttpError(413, "Pilot request is too large.");
  enforceBrowserOrigin(context);
  await enforceRateLimit(context);
  const body = await readJson(context.request);

  // A visually hidden field absorbs simple form bots without creating a lead or conversion.
  if (cleanLine(body.website, 200)) {
    return jsonResponse({ ok: true, submitted: false, message: "Request received." }, 202);
  }

  const lead = validatePilotLead(body);
  if (body.mode === "validate") {
    return jsonResponse({ ok: true, validated: true, submitted: false });
  }
  if (!context.env.DB) throw new HttpError(503, "Pilot requests are temporarily unavailable. Please use the email option.");

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await context.env.DB.prepare(`INSERT INTO hp_pilot_leads (
    id, created_at, updated_at, name, work_email, organization, role, facility_count,
    primary_challenge, timeline, contact_consent, source_page, utm_source, utm_medium,
    utm_campaign, status, owner_notification_status
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'new', 'pending')`).bind(
    id,
    now,
    now,
    lead.name,
    lead.workEmail,
    lead.organization,
    lead.role || null,
    lead.facilityCount,
    lead.primaryChallenge,
    lead.timeline,
    lead.sourcePage,
    lead.utmSource || null,
    lead.utmMedium || null,
    lead.utmCampaign || null,
  ).run();

  let notificationStatus = "not_configured";
  try {
    notificationStatus = await notifyOwner(context.env, lead, id);
  } catch (error) {
    notificationStatus = "failed";
    console.error(JSON.stringify({
      level: "error",
      message: "pilot_owner_notification_failed",
      leadId: id,
      error: error?.message || String(error),
      requestId: context.requestId,
    }));
  }

  await context.env.DB.prepare(
    "UPDATE hp_pilot_leads SET owner_notification_status = ?, updated_at = ? WHERE id = ?",
  ).bind(notificationStatus, new Date().toISOString(), id).run();

  return jsonResponse({
    ok: true,
    submitted: true,
    id,
    message: "Your pilot request is in. HighPoints will follow up using the email you provided.",
  }, 201);
}
