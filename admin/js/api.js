const BASE = '/api/v1/admin';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function api(method, url, body, opts = {}) {
  let res;
  try {
    res = await fetch(BASE + url, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined && !opts.raw ? { 'Content-Type': 'application/json' } : opts.headers,
      body: body === undefined ? undefined : opts.raw ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Pas de connexion avec le serveur. Vérifiez votre internet et réessayez.');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* reponse inattendue : message generique ci-dessous */ }
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/auth/')) window.dispatchEvent(new Event('session-expired'));
    throw new ApiError(res.status, data?.error || 'Une erreur est survenue. Réessayez.');
  }
  // le contenu a change : la console met a jour l'indicateur « a publier »
  if (method !== 'GET' && /^\/(slides|programmes|events|agenda|members|member-categories|partners|content|settings|media|publish)/.test(url)) {
    window.dispatchEvent(new Event('content-changed'));
  }
  return data;
}

export const get = (u) => api('GET', u);
export const post = (u, b) => api('POST', u, b ?? {});
export const patch = (u, b) => api('PATCH', u, b);
export const put = (u, b) => api('PUT', u, b);
export const del = (u) => api('DELETE', u);

// envoi d'une video avec avancement (fetch ne sait pas le mesurer)
export function uploadVideo(file, alt, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE}/media/video?${new URLSearchParams({ name: file.name, alt })}`);
    xhr.setRequestHeader('Content-Type', 'video/mp4');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* message generique */ }
      if (xhr.status === 201) { window.dispatchEvent(new Event('content-changed')); resolve(data); }
      else reject(new ApiError(xhr.status, data?.error || 'La vidéo n’a pas pu être envoyée.'));
    };
    xhr.onerror = () => reject(new ApiError(0, 'Envoi interrompu. Vérifiez la connexion et réessayez.'));
    xhr.send(file);
  });
}

export function upload(file, alt = '') {
  const q = new URLSearchParams({ name: file.name, alt });
  return api('POST', `/media?${q}`, file, { raw: true, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
}
