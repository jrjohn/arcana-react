# Arcana React

> Enterprise-grade React reference architecture implementing Clean Architecture, Offline-First design, and MVVM Input/Output/Effect pattern.

[![React](.github/badges/react-19-3-1-61dafb-e01a63b2.svg)](https://react.dev/)
[![TypeScript](.github/badges/typescript-6-0-3-3178c6-eda2b83b.svg)](https://www.typescriptlang.org/)
[![Vite](.github/badges/vite-8-4-5-646cff-a66e2c7c.svg)](https://vitejs.dev/)

<!-- agent-managed badges START -->
<p align="center">
  <a href="https://arcana.boo/sonarqube/dashboard?id=react-app"><img src=".github/badges/quality-gate-ok-brightgreen-7365c32e.svg" alt="Quality Gate"></a>
  <a href="https://arcana.boo/jenkins/job/react-app-pipeline-mb/job/main/"><img src=".github/badges/build-passing-brightgreen-f2a434e1.svg" alt="Build"></a>
</p>
<!-- agent-managed badges END -->
<!-- arch-rank START -->
<p align="center">
  <img src=".github/badges/arch-qube-100-100-blue-2f391344.svg" alt="arch-qube">
  <img src=".github/badges/grade-a-brightgreen-1f1e6c73.svg" alt="Grade">
  <img src=".github/badges/arch-gate-pass-brightgreen-887cab17.svg" alt="Architecture Gate">
</p>
<!-- arch-rank END -->

## Start here

| Task | Command / rule |
|---|---|
| AI coding agents (Claude Code, Codex, Cursor, Copilot, Gemini) | Read [`AGENTS.md`](AGENTS.md) first — it is the single source of the layering rules. A task is not done until `tools/arch-check.sh` exits 0. |
| New product | `tools/new-app.sh <app-name> <dest-dir>` — copies the full layered skeleton + `AGENTS.md` + checks and installs the git hooks. Do **not** copy individual folders into a new project: the rules and checks would not come along. |
| New feature | `tools/new-feature.sh <FeatureName>` |
| Fresh clone of this repo | Run `tools/install-hooks.sh` once (git does not install hooks on clone). |
| Architecture check | `tools/arch-check.sh` — needs Docker only; pulls the pinned arch-qube image (version in `tools/arch-qube.version`, kept current by Renovate) from public ghcr.io, no login. No Docker: use the `pipx` command in `AGENTS.md`. |
| No CI server needed | Run `tools/arch-check.sh` before every commit/PR (AI agents must run it before reporting done). If you do have CI, wire the same script in. |

## Key Features

Every item below is checked on each CI build against `docs/readme-claims.yaml` (arch-qube rule `readme-claims`): the code must be wired in and covered by a test.

- **Clean Architecture** - 4-layer separation (Core, Domain, Data, Presentation) with unidirectional dependencies
- **Offline-First Design** - 3-tier cache (Memory → LRU → IndexedDB) in front of the API; writes made offline, or that get no answer (timeout, lost connection), are queued in IndexedDB and sent later — see [Offline changes](#offline-changes) for the exact rules and limits
- **MVVM Input/Output/Effect** - Unidirectional Data Flow for predictable state
- **Type-Safe Navigation** - Centralized NavGraph with typed route builders
- **Dependency Injection** - React Context-based DI container with service tokens
- **Auth Token Management** - Bearer token from localStorage attached by an Axios interceptor (plain localStorage, not encrypted storage)
- **i18n** - 6 languages (en, zh, zh-TW, es, fr, de) via a self-written `I18nProvider` (no react-i18next); es, fr and de are only partly translated and show English for the rest
- **Theme System** - Light/Dark/System themes with CSS custom properties

### Known gaps

- The last writer wins: edits are not checked against changes other people made on the server, and a creation whose answer was lost can create the user twice (see [Offline changes](#offline-changes)).
- No rate limiting or request deduplication on the client.
- CSRF token is generated client-side (a real deployment needs a server-issued token).
- No APM / Sentry integration.

## Technology Stack

| Category | Technology |
|----------|------------|
| **Framework** | React 19 with TypeScript 6.0 |
| **Build Tool** | Vite 8.4 |
| **State Management** | React Hooks + useReducer (UDF pattern) |
| **Routing** | React Router 7 (react-router-dom) |
| **HTTP Client** | Axios with interceptors |
| **Caching** | In-memory Map + self-written LRU/TTL cache + IndexedDB through Dexie 4 |
| **Styling** | Bootstrap 5.3 |
| **i18n** | Self-written `I18nProvider` (React Context) |
| **Testing** | Vitest + React Testing Library |
| **Reactive Streams** | RxJS 7 |

## Project Structure

```
src/
├── App.tsx / main.tsx           # Composition root (providers, DI, root ErrorBoundary)
├── routes/                      # Route table (lazy-loaded pages, feature ErrorBoundary)
├── styles/  assets/  test/      # Global SCSS, static assets, test setup
└── app/
    ├── core/
    │   ├── constants/           # App-wide constants
    │   ├── di/                  # DI container, DIProvider, serviceConfig (composition root)
    │   ├── navigation/          # NavGraph route constants & helpers
    │   └── providers/           # Auth, Theme, I18n providers
    ├── domain/
    │   ├── entities/            # Models, AppError
    │   ├── services/            # Service interfaces, network status, sanitization
    │   └── validators/          # Business validation rules
    ├── data/
    │   ├── api/                 # Axios ApiService + CSRF interceptor
    │   ├── mappers/             # DTO ↔ Domain mappers
    │   ├── repositories/        # UserRepository (cache cascade + offline queue)
    │   ├── services/impl/       # Service implementations
    │   ├── storage/             # Memory / LRU / IndexedDB caches
    │   └── sync/                # OfflineSyncService (not wired, see below)
    └── presentation/
        ├── features/            # home, users (pages + viewmodels)
        ├── layout/              # header, sidebar, main-layout, right-panel
        └── shared/components/   # ErrorBoundary, LoadingSpinner
```

## Architecture Diagram

```mermaid
graph TB
    subgraph Presentation["Presentation Layer"]
        UI[React Components]
        VM[ViewModels<br/>Input/Output/Effect]
        Pages[Pages]
    end

    subgraph Domain["Domain Layer"]
        Entities[Entities & DTOs]
        DomainServices[Domain Services]
        Validators[Validators]
    end

    subgraph Data["Data Layer"]
        Repos[Repository Impl]
        Services[Service Impl]
        Cache[3-Tier Cache]
        API[API Service]
        Mappers[Mappers]
    end

    subgraph Core["Core Layer"]
        DI[DI Container]
        NavGraph[NavGraph]
        Providers[Providers]
        Constants[Constants]
    end

    subgraph External["External"]
        Backend[REST API]
        IndexedDB[(IndexedDB)]
        LocalStorage[(LocalStorage)]
    end

    UI --> VM
    VM --> DomainServices
    Pages --> VM


    Repos --> Cache
    Repos --> API
    Repos --> Mappers

    Services --> Repos

    Cache --> IndexedDB
    API --> Backend
    Providers --> LocalStorage

    DI --> Services
    VM --> DI
```

## MVVM Input/Output/Effect Pattern

The architecture implements a strict Unidirectional Data Flow pattern:

```mermaid
graph LR
    subgraph ViewModel
        Input[Input<br/>User Actions]
        Reducer[Reducer<br/>Pure Function]
        Output[Output<br/>Immutable State]
        Effect[Effect<br/>Side Effects]
    end

    UI[React Component] -->|dispatch| Input
    Input -->|action| Reducer
    Reducer -->|state| Output
    Output -->|render| UI
    Reducer -->|trigger| Effect
    Effect -->|navigation, toast| External[External Systems]
```

### Input Types (Discriminated Union)
```typescript
export type UserListInput =
  | { type: 'LOAD_USERS'; page?: number }
  | { type: 'REFRESH_USERS' }
  | { type: 'SET_SEARCH_QUERY'; query: string }
  | { type: 'CLEAR_SEARCH' }
  | { type: 'CHANGE_PAGE'; page: number }
  | { type: 'DELETE_USER'; user: User }
  | { type: 'DISMISS_ERROR' }
  | { type: 'DISMISS_SUCCESS' }
  | { type: 'NAVIGATE_TO_CREATE' }
  | { type: 'NAVIGATE_TO_DETAIL'; id: string }
```

### Output Types (Immutable State)
```typescript
export interface UserListOutput {
  users: User[]
  totalPages: number
  totalItems: number
  currentPage: number
  pageSize: number
  searchQuery: string
  // ... loading / error / computed fields, see userListViewModel.ts
}
```

### Effect Types (Side Effects)
```typescript
export type UserListEffect =
  | { type: 'NAVIGATE'; path: string }
  | { type: 'SHOW_TOAST'; message: string; variant: 'success' | 'error' }
  | { type: 'AUTO_DISMISS_SUCCESS'; delay: number }
```

## Caching Strategy (Memory → LRU → IndexedDB → API)

```mermaid
graph TD
    Request[Data Request] --> Memory{Memory Cache}
    Memory -->|Hit| Return[Return Data]
    Memory -->|Miss| LRU{LRU Cache}
    LRU -->|Hit| UpdateMemory[Update Memory] --> Return
    LRU -->|Miss| IDB{IndexedDB}
    IDB -->|Hit| UpdateLRU[Update LRU] --> UpdateMemory
    IDB -->|Miss| API[API Request]
    API -->|Success| UpdateIDB[Update IndexedDB] --> UpdateLRU
    API -->|No answer to a write| Pending[Queue the change in IndexedDB]
    Pending -->|back online, app start, timer| Sync[UserRepository.syncPendingOperations]
    Sync -->|refused with 4xx| Refused[Kept and shown: send again or discard]
```

Single-user lookups walk all three tiers; list queries skip the memory tier.

### Offline changes

| Situation | What happens |
|-----------|--------------|
| Create, edit or delete while offline, or the request times out or loses its connection | The change is stored in IndexedDB and the UI shows it at once. |
| When it is sent | When the browser reports that it is back online, when the app starts, and on a timer (30 s, doubling up to 5 min) after a failed attempt. Only while the app is open: there is no service worker. |
| No answer, HTTP 5xx, 408, 425 or 429 while sending | The change stays queued, however often it fails. |
| Any other HTTP 4xx while sending | The change is kept but not sent again by itself. The user list shows it with the reason and offers "Send again" and "Discard". A newer edit of the same user corrects it. |
| HTTP 4xx or 5xx on a write made online | Nothing is queued; the form shows the error. |
| Fresh data from the server | Never hides an unsent change: the change is laid over what the server sent. |
| Someone else changed the same user meanwhile | The queued fields overwrite the server's when they are sent (last writer wins). The API has no version or timestamp to detect it. The user form always submits all four fields. |
| A creation whose answer was lost | It is sent again and **can create the user twice**: the API has no idempotency key. Repeated edits and deletions are harmless. |
| List without a connection | Shows every user this browser has loaded, plus the unsent changes. It is kept for 30 days after the last online use. A user deleted by someone else stays in it until then. |

The default API (`reqres.in`) is a demo that accepts writes but does not store them, so the old values come back once the cache expires. Point the app at a real backend to keep changes.

### Cache Configuration (from `app.constants.ts` / storage services)
| Layer | Storage | TTL | Max Size |
|-------|---------|-----|----------|
| Memory | In-memory Map | none (evicted by size) | 100 items |
| LRU | Self-written LRU | 5 min (lists: 1 min) | 500 items |
| IndexedDB | Browser DB | users 1 h, lists 1 min, offline list 30 days | browser quota |
| API | Network | - | - |

## Dependency Injection

The architecture uses a React Context-based DI container:

```typescript
// Container definition
export const ServiceTokens = {
  UserService: 'UserService',
} as const

// Service registration (composition root)
export function configureServices(container: DIContainer): void {
  container.register(ServiceTokens.UserService, userService)
}

// Usage in ViewModels
export function useUserListViewModel() {
  const userService = useUserService()  // DI hook
  // ...
}
```

## Type-Safe Navigation (NavGraph)

```typescript
// src/app/core/navigation/navGraph.ts — single source of route paths
export const Routes = {
  ROOT: '/',
  HOME: '/home',
  USERS: '/users',
  USER_NEW: '/users/new',
  USER_DETAIL: '/users/:id',
  USER_EDIT: '/users/:id/edit',
  // ... projects/tasks/etc. are placeholder pages
} as const

buildPath(Routes.USER_DETAIL, { id: user.id })   // '/users/42'
```

## Internationalization

Self-written `I18nProvider` (React Context, `src/app/core/providers/I18nProvider.tsx`), 176 English keys (counted 2026-12-26). Keys a language lacks fall back as shown:

| Language | Code | Translated |
|----------|------|------------|
| English | en | all |
| Simplified Chinese | zh | all |
| Traditional Chinese | zh-TW | partly; the rest is Simplified Chinese |
| Spanish | es | 23 keys; the rest is English |
| French | fr | 23 keys; the rest is English |
| German | de | 23 keys; the rest is English |

## Getting Started

### Prerequisites

- Node.js (CI builds on `node:26-alpine`)
- npm (the repo ships `package-lock.json`)

### Installation

```bash
git clone https://github.com/jrjohn/arcana-react.git
cd arcana-react
npm ci
npm run dev
```

### Available Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start development server |
| `npm run build` | Type-check and build for production |
| `npm run preview` | Preview production build |
| `npm test` | Run tests (watch mode) |
| `npm run test:run` | Run tests once |
| `npm run test:coverage` | Run tests with coverage |
| `npm run lint` | Lint code; Jenkins fails the build on an error |

## Testing

```bash
npm run test:coverage
# CI runs the same thing in Docker:
docker compose -f docker-compose.test.yml run --build test
```

### Test Results

Measured 2026-12-28 with `vitest run --coverage` (Node 24): **41 test files, 839 tests, all passing**.

| Metric | Coverage |
|--------|----------|
| Statements | 94.9% |
| Branches | 89.9% |
| Functions | 92.0% |
| Lines | 95.3% |

There are no E2E / Playwright tests yet.

## Security Features

- **CSRF Protection**: Token-based protection for state-changing requests (POST, PUT, PATCH, DELETE); token is generated client-side
- **XSS Prevention**: React escapes all text it renders and the app has no raw-HTML rendering (`dangerouslySetInnerHTML`), so text is stored as typed and never entity-encoded (`O'Brien`, `A & B` and `x < y` stay intact). `sanitizationService` covers what React does not:
  - User create/update: control characters and outer whitespace are removed from names and email before they reach the API, the cache or the offline queue
  - User avatar URLs: only `http(s)` URLs (or root-relative paths from the API) are accepted when saving, previewing in the form and mapping API responses
- **Auth Token Management**: Bearer token read from plain localStorage by an Axios interceptor
- **Request ID Tracking**: UUID `X-Request-ID` header on each API request
- **Network Status Detection**: Offline-aware operations
- **401 Handling**: The stored token and user are removed and an `auth:unauthorized` event is dispatched. Nothing listens to that event yet, so there is no redirect to a login page
- **Error Boundaries**: Graceful error handling at root and feature (route) level

## Performance Optimizations

- **Vite HMR**: Fast hot module replacement
- **Code Splitting**: Route-based lazy loading (`React.lazy` in `src/routes/index.tsx`)
- **Memoization**: `useMemo` / `useCallback` in providers and view models
- **Cache-First Strategy**: Reduced API calls

## Related Projects

- [Arcana Angular](https://github.com/jrjohn/arcana-angular) - Angular implementation
- [Arcana iOS](https://github.com/jrjohn/arcana-ios) - iOS Swift implementation
- [Arcana Android](https://github.com/jrjohn/arcana-android) - Android Kotlin implementation

## License

MIT, see [LICENSE](LICENSE).

---

Built with Clean Architecture principles for enterprise-grade React applications.
