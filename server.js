const express = require("express");
require("dotenv").config();
const session = require("express-session");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const fs = require("fs");
const QRCode = require("qrcode");
const PDFDocument = require("pdfkit");
const multer = require("multer");
const nodemailer = require("nodemailer");
const path = require("path");
const db = require("./db");

const app = express();
const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === "production";
const BLOCKED_WORDS = ["abuse", "hate", "loser", "idiot", "stupid", "trash"];
const CAPTCHA_MODE = process.env.CAPTCHA_MODE === "turnstile" ? "turnstile" : "math";
const TURNSTILE_SITE_KEY = process.env.TURNSTILE_SITE_KEY || "";
const TURNSTILE_SECRET_KEY = process.env.TURNSTILE_SECRET_KEY || "";

const uploadDir = path.join(__dirname, "uploads");
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, uploadDir),
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e8)}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "audio/mpeg", "audio/mp4", "audio/wav", "audio/ogg"];
    if (!allowed.includes(file.mimetype)) {
      const err = new Error("Unsupported file type. Please upload JPG, PNG, WEBP images or MP3/MP4/WAV/OGG audio.");
      err.code = "UNSUPPORTED_FILE_TYPE";
      return cb(err);
    }
    return cb(null, true);
  }
});

const smtpTransport = process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || "false") === "true",
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
      }
    })
  : null;

function makeInviteCode() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function toSafeInt(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function safeText(value) {
  return String(value || "").replace(/[\r\n\t]+/g, " ").trim();
}

function isValidUsername(username) {
  return /^[a-z0-9_]{3,24}$/.test(username);
}

function isValidEmail(email) {
  if (!email) {
    return true;
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function parseRating(value) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
    return null;
  }
  return parsed;
}

function detectBlockedWords(texts) {
  const content = texts
    .map((t) => (t || "").toString().toLowerCase())
    .join(" ");
  const matched = BLOCKED_WORDS.filter((word) => {
    const pattern = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    return pattern.test(content);
  });
  return [...new Set(matched)];
}

function buildAiInsights(rows) {
  if (!rows.length) {
    return {
      summary: "Not enough entries yet. Share your QR to receive responses and unlock insights.",
      traits: [],
      sentiment: "neutral",
      confidence: 0
    };
  }

  const wordCount = {};
  let fun = 0;
  let looks = 0;
  let kindness = 0;

  rows.forEach((r) => {
    const word = (r.one_word || "").trim().toLowerCase();
    if (word) {
      wordCount[word] = (wordCount[word] || 0) + 1;
    }
    fun += toSafeInt(r.fun_rating);
    looks += toSafeInt(r.looks_rating);
    kindness += toSafeInt(r.kindness_rating);
  });

  const traits = Object.entries(wordCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([w]) => w);

  const avgFun = fun / rows.length;
  const avgLooks = looks / rows.length;
  const avgKindness = kindness / rows.length;
  const vibe = (avgFun + avgLooks + avgKindness) / 3;
  const sentiment = vibe >= 4.2 ? "very positive" : vibe >= 3.5 ? "positive" : "mixed";
  const confidence = Math.min(100, 45 + rows.length * 5);

  const summary = `People describe you as ${traits.join(", ") || "interesting"}. Overall vibe is ${sentiment} with average ratings: Fun ${avgFun.toFixed(1)}, Looks ${avgLooks.toFixed(1)}, Kindness ${avgKindness.toFixed(1)}.`;
  return {
    summary,
    traits,
    sentiment,
    confidence
  };
}

function buildSmartPrompts(relationship, groupName) {
  const rel = (relationship || "friend").toLowerCase();
  const groupText = groupName ? ` in ${groupName}` : "";

  if (rel === "classmate") {
    return [
      `Share one classroom memory${groupText} that still makes you smile.`,
      "Mention a moment where they helped you academically.",
      "Describe their vibe in one fun, positive word."
    ];
  }

  if (rel === "teammate") {
    return [
      `Recall a project moment${groupText} where they stood out.`,
      "What is one work habit of theirs you admire?",
      "Pick one word that captures their leadership style."
    ];
  }

  if (rel === "senior") {
    return [
      "Write about one piece of advice they gave that stayed with you.",
      "Mention a moment where they supported or guided you.",
      "Choose one respectful word that describes their impact."
    ];
  }

  return [
    `Share your funniest memory${groupText} with them.`,
    "What is one quality that instantly reminds you of them?",
    "Write one line about how they make a group better."
  ];
}

function computeGamification(submissions) {
  if (!submissions.length) {
    return {
      points: 0,
      streakDays: 0,
      badges: ["Newcomer"],
      nextBadge: "First Pen"
    };
  }

  const total = submissions.length;
  const avgKindnessGiven = submissions.reduce((acc, s) => acc + toSafeInt(s.kindness_rating), 0) / total;
  const uniqueDays = [...new Set(submissions.map((s) => String(s.created_at).slice(0, 10)))].sort().reverse();

  let streakDays = 0;
  let cursor = new Date();
  while (true) {
    const key = cursor.toISOString().slice(0, 10);
    if (uniqueDays.includes(key)) {
      streakDays += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }

  const badges = [];
  if (total >= 1) badges.push("First Pen");
  if (total >= 5) badges.push("Memory Maker");
  if (total >= 15) badges.push("Slam Star");
  if (avgKindnessGiven >= 4.5) badges.push("Kindness Giver");
  if (streakDays >= 3) badges.push("On Fire");

  const points = total * 10 + Math.round(avgKindnessGiven * 8) + streakDays * 5;
  const nextBadge = total < 1 ? "First Pen" : total < 5 ? "Memory Maker" : total < 15 ? "Slam Star" : "Legend";

  return {
    points,
    streakDays,
    badges: badges.length ? badges : ["Newcomer"],
    nextBadge
  };
}

function getSubmitterFingerprint(req) {
  const ip = req.ip || "unknown-ip";
  const ua = req.get("user-agent") || "unknown-ua";
  return crypto
    .createHash("sha256")
    .update(`${ip}|${ua}`)
    .digest("hex")
    .slice(0, 48);
}

function isRateLimited(key, limit, windowMs) {
  const now = Date.now();
  const existing = getRateLimitByKey.get(key);
  if (!existing || now - existing.window_start > windowMs) {
    upsertRateLimit.run(key, now, 1);
    return false;
  }

  if (existing.count >= limit) {
    return true;
  }

  upsertRateLimit.run(key, existing.window_start, existing.count + 1);
  return false;
}

function issueCaptcha(req) {
  const a = Math.floor(Math.random() * 8) + 2;
  const b = Math.floor(Math.random() * 8) + 2;
  const challenge = `${a} + ${b}`;
  req.session.slamCaptchaAnswer = String(a + b);
  return challenge;
}

function validateCaptcha(req, provided) {
  const expected = req.session.slamCaptchaAnswer;
  return expected && String(provided || "").trim() === String(expected);
}

async function validateCaptchaForRequest(req) {
  const body = req.body || {};
  if (CAPTCHA_MODE === "turnstile" && TURNSTILE_SECRET_KEY) {
    const token = body["cf-turnstile-response"] || "";
    if (!token) {
      return false;
    }

    const formData = new URLSearchParams();
    formData.set("secret", TURNSTILE_SECRET_KEY);
    formData.set("response", token);
    formData.set("remoteip", req.ip || "");

    try {
      const verification = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: formData.toString()
      });
      const result = await verification.json();
      return !!result.success;
    } catch (_) {
      return false;
    }
  }

  return validateCaptcha(req, body.captcha_answer);
}

