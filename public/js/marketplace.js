import { createClient } from "https://esm.sh/@supabase/supabase-js@2.58.0";

const $ = (id) => document.getElementById(id);
const state = { supabase: null, user: null, profile: null, role: "member", category: "All", listings: [] };

const escapeHtml = (value = "") => String(value).replace(/[&<>"']/g, (ch) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[ch]));

function message(node, text, isError = false) {
  if (!node) return;
  node.textContent = text;
  node.classList.toggle("errorText", isError);
}
function openModal(id) { $(id)?.classList.add("open"); }
function closeModal(id) { $(id)?.classList.remove("open"); }

async function boot() {
  try {
    const response = await fetch("/api/config", { headers: { Accept: "application/json" }, cache: "no-store" });
    const config = await response.json();
    if (!response.ok) throw new Error(config.error || "Backend configuration is missing.");
    state.supabase = createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    const { data: { session } } = await state.supabase.auth.getSession();
    await updateSession(session?.user ?? null);
    state.supabase.auth.onAuthStateChange((_event, sessionNow) => {
      queueMicrotask(() => updateSession(sessionNow?.user ?? null));
    });
    await loadListings();
  } catch (error) {
    message($("backendStatus"), error.message || "Backend unavailable.", true);
    $("authButtons")?.classList.add("hidden");
    $("accountPanel")?.classList.remove("hidden");
    $("accountPanel").querySelector(".accountContent").innerHTML =
      '<div class="emptyState"><h3>Backend setup required</h3><p>KRUSHYSTORE is ready for Supabase, but the project URL and publishable key still need to be added to the hosting environment.</p></div>';
  }
}

async function updateSession(user) {
  state.user = user;
  state.profile = null;
  state.role = "member";
  if (user && state.supabase) {
    const [profileResult, roleResult] = await Promise.all([
      state.supabase.from("profiles").select("username, avatar_url").eq("id", user.id).maybeSingle(),
      state.supabase.from("user_roles").select("role").eq("user_id", user.id).maybeSingle()
    ]);
    state.profile = profileResult.data;
    state.role = roleResult.data?.role || "member";
  }
  $("authButtons")?.classList.toggle("hidden", !state.supabase);
  $("signInOpen")?.classList.toggle("hidden", !!user);
  $("signUpOpen")?.classList.toggle("hidden", !!user);
  $("signOutButton")?.classList.toggle("hidden", !user);
  $("accountPanel")?.classList.toggle("hidden", !user);
  if ($("accountGreeting")) $("accountGreeting").textContent = user
    ? "Signed in as " + (state.profile?.username || user.email)
    : "Sign in to manage your seller account.";
  $("sellerTools")?.classList.toggle("hidden", !user);
  $("adminTools")?.classList.toggle("hidden", state.role !== "admin");
  if (user) {
    await loadMyListings();
    if (state.role === "admin") await loadModerationQueue();
  }
}

async function loadListings() {
  if (!state.supabase) return;
  const { data, error } = await state.supabase
    .from("listings")
    .select("id,title,description,price_cad,category,platform,access_type,cosmetic_count,screenshot_urls,created_at,seller_id,profiles(username,avatar_url)")
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(60);
  if (error) {
    console.error("Public listings:", error);
    return;
  }
  state.listings = data || [];
  renderListings();
}

function renderListings() {
  const query = ($("listingSearch")?.value || "").trim().toLowerCase();
  const filtered = state.listings.filter((listing) => {
    const matchesCategory = state.category === "All" || listing.category === state.category;
    const haystack = [listing.title, listing.description, listing.platform, listing.category].join(" ").toLowerCase();
    return matchesCategory && (!query || haystack.includes(query));
  });
  $("resultCount").textContent = filtered.length + (filtered.length === 1 ? " listing" : " listings");
  const container = $("listingResults");
  if (!container) return;
  if (!filtered.length) {
    container.innerHTML = '<div class="emptyState"><div class="emptyIcon">⌕</div><h3>No approved listings found</h3><p>Try another category or search term. Seller listings appear here after an administrator approves them.</p></div>';
    return;
  }
  container.innerHTML = filtered.map((item) => {
    const image = item.screenshot_urls?.[0];
    const seller = item.profiles?.username || "Seller";
    return '<article class="listingCard">' +
      '<div class="listingThumb">' + (image ? '<img loading="lazy" src="' + escapeHtml(image) + '" alt="Listing screenshot">' : '<span>✦</span>') + '</div>' +
      '<div class="listingBody"><div class="listingMeta"><span>' + escapeHtml(item.category) + '</span><span>' + escapeHtml(item.platform) + '</span></div>' +
      '<h3>' + escapeHtml(item.title) + '</h3><p>' + escapeHtml((item.description || "").slice(0, 115)) + '</p>' +
      '<div class="listingFoot"><span class="listingPrice">$' + Number(item.price_cad).toFixed(2) + ' CAD</span><span>by ' + escapeHtml(seller) + '</span></div>' +
      '<button class="secondary listingReport" type="button" data-report="' + item.id + '">Report listing</button></div></article>';
  }).join("");
  container.querySelectorAll("[data-report]").forEach((button) => button.addEventListener("click", () => reportListing(button.dataset.report)));
}

function setCategory(category) {
  state.category = category;
  document.querySelectorAll("[data-cat]").forEach((button) => button.classList.toggle("active", button.dataset.cat === category));
  document.querySelectorAll("[data-filter]").forEach((button) => button.classList.toggle("active", button.dataset.filter === category));
  renderListings();
}

async function loadMyListings() {
  const container = $("myListings");
  if (!container || !state.user) return;
  const { data, error } = await state.supabase.from("listings")
    .select("id,title,price_cad,status,category,created_at")
    .eq("seller_id", state.user.id).order("created_at", { ascending: false }).limit(30);
  if (error) {
    container.textContent = "Could not load your listings.";
    return;
  }
  if (!data?.length) {
    container.innerHTML = '<p class="mutedText">You have not submitted any listings yet.</p>';
    return;
  }
  container.innerHTML = data.map((item) =>
    '<div class="sellerRow"><div><b>' + escapeHtml(item.title) + '</b><small>' + escapeHtml(item.category) + ' · $' + Number(item.price_cad).toFixed(2) + ' CAD</small></div><span class="statusPill status-' + escapeHtml(item.status) + '">' + escapeHtml(item.status) + '</span></div>'
  ).join("");
}

async function loadModerationQueue() {
  if (state.role !== "admin") return;
  const container = $("moderationQueue");
  const { data, error } = await state.supabase.functions.invoke("admin-listings", { method: "GET" });
  if (error || !data?.listings) {
    container.innerHTML = '<p class="mutedText">Admin API is not deployed yet. Deploy supabase/functions/admin-listings to enable this panel.</p>';
    return;
  }

  container.innerHTML = data.listings.length ? data.listings.map((item) =>
    '<div class="moderationRow"><div><b>' + escapeHtml(item.title) + '</b><small>' +
    escapeHtml(item.category) + ' · $' + Number(item.price_cad).toFixed(2) +
    ' CAD</small></div><div class="moderationActions"><button class="primary" data-approve="' +
    item.id + '">Approve</button><button class="secondary" data-reject="' +
    item.id + '">Reject</button></div></div>'
  ).join("") : '<p class="mutedText">The moderation queue is clear.</p>';
  container.querySelectorAll("[data-approve]").forEach((button) =>
    button.addEventListener("click", () => moderate(button.dataset.approve, "approved")));
  container.querySelectorAll("[data-reject]").forEach((button) =>
    button.addEventListener("click", () => moderate(button.dataset.reject, "rejected")));

  const reports = $("reportsQueue");
  reports.innerHTML = data.reports?.length ? data.reports.map((item) =>
    '<div class="moderationRow"><div><b>' + escapeHtml(item.listings?.title || "Listing report") +
    '</b><small>' + escapeHtml(item.reason) +
    '</small></div><div class="moderationActions"><button class="primary" data-resolve="' +
    item.id + '">Resolve</button><button class="secondary" data-dismiss="' +
    item.id + '">Dismiss</button></div></div>'
  ).join("") : '<p class="mutedText">No open reports.</p>';
  reports.querySelectorAll("[data-resolve]").forEach((button) =>
    button.addEventListener("click", () => updateReport(button.dataset.resolve, "resolved")));
  reports.querySelectorAll("[data-dismiss]").forEach((button) =>
    button.addEventListener("click", () => updateReport(button.dataset.dismiss, "dismissed")));

  const users = $("usersQueue");
  users.innerHTML = data.users?.length ? data.users.map((user) =>
    '<div class="moderationRow"><div><b>' + escapeHtml(user.email || user.username) +
    '</b><small>' + escapeHtml(user.username) + ' · ' + escapeHtml(user.role) +
    (user.is_suspended ? ' · suspended' : '') +
    '</small></div><div class="moderationActions"><button class="secondary" data-role="' +
    user.id + '" data-next-role="' + (user.role === "admin" ? "member" : "admin") +
    '">' + (user.role === "admin" ? "Remove admin" : "Make admin") +
    '</button><button class="secondary" data-suspend="' + user.id +
    '" data-next-suspended="' + (!user.is_suspended) + '">' +
    (user.is_suspended ? "Unsuspend" : "Suspend") + '</button></div></div>'
  ).join("") : '<p class="mutedText">No user records.</p>';
  users.querySelectorAll("[data-role]").forEach((button) => button.addEventListener("click", () => {
    const row = data.users.find((user) => user.id === button.dataset.role);
    updateUser(row.id, button.dataset.nextRole, row.is_suspended);
  }));
  users.querySelectorAll("[data-suspend]").forEach((button) => button.addEventListener("click", () => {
    const row = data.users.find((user) => user.id === button.dataset.suspend);
    updateUser(row.id, row.role, button.dataset.nextSuspended === "true");
  }));
}

async function adminPatch(body) {
  const { error } = await state.supabase.functions.invoke("admin-listings", { method: "PATCH", body });
  if (error) { alert("Admin action failed. Check the Edge Function deployment and your admin role."); return false; }
  return true;
}
async function moderate(listingId, status) {
  const moderationNote = status === "rejected" ? (prompt("Reason for rejection (optional):") || "") : "";
  if (!await adminPatch({ action: "moderate_listing", listingId, status, moderationNote })) return;
  await Promise.all([loadModerationQueue(), loadListings()]);
}
async function updateReport(reportId, status) {
  if (!await adminPatch({ action: "update_report", reportId, status })) return;
  await loadModerationQueue();
}
async function updateUser(userId, role, isSuspended) {
  if (!await adminPatch({ action: "update_user", userId, role, isSuspended })) return;
  await loadModerationQueue();
}

async function reportListing(listingId) {
  if (!state.user) {
    openModal("authModal");
    message($("authMessage"), "Sign in before reporting a listing.");
    return;
  }
  const reason = prompt("Why are you reporting this listing? (At least 8 characters)");
  if (!reason) return;
  const { error } = await state.supabase.from("listing_reports").insert({
    listing_id: listingId, reporter_id: state.user.id, reason
  });
  alert(error ? "Report could not be submitted: " + error.message : "Report submitted. Thanks.");
}

async function handleAuth(mode) {
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;
  const username = $("authUsername").value.trim();
  if (!email || !password) return message($("authMessage"), "Enter your email and password.", true);
  if (password.length < 8) return message($("authMessage"), "Use a password with at least 8 characters.", true);
  message($("authMessage"), "Working…");
  const result = mode === "signup"
    ? await state.supabase.auth.signUp({ email, password, options: { data: { username: username || "Player" }, emailRedirectTo: window.location.origin } })
    : await state.supabase.auth.signInWithPassword({ email, password });
  if (result.error) return message($("authMessage"), result.error.message, true);
  if (mode === "signup" && !result.data.session) {
    message($("authMessage"), "Account created. Check your email to confirm, then sign in.");
  } else {
    message($("authMessage"), "You're signed in.");
    closeModal("authModal");
    await updateSession(result.data.user);
    await loadListings();
  }
}

async function createListing(event) {
  event.preventDefault();
  if (!state.user) return;
  const form = event.currentTarget;
  const submit = $("submitListing");
  submit.disabled = true;
  message($("listingMessage"), "Uploading screenshots and submitting…");
  try {
    const files = [...$("listingImages").files];
    if (files.length > 5) throw new Error("Upload a maximum of 5 screenshots.");
    const screenshotUrls = [];
    for (const file of files) {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
        throw new Error("Screenshots must be JPG, PNG or WebP and 5 MB or smaller.");
      }
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-").slice(-80);
      const path = state.user.id + "/" + crypto.randomUUID() + "-" + safeName;
      const { error: uploadError } = await state.supabase.storage.from("listing-images").upload(path, file, { upsert: false, contentType: file.type });
      if (uploadError) throw uploadError;
      screenshotUrls.push(state.supabase.storage.from("listing-images").getPublicUrl(path).data.publicUrl);
    }
    const payload = {
      seller_id: state.user.id,
      title: $("listingTitle").value.trim(),
      description: $("listingDescription").value.trim(),
      price_cad: Number($("listingPrice").value),
      category: $("listingCategory").value,
      platform: $("listingPlatform").value,
      access_type: $("listingAccess").value,
      cosmetic_count: $("listingCosmetics").value ? Number($("listingCosmetics").value) : null,
      screenshot_urls: screenshotUrls,
      status: "pending"
    };
    const { error } = await state.supabase.from("listings").insert(payload);
    if (error) throw error;
    form.reset();
    message($("listingMessage"), "Submitted for review. It will appear in the public catalogue after approval.");
    await loadMyListings();
  } catch (error) {
    message($("listingMessage"), error.message || "Could not submit listing.", true);
  } finally {
    submit.disabled = false;
  }
}

function wireEvents() {
  $("signInOpen")?.addEventListener("click", () => { $("authMode").value = "signin"; $("authUsernameWrap").classList.add("hidden"); $("authSubmit").textContent = "Sign in"; openModal("authModal"); });
  $("signUpOpen")?.addEventListener("click", () => { $("authMode").value = "signup"; $("authUsernameWrap").classList.remove("hidden"); $("authSubmit").textContent = "Create account"; openModal("authModal"); });
  $("authClose")?.addEventListener("click", () => closeModal("authModal"));
  $("authSubmit")?.addEventListener("click", () => handleAuth($("authMode").value));
  $("signOutButton")?.addEventListener("click", async () => { await state.supabase.auth.signOut(); await updateSession(null); });
  $("listingForm")?.addEventListener("submit", createListing);
  $("listingSearch")?.addEventListener("input", renderListings);
  document.querySelectorAll("[data-cat]").forEach((button) => button.addEventListener("click", () => setCategory(button.dataset.cat)));
  document.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => setCategory(button.dataset.filter)));
  $("authModal")?.addEventListener("click", (event) => { if (event.target === $("authModal")) closeModal("authModal"); });
}

