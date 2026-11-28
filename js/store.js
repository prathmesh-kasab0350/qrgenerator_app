/**
 * Frontend-only Storage & Auth adapter.
 * Uses Supabase REST + Auth API directly from browser fetch() when configured,
 * and falls back to localStorage for instant local testing before Supabase setup.
 */
(function (global) {
  "use strict";

  const LOCAL_PAGES_KEY = "linkhub_local_pages_v1";
  const SB_CFG_KEY = "linkhub_supabase_cfg_v1";
  const SB_SESSION_KEY = "linkhub_supabase_session_v1";

  function getSupabaseConfig() {
    const fileCfg = global.APP_CONFIG || {};
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(SB_CFG_KEY) || "{}");
    } catch (_) {
      saved = {};
    }
    const url = String(saved.url || fileCfg.SUPABASE_URL || "").trim().replace(/\/+$/, "");
    const key = String(saved.key || fileCfg.SUPABASE_ANON_KEY || "").trim();
    return { url, key, enabled: Boolean(url && key) };
  }

  function saveSupabaseConfig(url, key) {
    const cleanUrl = String(url || "").trim().replace(/\/+$/, "");
    const cleanKey = String(key || "").trim();
    if (!cleanUrl || !cleanKey) {
      localStorage.removeItem(SB_CFG_KEY);
    } else {
      localStorage.setItem(SB_CFG_KEY, JSON.stringify({ url: cleanUrl, key: cleanKey }));
    }
    localStorage.removeItem(SB_SESSION_KEY);
  }

  function getSession() {
    try {
      const raw = localStorage.getItem(SB_SESSION_KEY);
      if (!raw) return null;
      const sess = JSON.parse(raw);
      return sess && sess.access_token ? sess : null;
    } catch (_) {
      return null;
    }
  }

  function setSession(sess) {
    if (!sess) {
      localStorage.removeItem(SB_SESSION_KEY);
    } else {
      localStorage.setItem(SB_SESSION_KEY, JSON.stringify(sess));
    }
  }

  async function sbFetch(path, options) {
    const cfg = getSupabaseConfig();
    if (!cfg.enabled) throw new Error("Supabase is not configured.");
    const opts = options || {};
    const headers = Object.assign(
      {
        apikey: cfg.key,
        "Content-Type": "application/json",
      },
      opts.headers || {}
    );
    const resp = await fetch(cfg.url + path, Object.assign({}, opts, { headers }));
    const text = await resp.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_) {
      data = { message: text };
    }
    if (!resp.ok) {
      const msg = (data && (data.error_description || data.msg || data.message || data.error)) || ("HTTP " + resp.status);
      const err = new Error(msg);
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  async function ensureValidAccessToken() {
    const sess = getSession();
    if (!sess) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (sess.expires_at && sess.expires_at - nowSec < 60 && sess.refresh_token) {
      try {
        const refreshed = await sbFetch("/auth/v1/token?grant_type=refresh_token", {
          method: "POST",
          body: JSON.stringify({ refresh_token: sess.refresh_token }),
        });
        const nextSess = {
          access_token: refreshed.access_token,
          refresh_token: refreshed.refresh_token,
          expires_at: Math.floor(Date.now() / 1000) + (refreshed.expires_in || 3600),
          user: refreshed.user,
        };
        setSession(nextSess);
        return nextSess.access_token;
      } catch (_) {
        setSession(null);
        return null;
      }
    }
    return sess.access_token;
  }

  async function signUp(email, password) {
    const res = await sbFetch("/auth/v1/signup", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    if (res && res.access_token) {
      setSession({
        access_token: res.access_token,
        refresh_token: res.refresh_token,
        expires_at: Math.floor(Date.now() / 1000) + (res.expires_in || 3600),
        user: res.user,
      });
    }
    return res;
  }

  async function signIn(email, password) {
    const res = await sbFetch("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    setSession({
      access_token: res.access_token,
      refresh_token: res.refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + (res.expires_in || 3600),
      user: res.user,
    });
    return res;
  }

  async function signOut() {
    const token = await ensureValidAccessToken();
    if (token) {
      try {
        await sbFetch("/auth/v1/logout", {
          method: "POST",
          headers: { Authorization: "Bearer " + token },
        });
      } catch (_) {
        // Ignore network errors on signOut; always clear local session
      }
    }
    setSession(null);
  }

  function randomSlug(len) {
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    const bytes = new Uint8Array(len || 7);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => chars[b % chars.length]).join("");
  }

  function readLocalPages() {
    try {
      const list = JSON.parse(localStorage.getItem(LOCAL_PAGES_KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (_) {
      return [];
    }
  }

  function writeLocalPages(list) {
    localStorage.setItem(LOCAL_PAGES_KEY, JSON.stringify(list));
  }

  async function createPage(record) {
    const cfg = getSupabaseConfig();
    const slug = randomSlug(7);

    if (!cfg.enabled) {
      const list = readLocalPages();
      const page = {
        id: Date.now(),
        slug,
        title: record.title,
        subtitle: record.subtitle,
        logo_url: record.logo_url || "",
        theme_preset: record.theme_preset,
        theme_config: record.theme_config || {},
        links: record.links.map((l, idx) => ({
          position: idx + 1,
          label: l.label,
          url: l.url,
        })),
        created_at: new Date().toISOString(),
      };
      list.unshift(page);
      writeLocalPages(list);
      return page;
    }

    const token = await ensureValidAccessToken();
    const sess = getSession();
    if (!token || !sess || !sess.user) {
      throw new Error("Please log in first to save a page.");
    }

    const insertedPages = await sbFetch("/rest/v1/pages", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        Prefer: "return=representation",
      },
      body: JSON.stringify({
        slug,
        user_id: sess.user.id,
        title: record.title,
        subtitle: record.subtitle,
        logo_url: record.logo_url || "",
        theme_preset: record.theme_preset,
        theme_json: record.theme_config || {},
      }),
    });

    const created = Array.isArray(insertedPages) ? insertedPages[0] : insertedPages;
    const linkRows = record.links.map((l, idx) => ({
      page_id: created.id,
      position: idx + 1,
      label: l.label,
      url: l.url,
    }));

    await sbFetch("/rest/v1/page_links", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        Prefer: "return=minimal",
      },
      body: JSON.stringify(linkRows),
    });

    return {
      id: created.id,
      slug: created.slug,
      title: created.title,
      subtitle: created.subtitle,
      logo_url: created.logo_url || "",
      theme_preset: created.theme_preset,
      theme_config: created.theme_json || {},
      links: linkRows.map(({ position, label, url }) => ({ position, label, url })),
      created_at: created.created_at,
    };
  }

  async function getPageBySlug(slug) {
    const cfg = getSupabaseConfig();
    if (!cfg.enabled) {
      const list = readLocalPages();
      return list.find((p) => p.slug === slug) || null;
    }

    const rows = await sbFetch(
      `/rest/v1/pages?slug=eq.${encodeURIComponent(slug)}&select=id,slug,title,subtitle,logo_url,theme_preset,theme_json,created_at,page_links(position,label,url)`
    );
    if (!rows || !rows.length) return null;
    const row = rows[0];
    const links = (row.page_links || []).slice().sort((a, b) => a.position - b.position);
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      subtitle: row.subtitle,
      logo_url: row.logo_url || "",
      theme_preset: row.theme_preset || "rose",
      theme_config: row.theme_json || {},
      links,
      created_at: row.created_at,
    };
  }

  async function listMyPages() {
    const cfg = getSupabaseConfig();
    if (!cfg.enabled) {
      return readLocalPages().slice(0, 10);
    }

    const token = await ensureValidAccessToken();
    const sess = getSession();
    if (!token || !sess || !sess.user) return [];

    const rows = await sbFetch(
      `/rest/v1/pages?user_id=eq.${encodeURIComponent(sess.user.id)}&select=id,slug,title,subtitle,theme_preset,created_at,page_links(position)&order=id.desc&limit=12`,
      { headers: { Authorization: "Bearer " + token } }
    );
    return (rows || []).map((r) => ({
      id: r.id,
      slug: r.slug,
      title: r.title,
      subtitle: r.subtitle,
      theme_preset: r.theme_preset,
      links: r.page_links || [],
      created_at: r.created_at,
    }));
  }

  async function deletePage(id) {
    const cfg = getSupabaseConfig();
    if (!cfg.enabled) {
      const list = readLocalPages().filter((p) => p.id !== id);
      writeLocalPages(list);
      return;
    }

    const token = await ensureValidAccessToken();
    if (!token) throw new Error("Please log in first.");
    await sbFetch(`/rest/v1/pages?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer " + token },
    });
  }

  global.AppStore = {
    getSupabaseConfig,
    saveSupabaseConfig,
    getSession,
    signUp,
    signIn,
    signOut,
    createPage,
    getPageBySlug,
    listMyPages,
    deletePage,
  };
})(window);