async function maybeSendEmail(userId, subject, text) {
  if (!smtpTransport) {
    return;
  }
  const user = getUserById.get(userId);
  if (!user || !user.email || !user.email_notifications) {
    return;
  }

  await smtpTransport.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: user.email,
    subject,
    text
  });
}

function drawScrapbookHeader(doc, me) {
  doc.rect(0, 0, doc.page.width, doc.page.height).fill("#FFF8EE");
  doc.save();
  doc.fillColor("#F9D7B5").circle(70, 75, 30).fill();
  doc.fillColor("#F7B799").circle(doc.page.width - 65, 80, 24).fill();
  doc.restore();

  doc.font("Helvetica-Bold").fillColor("#5B2D1E").fontSize(24);
  doc.text("Digital Slam Book", 50, 40);
  doc.font("Helvetica").fontSize(12).fillColor("#6A4A3C");
  doc.text(`Memory Export for ${me.name} (@${me.username})`, 50, 72);
  doc.text(`Generated: ${new Date().toLocaleString()}`, 50, 90);
}

function drawEntryCard(doc, entry, index, y) {
  const cardX = 50;
  const cardW = doc.page.width - 100;
  const cardH = 170;

  doc.save();
  doc.roundedRect(cardX, y, cardW, cardH, 12).fillAndStroke("#FFFFFF", "#E3C2A9");
  doc.restore();

  doc.font("Helvetica-Bold").fontSize(13).fillColor("#6A2F1C");
  const fromLabel = entry.is_anonymous ? "Anonymous" : safeText(entry.from_name || "Someone");
  doc.text(`Entry #${index + 1}  |  From: ${fromLabel}`, cardX + 16, y + 14);

  doc.font("Helvetica").fontSize(10).fillColor("#7D5948");
  doc.text(`Group: ${safeText(entry.group_name || "General")}`, cardX + 16, y + 34);
  doc.text(`Date: ${safeText(entry.created_at)}`, cardX + 220, y + 34);

  doc.font("Helvetica-Bold").fillColor("#5E3A2B");
  doc.text("First impression:", cardX + 16, y + 56);
  doc.font("Helvetica").fillColor("#3F2B23");
  doc.text(safeText(entry.first_impression), cardX + 125, y + 56, { width: cardW - 145 });

  doc.font("Helvetica-Bold").fillColor("#5E3A2B");
  doc.text("Best memory:", cardX + 16, y + 82);
  doc.font("Helvetica").fillColor("#3F2B23");
  doc.text(safeText(entry.best_memory), cardX + 125, y + 82, { width: cardW - 145, height: 34 });

  doc.font("Helvetica-Bold").fillColor("#5E3A2B");
  doc.text("One word:", cardX + 16, y + 124);
  doc.font("Helvetica").fillColor("#3F2B23");
  doc.text(safeText(entry.one_word), cardX + 125, y + 124);

  doc.font("Helvetica").fillColor("#3F2B23");
  doc.text(
    `Ratings - Fun ${toSafeInt(entry.fun_rating)}/5, Looks ${toSafeInt(entry.looks_rating)}/5, Kindness ${toSafeInt(entry.kindness_rating)}/5`,
    cardX + 16,
    y + 146,
    { width: cardW - 32 }
  );

  return cardH;
}

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.disable("x-powered-by");

if (process.env.TRUST_PROXY === "true") {
  app.set("trust proxy", 1);
}

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