wireEvents();
boot();
 + Number(item.price_cad).toFixed(2) + ' CAD</small></div><div class="moderationActions"><button class="primary" data-approve="' + item.id + '">Approve</button><button class="secondary" data-reject="' + item.id + '">Reject</button></div></div>'
  ).join("") : '<p class="mutedText">The moderation queue is clear.</p>';
  container.querySelectorAll("[data-approve]").forEach((button) => button.addEventListener("click", () => moderate(button.dataset.approve, "approved")));
  container.querySelectorAll("[data-reject]").forEach((button) => button.addEventListener("click", () => moderate(button.dataset.reject, "rejected")));

  const reports = $("reportsQueue");
  reports.innerHTML = data.reports?.length ? data.reports.map((item) =>
    '<div class="moderationRow"><div><b>' + escapeHtml(item.listings?.title || "Listing report") + '</b><small>' + escapeHtml(item.reason) + '</small></div><div class="moderationActions"><button class="primary" data-resolve="' + item.id + '">Resolve</button><button class="secondary" data-dismiss="' + item.id + '">Dismiss</button></div></div>'
  ).join("") : '<p class="mutedText">No open reports.</p>';
  reports.querySelectorAll("[data-resolve]").forEach((button) => button.addEventListener("click", () => updateReport(button.dataset.resolve, "resolved")));
  reports.querySelectorAll("[data-dismiss]").forEach((button) => button.addEventListener("click", () => updateReport(button.dataset.dismiss, "dismissed")));

  const users = $("usersQueue");
  users.innerHTML = data.users?.length ? data.users.map((user) =>
    '<div class="moderationRow"><div><b>' + escapeHtml(user.email || user.username) + '</b><small>' + escapeHtml(user.username) + ' · ' + escapeHtml(user.role) + (user.is_suspended ? ' · suspended' : '') + '</small></div><div class="moderationActions"><button class="secondary" data-role="' + user.id + '" data-next-role="' + (user.role === "admin" ? "member" : "admin") + '">' + (user.role === "admin" ? "Remove admin" : "Make admin") + '</button><button class="secondary" data-suspend="' + user.id + '" data-next-suspended="' + (!user.is_suspended) + '">' + (user.is_suspended ? "Unsuspend" : "Suspend") + '</button></div></div>'
  ).join("") : '<p class="mutedText">No user records.</p>';
  users.querySelectorAll("[data-role]").forEach((button) => button.addEventListener("click", () => { const row = data.users.find((user) => user.id === button.dataset.role); updateUser(row.id, button.dataset.nextRole, row.is_suspended); }));
  users.querySelectorAll("[data-suspend]").forEach((button) => button.addEventListener("click", () => {
    const row = data.users.find((user) => user.id === button.dataset.suspend);
    updateUser(row.id, row.role, button.dataset.nextSuspended === "true");
  }));
}

