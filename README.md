# 🚀 Nebula AI — Vercel Deploy Guide

## Architecture
```
User Browser → /api/gemini (Vercel Server) → Google Gemini API
```
API Key **sirf Vercel server pe** hai. GitHub repo mein koi key nahi.

---

## Deploy Steps (5 minutes)

### Step 1 — Files
Apne GitHub repo mein yeh structure banao:
```
your-repo/
├── api/
│   └── gemini.js        ← proxy file (diya hua)
├── vercel.json          ← config file (diya hua)
└── index.html           ← Nebula AI HTML
```

### Step 2 — Vercel Deploy
1. [vercel.com](https://vercel.com) pe jao → GitHub se login karo
2. **"New Project"** → apna repo select karo → **Deploy**

### Step 3 — Environment Variable (MOST IMPORTANT)
1. Vercel Dashboard → apna project → **Settings** → **Environment Variables**
2. Add karo:
   - **Name:** `GEMINI_API_KEY`
   - **Value:** `AIzaSy...` (tumhara Gemini key)
3. **Save** → Project **Redeploy** karo

### Step 4 — PROXY_URL Update
`index.html` mein yeh line dhundho (line ~1017):
```js
const PROXY_URL = '/api/gemini';
```
Isko apne Vercel URL se update karo:
```js
const PROXY_URL = 'https://YOUR-PROJECT.vercel.app/api/gemini';
```

---

## Naya Gemini Key
[aistudio.google.com/apikey](https://aistudio.google.com/apikey) → Create API Key

---

## Security Features
- ✅ API Key sirf Vercel server pe — browser mein kabhi nahi aati
- ✅ GitHub repo mein koi secret nahi
- ✅ Rate limiting: 60 requests/min per IP (server-side)
- ✅ Model whitelist: sirf allowed models accept hote hain
- ✅ CORS protected

---

Made with ❤️ by Krishna (Aniruddha)
