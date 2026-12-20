// Client-side access deterrent only: the planner files remain public on GitHub Pages.
(function () {
  'use strict';
  const CLIENT_ID = '1532243938461745333';
  const GUILD_ID = '1490874847612502119';
  const ROLE_ID = '1580431884817534986';
  const GRAND_ELDER_ROLE_ID = '1490875616441143386';
  const REDIRECT = 'https://lorddy.me/gvg-planner-v2/';
  const TOKEN_URL = 'https://discord.com/api/oauth2/token';
  const TOKEN_KEY = 'aethersea.gvg.discord.tokens';
  const FLOW_KEY = 'aethersea.gvg.discord.flow';
  const SHARE_KEY = 'aethersea.gvg.discord.share';
  const status = document.getElementById('auth-status');
  const login = document.getElementById('auth-login');
  const retry = document.getElementById('auth-retry');
  const forget = document.getElementById('auth-forget');
  const gate = document.getElementById('auth-gate');
  const scripts = [
    'i18n.js?v=2026121903', 'icons.js?v=2026112215', 'data.js?v=2026121903',
    'roads.js?v=2026112215', 'plan-files.js?v=2026122005',
    'step-graph.js?v=2026122005', 'plan-link.js?v=2026122006', 'app.js?v=2026122008',
  ];
  let started = false;

  function show(message, options) {
    status.textContent = message;
    login.hidden = !options?.login;
    retry.hidden = !options?.retry;
    forget.hidden = !options?.forget;
  }
  function clearTokens() { localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(FLOW_KEY); }
  function tokenData() {
    try {
      const value = JSON.parse(localStorage.getItem(TOKEN_KEY));
      return value && typeof value.access_token === 'string' && typeof value.expires_at === 'number' ? value : null;
    } catch (err) { return null; }
  }
  function base64url(bytes) {
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function randomString() { return base64url(crypto.getRandomValues(new Uint8Array(32))); }
  async function startLogin() {
    try {
      const state = randomString(), verifier = randomString();
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      sessionStorage.setItem(FLOW_KEY, JSON.stringify({ state, verifier, created: Date.now() }));
      if (location.hash.startsWith('#plan=') && location.hash.length <= 12000) sessionStorage.setItem(SHARE_KEY, location.hash);
      else sessionStorage.removeItem(SHARE_KEY);
      const url = new URL('https://discord.com/oauth2/authorize');
      url.search = new URLSearchParams({ client_id: CLIENT_ID, response_type: 'code', redirect_uri: REDIRECT,
        scope: 'guilds.members.read', state, code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: 'S256' }).toString();
      location.assign(url.toString());
    } catch (err) { show('Could not start Discord login. Please use HTTPS and try again.', { login: true }); }
  }
  async function requestToken(params) {
    const response = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, ...params }), credentials: 'omit' });
    if (!response.ok) {
      const error = new Error('Discord token request failed'); error.status = response.status; throw error;
    }
    const data = await response.json();
    if (typeof data.access_token !== 'string' || !Number.isFinite(Number(data.expires_in)) || Number(data.expires_in) <= 0) throw new Error('Invalid Discord token response');
    const value = { access_token: data.access_token, refresh_token: typeof data.refresh_token === 'string' ? data.refresh_token : '',
      expires_at: Date.now() + Number(data.expires_in) * 1000 };
    localStorage.setItem(TOKEN_KEY, JSON.stringify(value));
    return value;
  }
  async function refresh(tokens) {
    if (!tokens.refresh_token) { clearTokens(); return null; }
    try { return await requestToken({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }); }
    catch (err) {
      if (err.status === 400 || err.status === 401) { clearTokens(); return null; }
      throw err;
    }
  }
  async function loadPlanner() {
    if (started) return;
    started = true;
    gate.hidden = true; document.body.classList.remove('auth-locked');
    try {
      for (const src of scripts) await new Promise((resolve, reject) => {
        const script = document.createElement('script'); script.src = src;
        script.onload = resolve; script.onerror = () => reject(new Error('Could not load planner files.'));
        document.body.appendChild(script);
      });
    } catch (err) {
      document.body.classList.add('auth-locked'); gate.hidden = false; throw err;
    }
  }
  async function checkAccess(tokens, refreshed) {
    if (!tokens) { show('Log in with Discord to check your server membership and role.', { login: true }); return; }
    if (tokens.expires_at <= Date.now() + 30000) {
      tokens = await refresh(tokens);
      if (!tokens) { show('Your Discord session has expired. Please log in again.', { login: true }); return; }
      refreshed = true;
    }
    const response = await fetch('https://discord.com/api/v10/users/@me/guilds/' + GUILD_ID + '/member', {
      headers: { Authorization: 'Bearer ' + tokens.access_token }, credentials: 'omit', cache: 'no-store',
    });
    if (response.status === 401 && !refreshed) {
      const renewed = await refresh(tokens);
      if (renewed) return checkAccess(renewed, true);
      show('Your Discord session has expired. Please log in again.', { login: true }); return;
    }
    if (response.status === 401) { clearTokens(); show('Your Discord session has expired. Please log in again.', { login: true }); return; }
    if (response.status === 403 || response.status === 404) {
      show('Access denied. Join the Aethersea Discord and make sure you have the required role.', { retry: true, forget: true }); return;
    }
    if (!response.ok) throw new Error('Discord membership check failed');
    const member = await response.json();
    if (!Array.isArray(member.roles) || !member.roles.includes(ROLE_ID)) {
      show('Access denied. Your Discord account does not have the required role.', { retry: true, forget: true }); return;
    }
    window.GVG_ACCESS = Object.freeze({ canExport: member.roles.includes(GRAND_ELDER_ROLE_ID) });
    show('Access verified. Loading the planner…', {});
    await loadPlanner();
  }
  async function init() {
    show('Checking Discord access…', {});
    try {
      const url = new URL(location.href), code = url.searchParams.get('code'), error = url.searchParams.get('error');
      if (code || error) {
        const state = url.searchParams.get('state'), issuer = url.searchParams.get('iss');
        url.searchParams.delete('code'); url.searchParams.delete('state'); url.searchParams.delete('iss');
        url.searchParams.delete('error'); url.searchParams.delete('error_description');
        history.replaceState(null, '', url.pathname + url.search + url.hash);
        let flow = null;
        try { flow = JSON.parse(sessionStorage.getItem(FLOW_KEY)); } catch (err) { /* invalid flow */ }
        sessionStorage.removeItem(FLOW_KEY);
        const shared = sessionStorage.getItem(SHARE_KEY);
        sessionStorage.removeItem(SHARE_KEY);
        if (flow && state && state === flow.state && shared && shared.startsWith('#plan=') && shared.length <= 12000) {
          history.replaceState(null, '', url.pathname + url.search + shared);
        }
        if (error) { show('Discord authorization was cancelled or denied.', { login: true }); return; }
        if (!flow || !state || state !== flow.state || !flow.verifier || Date.now() - flow.created > 600000 || (issuer && issuer !== 'https://discord.com')) {
          show('The Discord login request expired or could not be verified. Please try again.', { login: true }); return;
        }
        const tokens = await requestToken({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: flow.verifier });
        await checkAccess(tokens, false); return;
      }
      await checkAccess(tokenData(), false);
    } catch (err) {
      show('Unable to verify Discord access right now. Check your connection and try again.', { retry: true, forget: !!tokenData() });
      console.error('Discord access check failed:', err.message);
    }
  }
  login.addEventListener('click', startLogin);
  retry.addEventListener('click', () => { if (started) location.reload(); else init(); });
  forget.addEventListener('click', () => { clearTokens(); show('Log in with another Discord account.', { login: true }); });
  document.getElementById('auth-logout').addEventListener('click', () => { clearTokens(); location.reload(); });
  init();
})();