async function moderate(listingId, status) {
  const moderationNote = status === "rejected" ? (prompt("Reason for rejection (optional):") || "") : "";
  const { error } = await state.supabase.functions.invoke("admin-listings", {
    method: "PATCH", body: { listingId, status, moderationNote }
  });
  if (error) {
    alert("Moderation failed. Check that the admin Edge Function is deployed.");
    return;
  }
  await Promise.all([loadModerationQueue(), loadListings()]);
}

async function reportListing(listingId) {
  if (!state.user) {
    openModal("authModal");
    message($("authMessage"), "Sign in before reporting a listing.");
    return;
  }
  const reason = prompt("Why are you reporting this listing? (At least 8 characters)");
  if (!reason) return;
  const { error } = await state.supabase.from("listing_reports").insert({
    listing_id: listingId, reporter_id: state.user.id, reason
  });
  alert(error ? "Report could not be submitted: " + error.message : "Report submitted. Thanks.");
}

async function handleAuth(mode) {
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;
  const username = $("authUsername").value.trim();
  if (!email || !password) return message($("authMessage"), "Enter your email and password.", true);
  if (password.length < 8) return message($("authMessage"), "Use a password with at least 8 characters.", true);
  message($("authMessage"), "Working…");
  const result = mode === "signup"
    ? await state.supabase.auth.signUp({ email, password, options: { data: { username: username || "Player" }, emailRedirectTo: window.location.origin } })
    : await state.supabase.auth.signInWithPassword({ email, password });
  if (result.error) return message($("authMessage"), result.error.message, true);
  if (mode === "signup" && !result.data.session) {
    message($("authMessage"), "Account created. Check your email to confirm, then sign in.");
  } else {
    message($("authMessage"), "You're signed in.");
    closeModal("authModal");
    await updateSession(result.data.user);
    await loadListings();
  }
}

