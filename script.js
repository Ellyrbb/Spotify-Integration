const clientId = "87f56d94c96f4ed5b139b2a01be5d8b7";  // Replace with your Spotify Client ID
const redirectUri = "http://127.0.0.1:5500/index.html"; // Must match your Spotify app settings
const authEndpoint = "https://accounts.spotify.com/authorize";
const tokenEndpoint = "https://accounts.spotify.com/api/token";
const scopes = ["playlist-read-private", "user-read-email"];

const loginButton = document.getElementById("loginBtn");
const playlistContainer = document.getElementById("playlist");

// Keep last playlists payload to allow returning from track view
let lastPlaylistsData = null;

// Utility: base64-url encode
function base64UrlEncode(buffer) {
  return btoa(String.fromCharCode.apply(null, new Uint8Array(buffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// Create a random code verifier
function createCodeVerifier(length = 128) {
  const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
  let value = "";
  for (let i = 0; i < length; i++) {
    value += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return value;
}

// Create a code challenge from the verifier
async function createCodeChallenge(codeVerifier) {
  const encoder = new TextEncoder();
  const data = encoder.encode(codeVerifier);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return base64UrlEncode(digest);
}

function saveToken(tokenResponse) {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + (tokenResponse.expires_in || 3600);
  const stored = {
    access_token: tokenResponse.access_token,
    refresh_token: tokenResponse.refresh_token,
    token_type: tokenResponse.token_type,
    scope: tokenResponse.scope,
    expires_at: expiresAt
  };
  sessionStorage.setItem("spotify_token", JSON.stringify(stored));
  return stored;
}

function getStoredToken() {
  const raw = sessionStorage.getItem("spotify_token");
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed.access_token) return null;
    if (Math.floor(Date.now() / 1000) >= (parsed.expires_at || 0)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function createRandomState(length = 16) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let value = "";
  for (let i = 0; i < length; i++) value += chars.charAt(Math.floor(Math.random() * chars.length));
  return value;
}

async function beginLogin() {
  const codeVerifier = createCodeVerifier();
  const codeChallenge = await createCodeChallenge(codeVerifier);
  const state = createRandomState();
  // Use localStorage so it survives cross-site redirects reliably
  localStorage.setItem("spotify_code_verifier", codeVerifier);
  localStorage.setItem("spotify_auth_state", state);

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: scopes.join(" "),
    code_challenge_method: "S256",
    code_challenge: codeChallenge,
    show_dialog: "false",
    state
  });
  window.location.assign(`${authEndpoint}?${params.toString()}`);
}

async function exchangeCodeForToken(code) {
  const codeVerifier = localStorage.getItem("spotify_code_verifier") || sessionStorage.getItem("spotify_code_verifier");
  if (!codeVerifier) throw new Error("Missing PKCE code_verifier");

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: "authorization_code",
    code: code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier
  });

  const response = await fetch(tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Token exchange failed: ${response.status} ${text}`);
  }
  const tokenResponse = await response.json();
  // Clear PKCE artifacts
  localStorage.removeItem("spotify_code_verifier");
  sessionStorage.removeItem("spotify_code_verifier");
  localStorage.removeItem("spotify_auth_state");
  return saveToken(tokenResponse);
}

async function fetchPlaylists(accessToken) {
  const response = await fetch("https://api.spotify.com/v1/me/playlists", {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Failed to fetch playlists: ${response.status} ${text}`);
  }
  return response.json();
}

function renderPlaylists(data) {
  playlistContainer.innerHTML = "";
  lastPlaylistsData = data;
  if (!data.items || data.items.length === 0) {
    const p = document.createElement("p");
    p.textContent = "No playlists found.";
    playlistContainer.appendChild(p);
    return;
  }
  data.items.forEach(playlist => {
    const div = document.createElement("div");
    div.classList.add("track", "playlist-item");
    div.dataset.playlistId = playlist.id;
    const imageUrl = (playlist.images && playlist.images[0] && playlist.images[0].url) ? playlist.images[0].url : "";
    div.innerHTML = `
      <img src="${imageUrl}" alt="cover">
      <p>${playlist.name}</p>
    `;
    playlistContainer.appendChild(div);
  });
}

