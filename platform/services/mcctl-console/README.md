# mcctl-console

Web-based management console for Minecraft server infrastructure.

## Tech Stack

- **Framework**: Next.js 14 (App Router)
- **Language**: TypeScript 5.x
- **UI Library**: MUI (Material-UI) 5.x
- **Styling**: Tailwind CSS 3.x
- **State Management**: React Query (TanStack) 5.x
- **Testing**: Vitest + React Testing Library + Playwright

## Getting Started

```bash
# Install dependencies
pnpm install

# Start development server
pnpm dev

# Build for production
pnpm build

# Start production server
pnpm start
```

## Scripts

| Script | Description |
|--------|-------------|
| `pnpm dev` | Start development server on port 5000 |
| `pnpm build` | Build for production |
| `pnpm start` | Start production server |
| `pnpm lint` | Run ESLint |
| `pnpm type-check` | Run TypeScript type checking |
| `pnpm test` | Run unit tests |
| `pnpm test:e2e` | Run E2E tests with Playwright |

## Architecture

This project follows **Hexagonal Architecture (Ports & Adapters)** pattern.

```
src/
├── app/              # Next.js App Router (Pages)
├── components/       # React UI Components
├── hooks/            # Custom React Hooks
├── services/         # Application Layer (Use Cases)
├── ports/            # Application Layer (Interfaces)
├── adapters/         # Infrastructure Layer (Implementations)
├── lib/              # Utilities and Providers
├── theme/            # MUI Theme Configuration
└── types/            # TypeScript Type Definitions
```

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `MCCTL_API_URL` | mcctl-api internal URL | `http://localhost:5001` |
| `MCCTL_API_KEY` | API Key for authentication | (required) |
| `NEXT_PUBLIC_APP_URL` | App base URL | `http://localhost:5000` |

## Kubernetes console authentication

Run one console replica with the Recreate strategy and a dedicated ReadWriteOnce claim in the console namespace. Keep the API's management claim separate. The initializer and server must use the same UID and writable directory.

1. Set `MCCTL_RUNTIME=kubernetes` and `DATABASE_URL=/var/lib/mcctl-console/mcctl.db` in both containers. Mount the console claim at `/var/lib/mcctl-console`.
2. Mount a read-only Secret in the init container only. Set `MCCTL_BOOTSTRAP_DIR` to that absolute directory. Supply `email` and `password` files. The password must contain 8–128 characters with uppercase and lowercase letters and a digit.
3. Run `node bin/bootstrap.mjs` from the console package with its runtime dependencies installed. Exit code 0 means the administrator was created or already exists. Existing accounts, credentials, sessions and server permissions are preserved. An invalid Secret on first use, a database error or an existing user database without an administrator returns 1. Resolve the reported condition before starting the console.
4. Give the application a stable `BETTER_AUTH_SECRET` from a separate Secret and set `BETTER_AUTH_BASE_URL` to the external console URL. Sign in there and manage users through the web console. External `mcctl console init` and `mcctl console user` commands are disabled in this mode.

Back up the claim and signing secret before upgrades. Changing the bootstrap Secret does not reset an existing password.

## Documentation

- [Website](https://www.mirolab.dev/mcctl/)
- [Full Documentation](https://minecraft-server-manager.readthedocs.io/)