async function createListing(event) {
  event.preventDefault();
  if (!state.user) return;
  const form = event.currentTarget;
  const submit = $("submitListing");
  submit.disabled = true;
  message($("listingMessage"), "Uploading screenshots and submitting…");
  try {
    const files = [...$("listingImages").files];
    if (files.length > 5) throw new Error("Upload a maximum of 5 screenshots.");
    const screenshotUrls = [];
    for (const file of files) {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
        throw new Error("Screenshots must be JPG, PNG or WebP and 5 MB or smaller.");
      }
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-").slice(-80);
      const path = state.user.id + "/" + crypto.randomUUID() + "-" + safeName;
      const { error: uploadError } = await state.supabase.storage.from("listing-images").upload(path, file, { upsert: false, contentType: file.type });
      if (uploadError) throw uploadError;
      screenshotUrls.push(state.supabase.storage.from("listing-images").getPublicUrl(path).data.publicUrl);
    }
    const payload = {
      seller_id: state.user.id,
      title: $("listingTitle").value.trim(),
      description: $("listingDescription").value.trim(),
      price_cad: Number($("listingPrice").value),
      category: $("listingCategory").value,
      platform: $("listingPlatform").value,
      access_type: $("listingAccess").value,
      cosmetic_count: $("listingCosmetics").value ? Number($("listingCosmetics").value) : null,
      screenshot_urls: screenshotUrls,
      status: "pending"
    };
    const { error } = await state.supabase.from("listings").insert(payload);
    if (error) throw error;
    form.reset();
    message($("listingMessage"), "Submitted for review. It will appear in the public catalogue after approval.");
    await loadMyListings();
  } catch (error) {
    message($("listingMessage"), error.message || "Could not submit listing.", true);
  } finally {
    submit.disabled = false;
  }
}

function wireEvents() {
  $("signInOpen")?.addEventListener("click", () => { $("authMode").value = "signin"; $("authUsernameWrap").classList.add("hidden"); $("authSubmit").textContent = "Sign in"; openModal("authModal"); });
  $("signUpOpen")?.addEventListener("click", () => { $("authMode").value = "signup"; $("authUsernameWrap").classList.remove("hidden"); $("authSubmit").textContent = "Create account"; openModal("authModal"); });
  $("authClose")?.addEventListener("click", () => closeModal("authModal"));
  $("authSubmit")?.addEventListener("click", () => handleAuth($("authMode").value));
  $("signOutButton")?.addEventListener("click", async () => { await state.supabase.auth.signOut(); await updateSession(null); });
  $("listingForm")?.addEventListener("submit", createListing);
  $("listingSearch")?.addEventListener("input", renderListings);
  document.querySelectorAll("[data-cat]").forEach((button) => button.addEventListener("click", () => setCategory(button.dataset.cat)));
  document.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => setCategory(button.dataset.filter)));
  $("authModal")?.addEventListener("click", (event) => { if (event.target === $("authModal")) closeModal("authModal"); });
}

wireEvents();
boot();
