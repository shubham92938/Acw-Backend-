# Connecting the existing frontend to this API

**The frontend repository has not been modified.** Everything below describes how
it can later be wired up, module by module, without changing the ACW branding or
the existing public pages.

## 1. Ground rules

- Keep every "preview / not sent / unverified" label until the corresponding
  backend action is real. Do not replace honest copy with optimistic copy.
- Replace `src/workspace/sampleData.js` usage with API fetches, but keep the
  fictional seeds available (clearly labelled) for demos.
- The frontend's `id` strings (`sample-customer-1`) become Mongo ObjectId
  strings; the shape is otherwise close, so components need minimal changes.
- Frontend filtering stays for UX, but **every** list comes pre-scoped by role
  from the server.

## 2. Environment

Frontend `.env`:

```
VITE_API_BASE_URL=https://api.acw.example/api/v1
```

Requests must include the access token header. The refresh cookie is set by the
API for `/api/v1/auth` and sent automatically by the browser
(`credentials: 'include'` — required even same-origin for clarity).

## 3. Minimal API client

```js
// src/api/client.js  (proposed — not committed to the frontend repo)
const BASE = import.meta.env.VITE_API_BASE_URL;

let accessToken = null;
export const setAccessToken = token => { accessToken = token; };

export class ApiError extends Error {
  constructor(body, status) {
    super(body?.error?.message || 'Request failed');
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
    this.requestId = body?.error?.requestId;
  }
}

async function request(path, { method = 'GET', body, form, retry = true } = {}) {
  const headers = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (body) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: form ?? (body ? JSON.stringify(body) : undefined)
  });

  if (response.status === 401 && retry && accessToken) {
    const refreshed = await fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' });
    if (refreshed.ok) {
      const data = await refreshed.json();
      setAccessToken(data.data.accessToken);
      return request(path, { method, body, form, retry: false });
    }
  }

  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(payload, response.status);
  return payload;
}

export const api = {
  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/auth/me'),
  customers: query => request(`/customers?${new URLSearchParams(query)}`),
  customer: id => request(`/customers/${id}`),
  projects: query => request(`/projects?${new URLSearchParams(query)}`),
  project: id => request(`/projects/${id}`),
  upload: (formData) => request('/files', { method: 'POST', form: formData }),
  files: query => request(`/files?${new URLSearchParams(query)}`),
  download: async (id) => {
    const res = await fetch(`${BASE}/files/${id}/download`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      credentials: 'include'
    });
    if (!res.ok) throw ApiError(await res.json(), res.status);
    return res.blob(); // then URL.createObjectURL(blob)
  }
};
```

## 4. Screen-by-screen mapping

| Frontend screen (`src/workspace/…`) | Replaces | API |
| --- | --- | --- |
| Login (to be added before `/erp`) | nothing | `POST /auth/login`, `GET /auth/me` |
| `Dashboard.jsx` metrics | `records.projects.length` etc. | `GET /projects?limit=1` (use `meta.total`), `GET /customers?limit=1` |
| `Workspace.jsx` customers table/cards | `records.customers` | `GET /customers` |
| Customer detail / workspace | `customerProjectData()` | `GET /customers/:id` then per-project `GET /projects/:id` |
| Projects table | `records.projects` | `GET /projects` |
| Stages / timeline | `records.stages` | `GET /projects/:id/stages` |
| `ProjectFiles.jsx`, `DrawingLibrary.jsx` | in-memory files | `POST /files`, `GET /files/projects/:id`, `GET /files/:id/download` |
| `GlobalSearch.jsx` | local filter | call list endpoints with `?search=` (do **not** build a client-side index of everything) |
| Materials / site / labour / finance screens (later phases) | preview records | endpoints not yet built — leave the preview banner |

### Important behavioural changes once wired

1. **`fileProblem()` / `projectFileValidation.js`** — keep client-side
   validation for fast feedback; the server re-validates everything (magic bytes,
   size, category). Show `error.details[].message` when the server rejects.
2. **Role-aware UI** — call `GET /auth/me` after login and hide modules the role
   cannot use. Hiding is cosmetic; the server enforces access regardless.
3. **Object URLs** — the current code previews `File` objects with
   `URL.createObjectURL`. After upload, download the authorized blob and use the
   returned `downloadUrl` through the API client (never a direct storage URL).
4. **The "Clear preview / Restore samples" controls** should be removed or
   limited to demo builds once real data is connected — they must never be able
   to delete server records.

## 5. Suggested order of integration

1. Login screen + token handling + role-aware navigation.
2. Customers list/detail and projects list/detail (read-only first).
3. Project files and drawings (upload/download).
4. Enquiries — **after** the enquiry rules in `docs/DECISIONS.md` are agreed.
5. Materials → site → labour → finance, each after its rules are signed off.

## 6. What must stay honest in the UI

Until the corresponding backend exists, these strings are correct and should not
be removed:

- "Frontend preview: submissions are not connected."
- "Not sent or saved by this website."
- "Illustrative; no message was sent or delivery recorded."
- "Draft interface only. Totals … are not calculated or issued."
- "These actions do not record a real approval."

When a module gains a real API, replace the preview copy with accurate,
specific wording (for example "Saved to your workspace" — only if it truly was)
and add a test asserting the API call happened.
