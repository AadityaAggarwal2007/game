# Galaxy Siege

An endless neon browser shooter built with Next.js, React, TypeScript, and Canvas.

## Local development

```bash
pnpm install
pnpm dev
```

Open `http://localhost:3000`.

## Deploy to Vercel

1. Upload this entire folder to the root of a GitHub repository.
2. In Vercel, select **Add New → Project** and import that repository.
3. Vercel will detect **Next.js** automatically. Leave the root directory as `.` and keep all build settings at their defaults.
4. Select **Deploy**. No environment variables or backend are required for this version.

The current game stores the player's personal best in browser storage. Online accounts and a shared leaderboard can be added later without changing the core game engine.