app.use(express.urlencoded({ extended: true, limit: "200kb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(uploadDir));
app.use(
  session({
    secret: process.env.SESSION_SECRET || "slam-book-dev-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: IS_PROD,
      maxAge: 1000 * 60 * 60 * 24 * 14
    }
  })
);

app.use((req, res, next) => {
  res.locals.currentUser = req.session.user || null;
  next();
});

const getUserByUsername = db.prepare("SELECT * FROM users WHERE username = ?");
const getUserById = db.prepare("SELECT * FROM users WHERE id = ?");

const createUser = db.prepare(`
  INSERT INTO users (username, password_hash, name, email, bio, photo_url, email_notifications)
  VALUES (@username, @password_hash, @name, @email, @bio, @photo_url, @email_notifications)
`);

const createResponse = db.prepare(`
  INSERT INTO responses (
    target_user_id, from_user_id, from_name, is_anonymous,
    first_impression, best_memory, one_word, fun_rating, looks_rating, kindness_rating,
    status, group_id, is_flagged, moderation_note, submitter_fingerprint, media_path, media_type
  )
  VALUES (
    @target_user_id, @from_user_id, @from_name, @is_anonymous,
    @first_impression, @best_memory, @one_word, @fun_rating, @looks_rating, @kindness_rating,
    @status, @group_id, @is_flagged, @moderation_note, @submitter_fingerprint, @media_path, @media_type
  )
`);

const getRateLimitByKey = db.prepare(`
  SELECT * FROM rate_limits WHERE key = ?
`);

const upsertRateLimit = db.prepare(`
  INSERT INTO rate_limits (key, window_start, count)
  VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count
`);

const getExistingResponseByFromUser = db.prepare(`
  SELECT id FROM responses WHERE target_user_id = ? AND from_user_id = ? LIMIT 1
`);

const getExistingResponseByFingerprint = db.prepare(`
  SELECT id FROM responses WHERE target_user_id = ? AND submitter_fingerprint = ? LIMIT 1
`);

const getSubmissionsMadeByUser = db.prepare(`
  SELECT id, kindness_rating, created_at
  FROM responses
  WHERE from_user_id = ?
  ORDER BY created_at DESC
`);

const getResponsesForUser = db.prepare(`
  SELECT r.*, u.username AS from_username, u.name AS from_user_name, g.name AS group_name,
  (
    SELECT COUNT(*) FROM reports rp WHERE rp.response_id = r.id
  ) AS report_count
  FROM responses r
  LEFT JOIN users u ON r.from_user_id = u.id
  LEFT JOIN groups_data g ON r.group_id = g.id
  WHERE r.target_user_id = ?
  ORDER BY r.is_favorite DESC, r.created_at DESC
`);

const getPendingCountForUser = db.prepare(`
  SELECT COUNT(*) AS total FROM responses WHERE target_user_id = ? AND status = 'pending'
`);

const getGroupsForUser = db.prepare(`
  SELECT g.*, (
    SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id
  ) AS member_count
  FROM groups_data g
  INNER JOIN group_members gm ON gm.group_id = g.id
  WHERE gm.user_id = ?
  ORDER BY g.created_at DESC
`);

const createGroup = db.prepare(`
  INSERT INTO groups_data (name, invite_code, owner_user_id)
  VALUES (@name, @invite_code, @owner_user_id)
`);

const addGroupMember = db.prepare(`
  INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)
`);

const getGroupByInviteCode = db.prepare(`
  SELECT * FROM groups_data WHERE invite_code = ?
`);

const getGroupByIdForUser = db.prepare(`
  SELECT g.*
  FROM groups_data g
  INNER JOIN group_members gm ON gm.group_id = g.id
  WHERE g.id = ? AND gm.user_id = ?
`);

const updateFavorite = db.prepare(`
  UPDATE responses SET is_favorite = ? WHERE id = ? AND target_user_id = ?
`);

const getApprovedForExport = db.prepare(`
  SELECT r.*, g.name AS group_name
  FROM responses r
  LEFT JOIN groups_data g ON r.group_id = g.id
  WHERE r.target_user_id = ? AND r.status = 'approved'
  ORDER BY r.created_at DESC
`);

const updateSettings = db.prepare(`
  UPDATE users
  SET allow_anonymous = @allow_anonymous,
      require_approval = @require_approval,
      is_public_form = @is_public_form,
      email_notifications = @email_notifications,
      email = @email,
      bio = @bio,
      photo_url = @photo_url,
      name = @name
  WHERE id = @id
`);

const moderateResponse = db.prepare(`
  UPDATE responses SET status = ? WHERE id = ? AND target_user_id = ?
`);

const getResponseByIdForOwner = db.prepare(`
  SELECT r.*, u.name AS target_name
  FROM responses r
  INNER JOIN users u ON u.id = r.target_user_id
  WHERE r.id = ? AND r.target_user_id = ?
`);

const createNotification = db.prepare(`
  INSERT INTO notifications (user_id, type, title, body, link_url, is_read)
  VALUES (@user_id, @type, @title, @body, @link_url, @is_read)
`);

const getNotificationsForUser = db.prepare(`
  SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?
`);

const getUnreadNotificationsCount = db.prepare(`
  SELECT COUNT(*) AS total FROM notifications WHERE user_id = ? AND is_read = 0
`);

const markNotificationRead = db.prepare(`
  UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?
`);

const markAllNotificationsRead = db.prepare(`
  UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0
`);

const createReport = db.prepare(`
  INSERT INTO reports (response_id, reporter_user_id, target_user_id, reason, notes, status)
  VALUES (@response_id, @reporter_user_id, @target_user_id, @reason, @notes, 'open')
`);

const getReportByResponseAndReporter = db.prepare(`
  SELECT id FROM reports WHERE response_id = ? AND reporter_user_id = ?
`);

const forceFlagResponse = db.prepare(`
  UPDATE responses
  SET status = 'flagged',
      is_flagged = 1,
      moderation_note = CASE
        WHEN moderation_note IS NULL OR moderation_note = '' THEN ?
        ELSE moderation_note || ' | ' || ?
      END
  WHERE id = ? AND target_user_id = ?
`);

const resetSubmitterSlot = db.prepare(`
  UPDATE responses
  SET from_user_id = NULL,
      submitter_fingerprint = '',
      moderation_note = CASE
        WHEN moderation_note IS NULL OR moderation_note = '' THEN 'Owner reset submitter slot.'
        ELSE moderation_note || ' | Owner reset submitter slot.'
      END
  WHERE id = ? AND target_user_id = ?
`);

const getReportsForOwner = db.prepare(`
  SELECT rp.*, r.first_impression, r.best_memory, r.one_word, r.created_at AS response_created_at,
         u.name AS reporter_name
  FROM reports rp
  INNER JOIN responses r ON r.id = rp.response_id
  LEFT JOIN users u ON u.id = rp.reporter_user_id
  WHERE rp.target_user_id = ?
  ORDER BY rp.created_at DESC
`);

const getOpenReportsCount = db.prepare(`
  SELECT COUNT(*) AS total FROM reports WHERE target_user_id = ? AND status = 'open'
`);

const getReportByIdForOwner = db.prepare(`
  SELECT rp.*, r.id AS response_id
  FROM reports rp
  INNER JOIN responses r ON r.id = rp.response_id
  WHERE rp.id = ? AND rp.target_user_id = ?
`);

const resolveReportStatus = db.prepare(`
  UPDATE reports SET status = ? WHERE id = ? AND target_user_id = ?
`);

const setResponseFromReport = db.prepare(`
  UPDATE responses
  SET status = ?,
      is_flagged = ?,
      moderation_note = CASE
        WHEN moderation_note IS NULL OR moderation_note = '' THEN ?
        ELSE moderation_note || ' | ' || ?
      END
  WHERE id = ? AND target_user_id = ?
`);

function ensureAuth(req, res, next) {
  if (!req.session.user) {
    return res.redirect("/login");
  }
  next();
}

app.get("/", (req, res) => {
  if (req.session.user) {
    return res.redirect("/dashboard");
  }
  res.render("index", { error: null });
});

app.get("/signup", (req, res) => {
  res.render("signup", { error: null });
});

app.post("/signup", async (req, res) => {
  const signupLimiterKey = `signup:${req.ip || "ip"}`;
  if (isRateLimited(signupLimiterKey, 10, 10 * 60 * 1000)) {
    return res.render("signup", { error: "Too many signup attempts. Please try again later." });
  }

  const username = String(req.body.username || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();

  if (!username || !password || !name) {
    return res.render("signup", { error: "All fields are required." });
  }

  if (!isValidUsername(username)) {
    return res.render("signup", { error: "Username must be 3-24 chars (a-z, 0-9, underscore)." });
  }

  if (password.length < 6 || password.length > 72) {
    return res.render("signup", { error: "Password must be 6-72 characters." });
  }

  if (name.length < 2 || name.length > 60) {
    return res.render("signup", { error: "Name must be between 2 and 60 characters." });
  }

  if (email.length > 254 || !isValidEmail(email)) {
    return res.render("signup", { error: "Please enter a valid email address." });
  }

  const existing = getUserByUsername.get(username);
  if (existing) {
    return res.render("signup", { error: "Username already exists." });
  }

  const password_hash = await bcrypt.hash(password, 10);
  createUser.run({
    username,
    password_hash,
    name,
    email,
    bio: "",
    photo_url: "",
    email_notifications: 0
  });

  const user = getUserByUsername.get(username);
  req.session.user = {
    id: user.id,
    username: user.username,
    name: user.name
  };

  res.redirect("/dashboard");
});

app.get("/login", (req, res) => {
  res.render("login", { error: null });
});

app.post("/login", async (req, res) => {
  const loginLimiterKey = `login:${req.ip || "ip"}`;
  if (isRateLimited(loginLimiterKey, 15, 10 * 60 * 1000)) {
    return res.render("login", { error: "Too many login attempts. Please try again later." });
  }

  const { username, password } = req.body;
  const user = getUserByUsername.get((username || "").trim().toLowerCase());

  if (!user) {
    return res.render("login", { error: "Invalid credentials." });
  }

  const valid = await bcrypt.compare(password || "", user.password_hash);
  if (!valid) {
    return res.render("login", { error: "Invalid credentials." });
  }

  req.session.user = {
    id: user.id,
    username: user.username,
    name: user.name
  };

  res.redirect("/dashboard");
});

app.post("/logout", (req, res) => {
  req.session.destroy(() => {
    res.redirect("/");
  });
});

app.get("/dashboard", ensureAuth, async (req, res) => {
  const user = getUserById.get(req.session.user.id);
  const allResponses = getResponsesForUser.all(req.session.user.id);
  const mySubmissions = getSubmissionsMadeByUser.all(req.session.user.id);
  const groups = getGroupsForUser.all(req.session.user.id);
  const pendingCount = getPendingCountForUser.get(req.session.user.id).total;
  const openReportsCount = getOpenReportsCount.get(req.session.user.id).total;
  const unreadNotifications = getUnreadNotificationsCount.get(req.session.user.id).total;
  const recentNotifications = getNotificationsForUser.all(req.session.user.id, 5);
  const formUrl = `${req.protocol}://${req.get("host")}/u/${user.username}`;
  const qrDataUrl = await QRCode.toDataURL(formUrl);

  const statusFilter = (req.query.status || "all").toString();
  const groupFilter = (req.query.group || "all").toString();
  const searchFilter = (req.query.search || "").toString().trim().toLowerCase();
  const favoriteOnly = req.query.favorite === "1";

  const filteredResponses = allResponses.filter((r) => {
    if (statusFilter !== "all" && r.status !== statusFilter) {
      return false;
    }
    if (groupFilter !== "all" && String(r.group_id || "") !== groupFilter) {
      return false;
    }
    if (favoriteOnly && !r.is_favorite) {
      return false;
    }
    if (searchFilter) {
      const fromLabel = r.is_anonymous ? "anonymous" : (r.from_name || r.from_user_name || "someone");
      const haystack = `${fromLabel} ${r.first_impression} ${r.best_memory} ${r.one_word} ${r.group_name || "general"}`.toLowerCase();
      if (!haystack.includes(searchFilter)) {
        return false;
      }
    }
    return true;
  });

  const stats = {
    total: allResponses.length,
    approved: allResponses.filter((r) => r.status === "approved").length,
    pending: allResponses.filter((r) => r.status === "pending").length,
    flagged: allResponses.filter((r) => r.status === "flagged").length,
    favorites: allResponses.filter((r) => r.is_favorite).length,
    avgFun: 0,
    avgLooks: 0,
    avgKindness: 0
  };

  if (allResponses.length) {
    const totals = allResponses.reduce(
      (acc, r) => {
        acc.fun += toSafeInt(r.fun_rating);
        acc.looks += toSafeInt(r.looks_rating);
        acc.kindness += toSafeInt(r.kindness_rating);
        return acc;
      },
      { fun: 0, looks: 0, kindness: 0 }
    );
    stats.avgFun = (totals.fun / allResponses.length).toFixed(1);
    stats.avgLooks = (totals.looks / allResponses.length).toFixed(1);
    stats.avgKindness = (totals.kindness / allResponses.length).toFixed(1);
  }

  const wordCount = {};
  allResponses.forEach((r) => {
    const key = (r.one_word || "").trim().toLowerCase();
    if (!key) {
      return;
    }
    wordCount[key] = (wordCount[key] || 0) + 1;
  });
  const topWords = Object.entries(wordCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([word]) => word);
  const aiInsights = buildAiInsights(allResponses);
  const gamification = computeGamification(mySubmissions);

  res.render("dashboard", {
    user,
    responses: filteredResponses,
    responseCountAll: allResponses.length,
    groups,
    pendingCount,
    openReportsCount,
    unreadNotifications,
    recentNotifications,
    stats,
    topWords,
    aiInsights,
    gamification,
    filters: {
      status: statusFilter,
      group: groupFilter,
      search: req.query.search || "",
      favorite: favoriteOnly ? "1" : "0"
    },
    formUrl,
    qrDataUrl,
    message: null
  });
});

app.get("/api/smart-prompts", ensureAuth, (req, res) => {
  const relationship = (req.query.relationship || "friend").toString();
  const groupCode = (req.query.groupCode || "").toString().trim().toUpperCase();
  let groupName = "";
  if (groupCode) {
    const group = getGroupByInviteCode.get(groupCode);
    if (group) {
      groupName = group.name;
    }
  }

  const prompts = buildSmartPrompts(relationship, groupName);
  res.json({
    ok: true,
    prompts,
    relationship,
    groupName
  });
});

app.get("/api/insights/me", ensureAuth, (req, res) => {
  const allResponses = getResponsesForUser.all(req.session.user.id);
  const insights = buildAiInsights(allResponses);
  res.json({
    ok: true,
    insights,
    generatedAt: new Date().toISOString()
  });
});

app.get("/notifications", ensureAuth, (req, res) => {
  const notifications = getNotificationsForUser.all(req.session.user.id, 200);
  const unreadNotifications = getUnreadNotificationsCount.get(req.session.user.id).total;
  res.render("notifications", {
    notifications,
    unreadNotifications
  });
});

app.post("/notifications/:id/read", ensureAuth, (req, res) => {
  markNotificationRead.run(Number(req.params.id), req.session.user.id);
  const redirectTo = (req.body.redirect_to || "/notifications").toString();
  res.redirect(redirectTo.startsWith("/") ? redirectTo : "/notifications");
});

app.post("/notifications/read-all", ensureAuth, (req, res) => {
  markAllNotificationsRead.run(req.session.user.id);
  const redirectTo = (req.body.redirect_to || "/notifications").toString();
  res.redirect(redirectTo.startsWith("/") ? redirectTo : "/notifications");
});

app.get("/reports", ensureAuth, (req, res) => {
  const reports = getReportsForOwner.all(req.session.user.id);
  const openReportsCount = getOpenReportsCount.get(req.session.user.id).total;
  res.render("reports", {
    reports,
    openReportsCount
  });
});

app.post("/reports/:id/resolve", ensureAuth, (req, res) => {
  const reportId = Number(req.params.id);
  const action = (req.body.action || "dismiss").toString();
  const report = getReportByIdForOwner.get(reportId, req.session.user.id);
  if (!report) {
    return res.redirect("/reports");
  }

  if (action === "approve") {
    const note = "Report resolved: entry approved by owner.";
    setResponseFromReport.run("approved", 0, note, note, report.response_id, req.session.user.id);
    resolveReportStatus.run("resolved-approved", reportId, req.session.user.id);
  } else if (action === "reject") {
    const note = "Report resolved: entry rejected by owner.";
    setResponseFromReport.run("rejected", 1, note, note, report.response_id, req.session.user.id);
    resolveReportStatus.run("resolved-rejected", reportId, req.session.user.id);
  } else {
    resolveReportStatus.run("dismissed", reportId, req.session.user.id);
  }

  createNotification.run({
    user_id: req.session.user.id,
    type: "report_resolved",
    title: "Report resolved",
    body: `You resolved report #${reportId} with action: ${action}.`,
    link_url: "/reports",
    is_read: 0
  });

  maybeSendEmail(
    req.session.user.id,
    "Report resolved",
    `You resolved report #${reportId} with action: ${action}.`
  ).catch(() => undefined);

  res.redirect("/reports");
});

app.get("/timeline", ensureAuth, (req, res) => {
  const me = getUserById.get(req.session.user.id);
  const rows = getApprovedForExport.all(req.session.user.id).slice().reverse();

  res.render("timeline", {
    me,
    rows
  });
});

app.post("/groups/create", ensureAuth, (req, res) => {
  const name = (req.body.name || "").trim().slice(0, 60);
  if (!name) {
    return res.redirect("/dashboard");
  }

  let invite_code = makeInviteCode();
  let attempts = 0;
  while (getGroupByInviteCode.get(invite_code) && attempts < 5) {
    invite_code = makeInviteCode();
    attempts += 1;
  }

  const created = createGroup.run({
    name,
    invite_code,
    owner_user_id: req.session.user.id
  });

  addGroupMember.run(created.lastInsertRowid, req.session.user.id);
  createNotification.run({
    user_id: req.session.user.id,
    type: "group_created",
    title: "Group created",
    body: `You created ${name}. Invite code: ${invite_code}`,
    link_url: "/dashboard",
    is_read: 0
  });
  res.redirect("/dashboard");
});

app.post("/groups/join", ensureAuth, (req, res) => {
  const inviteCode = (req.body.invite_code || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(inviteCode)) {
    return res.redirect("/dashboard");
  }

  const group = getGroupByInviteCode.get(inviteCode);
  if (!group) {
    return res.redirect("/dashboard");
  }

  addGroupMember.run(group.id, req.session.user.id);
  createNotification.run({
    user_id: req.session.user.id,
    type: "group_joined",
    title: "Joined group",
    body: `You joined ${group.name}.`,
    link_url: "/dashboard",
    is_read: 0
  });

  if (group.owner_user_id !== req.session.user.id) {
    const joinedBy = getUserById.get(req.session.user.id);
    createNotification.run({
      user_id: group.owner_user_id,
      type: "group_member_joined",
      title: "New group member",
      body: `${joinedBy.name} joined ${group.name}.`,
      link_url: "/dashboard",
      is_read: 0
    });
  }
  res.redirect("/dashboard");
});

app.post("/settings", ensureAuth, (req, res) => {
  const user = getUserById.get(req.session.user.id);
  const name = (req.body.name || user.name).trim().slice(0, 60);
  const email = (req.body.email || "").trim().toLowerCase();
  const bio = (req.body.bio || "").trim().slice(0, 500);
  const photoUrl = (req.body.photo_url || "").trim().slice(0, 500);

  if (!name || name.length < 2 || !isValidEmail(email)) {
    return res.redirect("/dashboard");
  }

  updateSettings.run({
    id: user.id,
    allow_anonymous: req.body.allow_anonymous ? 1 : 0,
    require_approval: req.body.require_approval ? 1 : 0,
    is_public_form: req.body.is_public_form ? 1 : 0,
    email_notifications: req.body.email_notifications ? 1 : 0,
    email,
    bio,
    photo_url: photoUrl,
    name
  });

  req.session.user.name = name;
  res.redirect("/dashboard");
});

app.post("/responses/:id/moderate", ensureAuth, (req, res) => {
  const action = req.body.action === "approve" ? "approved" : "rejected";
  const response = getResponseByIdForOwner.get(Number(req.params.id), req.session.user.id);
  moderateResponse.run(action, Number(req.params.id), req.session.user.id);

  if (response && response.from_user_id) {
    const title = action === "approved" ? "Your slam was approved" : "Your slam was rejected";
    const body = action === "approved"
      ? `Your slam entry for ${response.target_name} is now visible.`
      : `Your slam entry for ${response.target_name} was not approved.`;
    createNotification.run({
      user_id: response.from_user_id,
      type: "slam_moderation",
      title,
      body,
      link_url: `/u/${req.session.user.username}`,
      is_read: 0
    });
  }
  res.redirect("/dashboard");
});

app.post("/responses/:id/favorite", ensureAuth, (req, res) => {
  const favorite = req.body.favorite === "1" ? 1 : 0;
  updateFavorite.run(favorite, Number(req.params.id), req.session.user.id);
  res.redirect("/dashboard");
});

app.post("/responses/:id/report", ensureAuth, (req, res) => {
  const responseId = Number(req.params.id);
  const reason = (req.body.reason || "other").toString().slice(0, 40);
  const notes = (req.body.notes || "").toString().slice(0, 280);

  const existing = getReportByResponseAndReporter.get(responseId, req.session.user.id);
  if (!existing) {
    createReport.run({
      response_id: responseId,
      reporter_user_id: req.session.user.id,
      target_user_id: req.session.user.id,
      reason,
      notes
    });
  }

  const note = `Manual report: ${reason}${notes ? ` (${notes})` : ""}`;
  forceFlagResponse.run(note, note, responseId, req.session.user.id);

  createNotification.run({
    user_id: req.session.user.id,
    type: "abuse_report",
    title: "Entry reported",
    body: "The entry is flagged and moved to moderation status.",
    link_url: "/reports",
    is_read: 0
  });

  res.redirect("/dashboard");
});

app.post("/responses/:id/reset-slot", ensureAuth, (req, res) => {
  resetSubmitterSlot.run(Number(req.params.id), req.session.user.id);
  createNotification.run({
    user_id: req.session.user.id,
    type: "reset_submitter_slot",
    title: "Submitter slot reset",
    body: "You reset one response slot. The same user/device can submit again.",
    link_url: "/dashboard",
    is_read: 0
  });
  res.redirect("/dashboard");
});

app.get("/export/txt", ensureAuth, (req, res) => {
  const rows = getApprovedForExport.all(req.session.user.id);
  const me = getUserById.get(req.session.user.id);
  const lines = [];
  lines.push(`Digital Slam Book Export for ${me.name} (@${me.username})`);
  lines.push(`Generated at: ${new Date().toISOString()}`);
  lines.push("");

  rows.forEach((r, index) => {
    lines.push(`Entry #${index + 1}`);
    lines.push(`From: ${r.is_anonymous ? "Anonymous" : (r.from_name || "Someone")}`);
    lines.push(`Group: ${r.group_name || "General"}`);
    lines.push(`Date: ${r.created_at}`);
    lines.push(`First impression: ${r.first_impression}`);
    lines.push(`Best memory: ${r.best_memory}`);
    lines.push(`One word: ${r.one_word}`);
    lines.push(`Ratings: Fun ${r.fun_rating}/5, Looks ${r.looks_rating}/5, Kindness ${r.kindness_rating}/5`);
    lines.push("");
  });

  const filename = `slam-book-${me.username}.txt`;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename=\"${filename}\"`);
  res.send(lines.join("\n"));
});

app.get("/export/pdf", ensureAuth, (req, res) => {
  const rows = getApprovedForExport.all(req.session.user.id);
  const me = getUserById.get(req.session.user.id);
  const filename = `slam-book-${me.username}.pdf`;

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename=\"${filename}\"`);

  const doc = new PDFDocument({ size: "A4", margin: 40 });
  doc.pipe(res);

  drawScrapbookHeader(doc, me);

  if (!rows.length) {
    doc.font("Helvetica-Bold").fontSize(14).fillColor("#6A2F1C");
    doc.text("No approved entries yet.", 50, 150);
    doc.font("Helvetica").fontSize(11).fillColor("#6A4A3C");
    doc.text("Approve entries to export your scrapbook memory pages.", 50, 172);
    doc.end();
    return;
  }

  let y = 130;
  rows.forEach((entry, index) => {
    const cardHeight = 170;
    if (y + cardHeight > doc.page.height - 40) {
      doc.addPage({ size: "A4", margin: 40 });
      doc.rect(0, 0, doc.page.width, doc.page.height).fill("#FFF8EE");
      y = 40;
    }

    drawEntryCard(doc, entry, index, y);
    y += 184;
  });

  doc.end();
});

app.get("/u/:username", (req, res) => {
  const user = getUserByUsername.get((req.params.username || "").toLowerCase());
  if (!user) {
    return res.status(404).render("not-found");
  }

  if (!user.is_public_form) {
    return res.status(403).send("This slam form is private.");
  }

  const captchaQuestion = issueCaptcha(req);
  const promptHints = buildSmartPrompts("friend", "");

  res.render("slam-form", {
    targetUser: user,
    error: null,
    success: null,
    captchaQuestion,
    captchaMode: CAPTCHA_MODE,
    turnstileSiteKey: TURNSTILE_SITE_KEY,
    promptHints
  });
});

app.post("/u/:username/submit", upload.single("media_file"), async (req, res) => {
  const user = getUserByUsername.get((req.params.username || "").toLowerCase());
  if (!user) {
    return res.status(404).render("not-found");
  }

  const promptHints = buildSmartPrompts("friend", "");
  const renderSlamForm = ({ error = null, success = null } = {}) =>
    res.render("slam-form", {
      targetUser: user,
      error,
      success,
      captchaQuestion: issueCaptcha(req),
      captchaMode: CAPTCHA_MODE,
      turnstileSiteKey: TURNSTILE_SITE_KEY,
      promptHints
    });

  const form = req.body || {};
  const {
    from_name,
    is_anonymous,
    group_code,
    first_impression,
    best_memory,
    one_word,
    fun_rating,
    looks_rating,
    kindness_rating
    ,
    captcha_answer
  } = form;

  const normalizedFromName = String(from_name || "").trim().slice(0, 60);
  const normalizedFirstImpression = String(first_impression || "").trim();
  const normalizedBestMemory = String(best_memory || "").trim();
  const normalizedOneWord = String(one_word || "").trim();
  const normalizedGroupCode = (group_code || "").trim().toUpperCase();
  const parsedFunRating = parseRating(fun_rating);
  const parsedLooksRating = parseRating(looks_rating);
  const parsedKindnessRating = parseRating(kindness_rating);

  const submitLimiterKey = `submit:${user.id}:${req.ip || "ip"}`;
  if (isRateLimited(submitLimiterKey, 8, 10 * 60 * 1000)) {
    return renderSlamForm({ error: "Too many submissions from this network. Please wait and try again." });
  }

  if (
    !normalizedFirstImpression ||
    !normalizedBestMemory ||
    !normalizedOneWord ||
    parsedFunRating === null ||
    parsedLooksRating === null ||
    parsedKindnessRating === null
  ) {
    return renderSlamForm({ error: "Please answer all required questions." });
  }

  if (
    normalizedFirstImpression.length > 300 ||
    normalizedBestMemory.length > 1000 ||
    normalizedOneWord.length > 40 ||
    normalizedFromName.length > 60
  ) {
    return renderSlamForm({ error: "Please keep your answers concise (within character limits)." });
  }

  const captchaValid = await validateCaptchaForRequest(req);
  if (!captchaValid) {
    return renderSlamForm({ error: "CAPTCHA verification failed. Please solve it again." });
  }

  const anonymous = is_anonymous === "on";
  if (anonymous && !user.allow_anonymous) {
    return renderSlamForm({ error: "Anonymous responses are disabled for this user." });
  }

  const submitterFingerprint = getSubmitterFingerprint(req);
  if (req.session.user && !anonymous) {
    const alreadySubmittedByUser = getExistingResponseByFromUser.get(user.id, req.session.user.id);
    if (alreadySubmittedByUser) {
      return renderSlamForm({ error: "You have already submitted a slam for this user." });
    }
  } else {
    const alreadySubmittedByDevice = getExistingResponseByFingerprint.get(user.id, submitterFingerprint);
    if (alreadySubmittedByDevice) {
      return renderSlamForm({ error: "This device has already submitted a slam for this user." });
    }
  }

  const mediaPath = req.file ? `/uploads/${path.basename(req.file.path)}` : "";
  const mediaType = req.file ? req.file.mimetype : "";

  let selectedGroupId = null;
  if (normalizedGroupCode) {
    const group = getGroupByInviteCode.get(normalizedGroupCode);
    if (group) {
      const ownerMembership = getGroupByIdForUser.get(group.id, user.id);
      if (ownerMembership) {
        selectedGroupId = group.id;
      }
    }
  }

  const matchedBlockedWords = detectBlockedWords([
    normalizedFirstImpression,
    normalizedBestMemory,
    normalizedOneWord,
    normalizedFromName
  ]);
  const autoFlagged = matchedBlockedWords.length > 0;
  const moderationNote = autoFlagged
    ? `Auto-flagged for blocked words: ${matchedBlockedWords.join(", ")}`
    : "";

  createResponse.run({
    target_user_id: user.id,
    from_user_id: req.session.user ? req.session.user.id : null,
    from_name: anonymous ? null : normalizedFromName || null,
    is_anonymous: anonymous ? 1 : 0,
    first_impression: normalizedFirstImpression,
    best_memory: normalizedBestMemory,
    one_word: normalizedOneWord,
    fun_rating: parsedFunRating,
    looks_rating: parsedLooksRating,
    kindness_rating: parsedKindnessRating,
    status: autoFlagged ? "flagged" : (user.require_approval ? "pending" : "approved"),
    group_id: selectedGroupId,
    is_flagged: autoFlagged ? 1 : 0,
    moderation_note: moderationNote,
    submitter_fingerprint: submitterFingerprint,
    media_path: mediaPath,
    media_type: mediaType
  });

  const submittedByName = anonymous
    ? "Someone (anonymous)"
    : (normalizedFromName || (req.session.user ? req.session.user.name : "Someone"));
  createNotification.run({
    user_id: user.id,
    type: "new_slam",
    title: autoFlagged ? "New slam flagged for moderation" : "New slam entry received",
    body: autoFlagged
      ? `${submittedByName} submitted an entry that was automatically flagged.`
      : `${submittedByName} submitted a slam for you.${user.require_approval ? " It is waiting for approval." : ""}`,
    link_url: "/dashboard",
    is_read: 0
  });

  await maybeSendEmail(
    user.id,
    autoFlagged ? "New flagged slam entry" : "New slam entry received",
    autoFlagged
      ? `${submittedByName} submitted an entry that was auto-flagged for moderation.`
      : `${submittedByName} submitted a slam entry for you.`
  );

  return renderSlamForm({
    success: autoFlagged
      ? "Slam submitted. It was automatically flagged for moderation review."
      : "Slam submitted successfully."
  });
});

app.use((err, req, res, next) => {
  if (!err) {
    return next();
  }

  if (req.path.startsWith("/u/") && req.path.endsWith("/submit")) {
    const username = (req.params.username || "").toLowerCase();
    const targetUser = getUserByUsername.get(username);
    if (targetUser) {
      const uploadError = err.code === "LIMIT_FILE_SIZE"
        ? "File is too large. Maximum size is 8MB."
        : "Could not process media upload. Please use a supported file type.";
      return res.status(400).render("slam-form", {
        targetUser,
        error: uploadError,
        success: null,
        captchaQuestion: issueCaptcha(req),
        captchaMode: CAPTCHA_MODE,
        turnstileSiteKey: TURNSTILE_SITE_KEY,
        promptHints: buildSmartPrompts("friend", "")
      });
    }
  }

  console.error(err);
  return res.status(500).send("Something went wrong. Please try again.");
});

app.use((req, res) => {
  res.status(404).render("not-found");
});

if (require.main === module) {
  const server = app.listen(PORT, () => {
    console.log(`Digital Slam Book running at http://localhost:${PORT}`);
  });

  server.on("error", (err) => {
    if (err && err.code === "EADDRINUSE") {
      console.error(`Port ${PORT} is already in use. Stop the other process or set a different PORT in .env.`);
      process.exit(1);
    }
    throw err;
  });
}

module.exports = app;