async function fetchPlaylistTracks(accessToken, playlistId) {
  const response = await fetch(`https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/tracks`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Failed to fetch tracks: ${response.status} ${text}`);
  }
  return response.json();
}

function formatArtists(artists) {
  if (!Array.isArray(artists)) return "";
  return artists.map(a => a && a.name ? a.name : "").filter(Boolean).join(", ");
}

function renderTracksView(playlistMeta, tracksData) {
  playlistContainer.innerHTML = "";

  const backBtn = document.createElement("button");
  backBtn.textContent = "← Back to Playlists";
  backBtn.addEventListener("click", () => {
    if (lastPlaylistsData) {
      renderPlaylists(lastPlaylistsData);
    }
  });
  playlistContainer.appendChild(backBtn);

  const header = document.createElement("h2");
  header.textContent = playlistMeta && playlistMeta.name ? playlistMeta.name : "Tracks";
  playlistContainer.appendChild(header);

  const items = (tracksData && tracksData.items) ? tracksData.items : [];
  if (items.length === 0) {
    const p = document.createElement("p");
    p.textContent = "No tracks in this playlist.";
    playlistContainer.appendChild(p);
    return;
  }

  items.forEach(item => {
    const track = item && item.track ? item.track : null;
    if (!track) return;
    const div = document.createElement("div");
    div.classList.add("track");
    const imageUrl = (track.album && track.album.images && track.album.images[0] && track.album.images[0].url) ? track.album.images[0].url : "";
    const artistNames = formatArtists(track.artists || []);
    div.innerHTML = `
      <img src="${imageUrl}" alt="cover">
      <p>${track.name} — ${artistNames}</p>
    `;
    playlistContainer.appendChild(div);
  });
}

async function handleAppStart() {
  try {
    const stored = getStoredToken();
    if (stored) {
      loginButton.style.display = "none";
      const data = await fetchPlaylists(stored.access_token);
      renderPlaylists(data);
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const error = params.get("error");
    const returnedState = params.get("state");
    const expectedState = localStorage.getItem("spotify_auth_state");
    if (error) throw new Error(error);

    if (code) {
      // If the browser lost storage during redirect, silently re-initiate PKCE once
      const hasVerifier = !!(localStorage.getItem("spotify_code_verifier") || sessionStorage.getItem("spotify_code_verifier"));
      if (!hasVerifier) {
        const hasRetried = sessionStorage.getItem("spotify_pkce_retry");
        if (!hasRetried) {
          // Prevent loops, clear URL then retry login silently
          sessionStorage.setItem("spotify_pkce_retry", "1");
          const newUrl = new URL(window.location.href);
          newUrl.searchParams.delete("code");
          newUrl.searchParams.delete("state");
          window.history.replaceState({}, document.title, newUrl.toString());
          beginLogin();
          return;
        }
      }
      if (expectedState && returnedState && expectedState !== returnedState) {
        throw new Error("State mismatch. Please try logging in again.");
      }
      loginButton.style.display = "none";
      const tokenData = await exchangeCodeForToken(code);
      // Clean the URL (remove code param)
      const newUrl = new URL(window.location.href);
      newUrl.searchParams.delete("code");
      newUrl.searchParams.delete("state");
      window.history.replaceState({}, document.title, newUrl.toString());

      const data = await fetchPlaylists(tokenData.access_token);
      renderPlaylists(data);
      return;
    }

    // Not authenticated
    loginButton.style.display = "inline-block";
  } catch (e) {
    loginButton.style.display = "inline-block";
    playlistContainer.innerHTML = `<p>${e.message}</p>`;
  }
}

loginButton.addEventListener("click", () => {
  beginLogin();
});

handleAppStart();

// Handle clicking on a playlist to show its tracks
playlistContainer.addEventListener("click", async (event) => {
  const target = event.target.closest('.playlist-item');
  if (!target || !playlistContainer.contains(target)) return;
  try {
    const token = getStoredToken();
    if (!token) throw new Error("Please login again.");
    const playlistId = target.dataset.playlistId;
    const playlistMeta = (lastPlaylistsData && Array.isArray(lastPlaylistsData.items))
      ? lastPlaylistsData.items.find(p => p.id === playlistId)
      : null;
    const tracks = await fetchPlaylistTracks(token.access_token, playlistId);
    renderTracksView(playlistMeta, tracks);
  } catch (e) {
    playlistContainer.innerHTML = `<p>${e.message}</p>`;
  }
});
