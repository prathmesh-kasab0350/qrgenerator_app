(function () {
  const form = document.getElementById("builderForm");
  const submitBtn = document.getElementById("submitBtn");
  const errorBanner = document.getElementById("errorBanner");
  const resultPanel = document.getElementById("resultPanel");
  const generatedLinkAnchor = document.getElementById("generatedLink");
  const openPageBtn = document.getElementById("openPageBtn");
  const copyLinkBtn = document.getElementById("copyLinkBtn");
  const qrPreviewImg = document.getElementById("qrPreviewImg");
  const downloadPngBtn = document.getElementById("downloadPngBtn");
  const downloadSvgBtn = document.getElementById("downloadSvgBtn");

  // Logo upload elements
  const brandMark = document.getElementById("brandMark");
  const logoInput = document.getElementById("logoInput");
  const logoFileName = document.getElementById("logoFileName");
  const removeLogoBtn = document.getElementById("removeLogoBtn");

  // Theme elements
  const themeChips = document.querySelectorAll(".theme-chip");
  const customThemeBox = document.getElementById("customThemeBox");
  const customBgInput = document.getElementById("customBg");
  const customCardInput = document.getElementById("customCard");
  const customAccentInput = document.getElementById("customAccent");
  const customTextInput = document.getElementById("customText");

  const PRESETS = window.THEME_PRESETS || {};
  let selectedPreset = "rose";
  let uploadedLogoDataUrl = "";

  function showError(message) {
    errorBanner.textContent = message;
    errorBanner.classList.add("visible");
  }

  function clearError() {
    errorBanner.textContent = "";
    errorBanner.classList.remove("visible");
  }

  function shiftHex(hex, factor) {
    const clean = (hex || "#8f1738").replace("#", "");
    let r = parseInt(clean.slice(0, 2), 16);
    let g = parseInt(clean.slice(2, 4), 16);
    let b = parseInt(clean.slice(4, 6), 16);
    if (factor >= 0) {
      r = Math.round(r + (255 - r) * factor);
      g = Math.round(g + (255 - g) * factor);
      b = Math.round(b + (255 - b) * factor);
    } else {
      const scale = 1 + factor;
      r = Math.round(r * scale);
      g = Math.round(g * scale);
      b = Math.round(b * scale);
    }
    const toHex = (n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
    return "#" + toHex(r) + toHex(g) + toHex(b);
  }

  function isDarkHex(hex) {
    const clean = (hex || "#ffffff").replace("#", "");
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
  }

  function applyThemeVars(theme) {
    const root = document.documentElement.style;
    root.setProperty("--bg-top", theme.bg_start);
    root.setProperty("--bg-mid", theme.bg_start);
    root.setProperty("--bg-end", theme.bg_end);
    root.setProperty("--card-bg", theme.card_bg);
    root.setProperty("--accent", theme.accent);
    root.setProperty("--accent-dark", shiftHex(theme.accent, -0.2));
    root.setProperty("--accent-light", shiftHex(theme.accent, 0.18));
    root.setProperty("--ink", theme.text);
    root.setProperty("--muted", theme.muted);
    document.body.classList.toggle("is-dark", isDarkHex(theme.card_bg));
  }

  function currentCustomTheme() {
    const bgStart = customBgInput.value;
    const cardBg = customCardInput.value;
    const accent = customAccentInput.value;
    const text = customTextInput.value;
    return {
      bg_start: bgStart,
      bg_end: shiftHex(bgStart, -0.1),
      card_bg: cardBg,
      accent: accent,
      text: text,
      muted: shiftHex(text, isDarkHex(cardBg) ? -0.22 : 0.32),
    };
  }

  themeChips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      themeChips.forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      selectedPreset = chip.dataset.theme;

      if (selectedPreset === "custom") {
        customThemeBox.classList.add("visible");
        applyThemeVars(currentCustomTheme());
      } else {
        customThemeBox.classList.remove("visible");
        const preset = PRESETS[selectedPreset];
        if (preset) {
          customBgInput.value = preset.bg_start;
          customCardInput.value = preset.card_bg;
          customAccentInput.value = preset.accent;
          customTextInput.value = preset.text;
          applyThemeVars(preset);
        }
      }
    });
  });

  [customBgInput, customCardInput, customAccentInput, customTextInput].forEach(function (picker) {
    picker.addEventListener("input", function () {
      if (selectedPreset !== "custom") {
        selectedPreset = "custom";
        themeChips.forEach((c) => c.classList.toggle("active", c.dataset.theme === "custom"));
        customThemeBox.classList.add("visible");
      }
      applyThemeVars(currentCustomTheme());
    });
  });

  // Logo upload handling
  logoInput.addEventListener("change", function () {
    clearError();
    const file = logoInput.files && logoInput.files[0];
    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      showError("Logo image must be 2 MB or smaller.");
      logoInput.value = "";
      return;
    }

    const allowed = ["image/png", "image/jpeg", "image/webp", "image/gif"];
    if (!allowed.includes(file.type)) {
      showError("Please upload a PNG, JPG, WEBP, or GIF image for the logo.");
      logoInput.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = function (ev) {
      uploadedLogoDataUrl = String(ev.target.result || "");
      brandMark.innerHTML = "";
      const img = document.createElement("img");
      img.src = uploadedLogoDataUrl;
      img.alt = "Uploaded logo preview";
      brandMark.appendChild(img);
      brandMark.classList.add("has-logo");
      logoFileName.textContent = file.name;
      removeLogoBtn.classList.add("visible");
    };
    reader.readAsDataURL(file);
  });

  removeLogoBtn.addEventListener("click", function () {
    uploadedLogoDataUrl = "";
    logoInput.value = "";
    brandMark.textContent = "♥";
    brandMark.classList.remove("has-logo");
    logoFileName.textContent = "No logo chosen (uses ♥ icon)";
    removeLogoBtn.classList.remove("visible");
  });

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    clearError();

    const title = document.getElementById("pageTitle").value.trim();
    const subtitle = document.getElementById("pageSubtitle").value.trim();

    const links = [];
    for (let i = 1; i <= 5; i++) {
      const label = document.getElementById("linkLabel" + i).value.trim();
      const url = document.getElementById("linkUrl" + i).value.trim();
      if (i === 1 && !url) {
        showError("Link 1 URL is required. Please enter at least one link.");
        document.getElementById("linkUrl1").focus();
        return;
      }
      if (url) {
        links.push({ label: label, url: url });
      }
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Saving & Generating...";

    try {
      const response = await fetch("/api/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title,
          subtitle: subtitle,
          links: links,
          logo_data_url: uploadedLogoDataUrl,
          theme_preset: selectedPreset,
          theme_config: selectedPreset === "custom" ? currentCustomTheme() : {},
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        showError(payload.error || "Could not create landing page.");
        return;
      }

      generatedLinkAnchor.href = payload.url;
      generatedLinkAnchor.textContent = payload.url;
      openPageBtn.href = payload.url;

      qrPreviewImg.src = payload.qr_png_url + "?t=" + Date.now();
      downloadPngBtn.href = payload.qr_png_url + "?download=1";
      downloadPngBtn.setAttribute("download", payload.slug + "-qr.png");
      downloadSvgBtn.href = payload.qr_svg_url + "?download=1";
      downloadSvgBtn.setAttribute("download", payload.slug + "-qr.svg");

      resultPanel.classList.add("visible");
      resultPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (err) {
      showError("Network error while saving to database. Please try again.");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "OK — Generate Link & QR";
    }
  });

  copyLinkBtn.addEventListener("click", async function () {
    const url = generatedLinkAnchor.href;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      copyLinkBtn.textContent = "Copied!";
    } catch (_) {
      copyLinkBtn.textContent = "Select & Copy";
    }
    setTimeout(function () {
      copyLinkBtn.textContent = "Copy";
    }, 1800);
  });
})();
