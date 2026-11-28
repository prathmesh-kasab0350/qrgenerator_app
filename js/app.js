(function () {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const viewSlug = (params.get("p") || "").trim();

  const builderView = document.getElementById("builderView");
  const publicView = document.getElementById("publicView");

  function buildShareUrl(slug) {
    const base = window.location.href.split("?")[0].split("#")[0];
    return base + "?p=" + encodeURIComponent(slug);
  }

  function normalizeUrl(rawUrl) {
    let cleaned = String(rawUrl || "").trim();
    if (!cleaned) return null;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleaned)) {
      cleaned = "https://" + cleaned;
    }
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      if (!parsed.hostname || (!parsed.hostname.includes(".") && parsed.hostname !== "localhost")) {
        return null;
      }
      return parsed.toString();
    } catch (_) {
      return null;
    }
  }

  function deriveLabel(rawLabel, normalizedUrl, idx) {
    const clean = String(rawLabel || "").trim();
    if (clean) return clean.slice(0, 60);
    try {
      const host = new URL(normalizedUrl).hostname.toLowerCase().replace(/^www\./, "");
      if (host.includes("instagram")) return "Instagram";
      if (host.includes("google") || host.includes("g.page")) return "Google Link";
      if (host.includes("wa.me") || host.includes("whatsapp")) return "WhatsApp";
      if (host.includes("facebook") || host.includes("fb.com")) return "Facebook";
      if (host.includes("youtube") || host.includes("youtu.be")) return "YouTube";
      return host.charAt(0).toUpperCase() + host.slice(1);
    } catch (_) {
      return "Link " + idx;
    }
  }

  function detectLinkVisual(label, url) {
    const hay = (label + " " + url).toLowerCase();
    let host = "";
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch (_) {}
    if (hay.includes("instagram")) return { cls: "theme-instagram", ico: "◎", cap: "Follow & stay updated" };
    if (hay.includes("review") || hay.includes("google") || hay.includes("g.page")) {
      return { cls: "theme-review", ico: "★", cap: "Share your feedback" };
    }
    if (hay.includes("whatsapp") || hay.includes("wa.me")) return { cls: "theme-whatsapp", ico: "✉", cap: "Chat on WhatsApp" };
    if (hay.includes("facebook") || hay.includes("fb.com")) return { cls: "theme-facebook", ico: "f", cap: "Connect on Facebook" };
    if (hay.includes("youtube") || hay.includes("youtu.be")) return { cls: "theme-youtube", ico: "▶", cap: "Watch on YouTube" };
    if (hay.includes("maps") || hay.includes("goo.gl/maps")) return { cls: "theme-maps", ico: "⌖", cap: "Get directions" };
    return { cls: "theme-default", ico: "↗", cap: host || "Open link" };
  }

  function triggerDownload(dataUrl, filename) {
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function triggerSvgDownload(svgText, filename) {
    const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    triggerDownload(url, filename);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- PUBLIC LANDING PAGE MODE (?p=<slug>) ----------
  async function initPublicView(slug) {
    builderView.classList.add("hidden");
    publicView.classList.remove("hidden");

    try {
      const page = await AppStore.getPageBySlug(slug);
      if (!page) {
        document.getElementById("publicTitle").textContent = "Page Not Found";
        document.getElementById("publicSubtitle").textContent = "No saved page exists for ID: " + slug;
        document.getElementById("publicQrSection").classList.add("hidden");
        return;
      }

      const theme = ThemeEngine.resolveTheme(page.theme_preset, page.theme_config);
      ThemeEngine.applyTheme(theme);

      document.title = page.title + " | Connect With Us";
      document.getElementById("publicTitle").textContent = page.title;
      document.getElementById("publicSubtitle").textContent =
        page.subtitle || "We’d love to stay connected with you.";
      document.getElementById("publicQrLabel").textContent = "Scan or share this page with " + page.title;
      document.getElementById("publicFooterBrand").textContent = "Thank you for connecting with " + page.title;

      const mark = document.getElementById("publicMark");
      if (page.logo_url) {
        mark.innerHTML = "";
        const img = document.createElement("img");
        img.src = page.logo_url;
        img.alt = page.title + " logo";
        mark.appendChild(img);
        mark.classList.add("has-logo");
      } else {
        mark.textContent = "♥";
        mark.classList.remove("has-logo");
      }

      const linksBox = document.getElementById("publicLinks");
      linksBox.innerHTML = "";
      (page.links || []).forEach((link) => {
        const vis = detectLinkVisual(link.label, link.url);
        const a = document.createElement("a");
        a.className = "action " + vis.cls;
        a.href = link.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";

        const ico = document.createElement("span");
        ico.className = "ico";
        ico.textContent = vis.ico;

        const textWrap = document.createElement("span");
        const strong = document.createElement("strong");
        strong.textContent = link.label;
        const small = document.createElement("small");
        small.textContent = vis.cap;
        textWrap.appendChild(strong);
        textWrap.appendChild(small);

        const arrow = document.createElement("span");
        arrow.className = "arrow";
        arrow.textContent = "›";

        a.appendChild(ico);
        a.appendChild(textWrap);
        a.appendChild(arrow);
        linksBox.appendChild(a);
      });

      const shareUrl = buildShareUrl(slug);
      const canvas = document.getElementById("publicQrCanvas");
      const pngDataUrl = QRGen.renderToCanvas(canvas, shareUrl, { modulePx: 7 });
      document.getElementById("publicDownloadQrBtn").onclick = function () {
        triggerDownload(pngDataUrl, slug + "-qr.png");
      };
    } catch (err) {
      document.getElementById("publicTitle").textContent = "Unable to Load Page";
      document.getElementById("publicSubtitle").textContent = err.message || "Please check DB connection.";
      document.getElementById("publicQrSection").classList.add("hidden");
    }
  }

  // ---------- BUILDER & AUTH VIEW ----------
  function initBuilderView() {
    const dbModePill = document.getElementById("dbModePill");
    const userEmailPill = document.getElementById("userEmailPill");
    const logoutBtn = document.getElementById("logoutBtn");
    const toggleDbSetupBtn = document.getElementById("toggleDbSetupBtn");
    const dbSetupPanel = document.getElementById("dbSetupPanel");
    const sbUrlInput = document.getElementById("sbUrlInput");
    const sbKeyInput = document.getElementById("sbKeyInput");
    const saveDbCfgBtn = document.getElementById("saveDbCfgBtn");
    const clearDbCfgBtn = document.getElementById("clearDbCfgBtn");
    const dbCfgStatus = document.getElementById("dbCfgStatus");

    const authCard = document.getElementById("authCard");
    const tabLogin = document.getElementById("tabLogin");
    const tabSignup = document.getElementById("tabSignup");
    const authForm = document.getElementById("authForm");
    const authSubmitBtn = document.getElementById("authSubmitBtn");
    const authStatus = document.getElementById("authStatus");

    const builderForm = document.getElementById("builderForm");
    const brandMark = document.getElementById("brandMark");
    const logoInput = document.getElementById("logoInput");
    const logoFileName = document.getElementById("logoFileName");
    const removeLogoBtn = document.getElementById("removeLogoBtn");
    const themeGrid = document.getElementById("themeGrid");
    const customThemeBox = document.getElementById("customThemeBox");
    const customBg = document.getElementById("customBg");
    const customCard = document.getElementById("customCard");
    const customAccent = document.getElementById("customAccent");
    const customText = document.getElementById("customText");
    const linkSlotsContainer = document.getElementById("linkSlotsContainer");
    const submitBtn = document.getElementById("submitBtn");
    const errorBanner = document.getElementById("errorBanner");

    const resultPanel = document.getElementById("resultPanel");
    const generatedLink = document.getElementById("generatedLink");
    const openPageBtn = document.getElementById("openPageBtn");
    const copyLinkBtn = document.getElementById("copyLinkBtn");
    const qrCanvas = document.getElementById("qrCanvas");
    const downloadPngBtn = document.getElementById("downloadPngBtn");
    const downloadSvgBtn = document.getElementById("downloadSvgBtn");
    const recentSection = document.getElementById("recentSection");
    const recentList = document.getElementById("recentList");

    let authMode = "login";
    let selectedPreset = "rose";
    let uploadedLogoUrl = "";
    let lastGeneratedSlug = "";
    let lastGeneratedUrl = "";
    let lastQrPngUrl = "";

    // Render 5 link input slots (1 required + 4 optional)
    const placeholders = [
      ["Google Review", "https://www.google.com/... (Required)"],
      ["Instagram", "https://www.instagram.com/... (Optional)"],
      ["Website", "https://yourwebsite.com (Optional)"],
      ["WhatsApp", "https://wa.me/... (Optional)"],
      ["YouTube / Maps", "https://... (Optional)"],
    ];
    placeholders.forEach(([labelPh, urlPh], index) => {
      const idx = index + 1;
      const isReq = idx === 1;
      const slot = document.createElement("div");
      slot.className = "link-slot" + (isReq ? " is-required" : "");
      slot.innerHTML =
        `<div class="link-slot-head"><span>Link ${idx}</span>` +
        `<span class="badge ${isReq ? "required" : "optional"}">${isReq ? "Required" : "Optional"}</span></div>` +
        `<div class="link-slot-inputs">` +
        `<input type="text" id="linkLabel${idx}" placeholder="Label (e.g. ${labelPh})" maxlength="60">` +
        `<input type="text" id="linkUrl${idx}" placeholder="${urlPh}" ${isReq ? "required" : ""}>` +
        `</div>`;
      linkSlotsContainer.appendChild(slot);
    });

    // Render predefined + custom theme chips
    Object.entries(ThemeEngine.PREDEFINED_THEMES).forEach(([key, preset]) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "theme-chip" + (key === "rose" ? " active" : "");
      btn.dataset.theme = key;
      btn.innerHTML =
        `<span class="theme-swatch" style="background:linear-gradient(135deg,${preset.accent},${preset.bg_end})"></span>` +
        `<span>${preset.name}</span>`;
      themeGrid.appendChild(btn);
    });
    const customBtn = document.createElement("button");
    customBtn.type = "button";
    customBtn.className = "theme-chip";
    customBtn.dataset.theme = "custom";
    customBtn.innerHTML =
      `<span class="theme-swatch" style="background:conic-gradient(#8f1738,#3730a3,#0f766e,#c2410c,#8f1738)"></span>` +
      `<span>Custom Theme</span>`;
    themeGrid.appendChild(customBtn);

    function currentCustomConfig() {
      return {
        bg_start: customBg.value,
        bg_end: ThemeEngine.shiftHex(customBg.value, -0.09),
        card_bg: customCard.value,
        accent: customAccent.value,
        text: customText.value,
      };
    }

    themeGrid.querySelectorAll(".theme-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        themeGrid.querySelectorAll(".theme-chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        selectedPreset = chip.dataset.theme;
        if (selectedPreset === "custom") {
          customThemeBox.classList.remove("hidden");
          ThemeEngine.applyTheme(ThemeEngine.resolveTheme("custom", currentCustomConfig()));
        } else {
          customThemeBox.classList.add("hidden");
          const p = ThemeEngine.PREDEFINED_THEMES[selectedPreset];
          if (p) {
            customBg.value = p.bg_start;
            customCard.value = p.card_bg;
            customAccent.value = p.accent;
            customText.value = p.text;
            ThemeEngine.applyTheme(ThemeEngine.resolveTheme(selectedPreset));
          }
        }
      });
    });

    [customBg, customCard, customAccent, customText].forEach((picker) => {
      picker.addEventListener("input", () => {
        selectedPreset = "custom";
        themeGrid.querySelectorAll(".theme-chip").forEach((c) => {
          c.classList.toggle("active", c.dataset.theme === "custom");
        });
        customThemeBox.classList.remove("hidden");
        ThemeEngine.applyTheme(ThemeEngine.resolveTheme("custom", currentCustomConfig()));
      });
    });

    // Circular logo crop/compress in browser canvas
    logoInput.addEventListener("change", () => {
      errorBanner.classList.add("hidden");
      const file = logoInput.files && logoInput.files[0];
      if (!file) return;
      if (file.size > 3 * 1024 * 1024) {
        errorBanner.textContent = "Please choose an image under 3 MB.";
        errorBanner.classList.remove("hidden");
        logoInput.value = "";
        return;
      }
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const size = 240;
          const off = document.createElement("canvas");
          off.width = size;
          off.height = size;
          const ctx = off.getContext("2d");
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          uploadedLogoUrl = off.toDataURL("image/webp", 0.86);
          if (!uploadedLogoUrl.startsWith("data:image/webp")) {
            uploadedLogoUrl = off.toDataURL("image/png");
          }
          brandMark.innerHTML = "";
          const preview = document.createElement("img");
          preview.src = uploadedLogoUrl;
          preview.alt = "Uploaded logo";
          brandMark.appendChild(preview);
          brandMark.classList.add("has-logo");
          logoFileName.textContent = file.name;
          removeLogoBtn.classList.remove("hidden");
        };
        img.src = String(ev.target.result || "");
      };
      reader.readAsDataURL(file);
    });

    removeLogoBtn.addEventListener("click", () => {
      uploadedLogoUrl = "";
      logoInput.value = "";
      brandMark.textContent = "♥";
      brandMark.classList.remove("has-logo");
      logoFileName.textContent = "No logo chosen (uses ♥ icon)";
      removeLogoBtn.classList.add("hidden");
    });

    // Online DB setup & Auth state refresh
    async function refreshSavedPages() {
      try {
        const list = await AppStore.listMyPages();
        recentList.innerHTML = "";
        if (!list.length) {
          recentSection.classList.add("hidden");
          return;
        }
        recentSection.classList.remove("hidden");
        list.forEach((p) => {
          const row = document.createElement("div");
          row.className = "recent-item";

          const a = document.createElement("a");
          a.href = buildShareUrl(p.slug);
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          const strong = document.createElement("strong");
          strong.textContent = p.title;
          const meta = document.createElement("span");
          meta.className = "recent-meta";
          const count = (p.links || []).length;
          meta.textContent = `${count} ${count === 1 ? "link" : "links"} · ?p=${p.slug}`;
          a.appendChild(strong);
          a.appendChild(meta);

          const del = document.createElement("button");
          del.type = "button";
          del.className = "btn-mini";
          del.textContent = "Delete";
          del.onclick = async () => {
            await AppStore.deletePage(p.id);
            refreshSavedPages();
          };

          row.appendChild(a);
          row.appendChild(del);
          recentList.appendChild(row);
        });
      } catch (_) {
        recentSection.classList.add("hidden");
      }
    }

    function syncAuthAndDbUI() {
      const cfg = AppStore.getSupabaseConfig();
      sbUrlInput.value = cfg.url;
      sbKeyInput.value = cfg.key;

      if (!cfg.enabled) {
        dbModePill.textContent = "Local Mode (No DB Key)";
        dbModePill.classList.remove("is-online");
        userEmailPill.classList.add("hidden");
        logoutBtn.classList.add("hidden");
        authCard.classList.add("hidden");
        builderForm.classList.remove("hidden");
        refreshSavedPages();
        return;
      }

      dbModePill.textContent = "Online DB: Supabase";
      dbModePill.classList.add("is-online");

      const sess = AppStore.getSession();
      if (sess && sess.user) {
        userEmailPill.textContent = sess.user.email || "Signed in";
        userEmailPill.classList.remove("hidden");
        logoutBtn.classList.remove("hidden");
        authCard.classList.add("hidden");
        builderForm.classList.remove("hidden");
        refreshSavedPages();
      } else {
        userEmailPill.classList.add("hidden");
        logoutBtn.classList.add("hidden");
        authCard.classList.remove("hidden");
        builderForm.classList.add("hidden");
        recentSection.classList.add("hidden");
      }
    }

    toggleDbSetupBtn.addEventListener("click", () => {
      dbSetupPanel.classList.toggle("hidden");
    });

    saveDbCfgBtn.addEventListener("click", () => {
      const u = sbUrlInput.value.trim();
      const k = sbKeyInput.value.trim();
      if (!u || !k) {
        dbCfgStatus.className = "status-banner error";
        dbCfgStatus.textContent = "Both Supabase URL and Anon Key are required.";
        dbCfgStatus.classList.remove("hidden");
        return;
      }
      AppStore.saveSupabaseConfig(u, k);
      dbCfgStatus.className = "status-banner info";
      dbCfgStatus.textContent = "Connected to Supabase! Log in or sign up below.";
      dbCfgStatus.classList.remove("hidden");
      syncAuthAndDbUI();
    });

    clearDbCfgBtn.addEventListener("click", () => {
      AppStore.saveSupabaseConfig("", "");
      dbCfgStatus.classList.add("hidden");
      syncAuthAndDbUI();
    });

    tabLogin.addEventListener("click", () => {
      authMode = "login";
      tabLogin.classList.add("active");
      tabSignup.classList.remove("active");
      authSubmitBtn.textContent = "Login";
      authStatus.classList.add("hidden");
    });

    tabSignup.addEventListener("click", () => {
      authMode = "signup";
      tabSignup.classList.add("active");
      tabLogin.classList.remove("active");
      authSubmitBtn.textContent = "Create Account";
      authStatus.classList.add("hidden");
    });

    authForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      authStatus.classList.add("hidden");
      const email = document.getElementById("authEmail").value.trim();
      const password = document.getElementById("authPassword").value;
      authSubmitBtn.disabled = true;
      try {
        if (authMode === "signup") {
          const res = await AppStore.signUp(email, password);
          if (!res || !res.access_token) {
            authStatus.className = "status-banner info";
            authStatus.textContent = "Account created! Check your email to confirm, then log in.";
            authStatus.classList.remove("hidden");
            return;
          }
        } else {
          await AppStore.signIn(email, password);
        }
        syncAuthAndDbUI();
      } catch (err) {
        authStatus.className = "status-banner error";
        authStatus.textContent = err.message || "Authentication failed.";
        authStatus.classList.remove("hidden");
      } finally {
        authSubmitBtn.disabled = false;
      }
    });

    logoutBtn.addEventListener("click", async () => {
      await AppStore.signOut();
      resultPanel.classList.add("hidden");
      syncAuthAndDbUI();
    });

    builderForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      errorBanner.classList.add("hidden");

      const title = document.getElementById("pageTitle").value.trim() || "Connect With Us";
      const subtitle = document.getElementById("pageSubtitle").value.trim();
      const links = [];

      for (let i = 1; i <= 5; i++) {
        const rawUrl = document.getElementById("linkUrl" + i).value.trim();
        const rawLabel = document.getElementById("linkLabel" + i).value.trim();
        if (i === 1 && !rawUrl) {
          errorBanner.textContent = "Link 1 URL is required.";
          errorBanner.classList.remove("hidden");
          document.getElementById("linkUrl1").focus();
          return;
        }
        if (rawUrl) {
          const norm = normalizeUrl(rawUrl);
          if (!norm) {
            errorBanner.textContent = `Link ${i} has an invalid URL.`;
            errorBanner.classList.remove("hidden");
            return;
          }
          links.push({ label: deriveLabel(rawLabel, norm, i), url: norm });
        }
      }

      submitBtn.disabled = true;
      submitBtn.textContent = "Saving & Generating...";

      try {
        const saved = await AppStore.createPage({
          title,
          subtitle,
          logo_url: uploadedLogoUrl,
          theme_preset: selectedPreset,
          theme_config: selectedPreset === "custom" ? currentCustomConfig() : {},
          links,
        });

        lastGeneratedSlug = saved.slug;
        lastGeneratedUrl = buildShareUrl(saved.slug);

        generatedLink.href = lastGeneratedUrl;
        generatedLink.textContent = lastGeneratedUrl;
        openPageBtn.href = lastGeneratedUrl;

        lastQrPngUrl = QRGen.renderToCanvas(qrCanvas, lastGeneratedUrl, { modulePx: 8 });
        resultPanel.classList.remove("hidden");
        resultPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
        refreshSavedPages();
      } catch (err) {
        errorBanner.textContent = err.message || "Failed to save page.";
        errorBanner.classList.remove("hidden");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "OK — Generate Link & QR";
      }
    });

    copyLinkBtn.addEventListener("click", async () => {
      if (!lastGeneratedUrl) return;
      try {
        await navigator.clipboard.writeText(lastGeneratedUrl);
        copyLinkBtn.textContent = "Copied!";
      } catch (_) {
        copyLinkBtn.textContent = "Select & Copy";
      }
      setTimeout(() => {
        copyLinkBtn.textContent = "Copy";
      }, 1600);
    });

    downloadPngBtn.addEventListener("click", () => {
      if (lastQrPngUrl && lastGeneratedSlug) {
        triggerDownload(lastQrPngUrl, lastGeneratedSlug + "-qr.png");
      }
    });

    downloadSvgBtn.addEventListener("click", () => {
      if (lastGeneratedUrl && lastGeneratedSlug) {
        const svg = QRGen.renderSvg(lastGeneratedUrl);
        triggerSvgDownload(svg, lastGeneratedSlug + "-qr.svg");
      }
    });

    syncAuthAndDbUI();
  }

  if (viewSlug) {
    initPublicView(viewSlug);
  } else {
    initBuilderView();
  }
})();
