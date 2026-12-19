# HyperDX Architecture

## Core Services

- **HyperDX UI (`packages/app`)**: Next.js frontend serving the user interface
- **HyperDX API (`packages/api`)**: Node.js/Express backend handling queries and business logic
- **OpenTelemetry Collector**: Receives and processes telemetry data
- **ClickHouse**: Primary data store for all telemetry (logs, metrics, traces)
- **MongoDB**: Metadata storage (users, dashboards, alerts, saved searches)

## Data Flow

1. Applications send telemetry via OpenTelemetry → OTel Collector
2. OTel Collector processes and forwards data → ClickHouse
3. Users interact with UI → API queries ClickHouse
4. Configuration/metadata stored in MongoDB

## Key MongoDB Models

All models follow consistent patterns with:
- Team-based multi-tenancy (most entities belong to a `team`)
- ObjectId references between related entities
- Timestamps for audit trails
- Zod schema validation

**Key Models** (see `packages/api/src/models/`):
- `Team`: Multi-tenant organization unit
- `User`: Team members with authentication
- `Source`: ClickHouse data source configuration
- `Connection`: Database connection settings
- `SavedSearch`: Saved queries and filters
- `Dashboard`: Custom dashboard configurations
- `Alert`: Monitoring alerts with thresholds

## Frontend Architecture

- **Pages**: `packages/app/pages/` (Next.js routing)
- **Components**: `packages/app/src/` (reusable components)
- **API communication**: Custom hooks wrapping TanStack Query
- **State**: See tech_stack.md for state management details

## Backend Architecture

The API package (`packages/api`) hosts several distinct applications, each with
its own routing, authentication, and rate limiting:

### Internal API (`src/routers/api/`)

The primary API consumed by the web frontend (`packages/app`). Uses session-based
authentication (Passport.js). Follows a standard layered structure:

- **Routers**: `src/routers/api/` - Domain-specific API routes
- **Controllers**: `src/controllers/` - Business logic separated from routes
- **Middleware**: `src/middleware/` - Authentication, CORS, error handling
- **Services**: `src/services/` - Reusable business logic (e.g., `agentService`)

### External API v2 (`src/routers/external-api/v2/`)

Public REST API for programmatic access. Authenticated via Personal API Access
Key (`validateUserAccessKey` middleware), rate-limited to 100 req/min.

- **Routes**: `alerts.ts`, `charts.ts`, `dashboards.ts`, `sources.ts`,
  `webhooks.ts`
- **OpenAPI spec**: `packages/api/openapi.json` (auto-generated via
  `yarn docgen`, linted via `yarn lint:openapi` using Spectral)
- **Tests**: `src/routers/external-api/__tests__/`

When adding or modifying external API endpoints, run `yarn docgen` to regenerate
the OpenAPI spec and `yarn lint:openapi` to validate it.

`scripts/ci/check-openapi-sync.sh` (run by `make ci-lint` and by CI) fails if the
committed spec is stale. `swaggerOptions` in `src/utils/swagger.ts` is also an
input, and the spec is in `.prettierignore` because docgen owns its formatting.

### MCP Server (`src/mcp/`)

[Model Context Protocol](https://modelcontextprotocol.io/) server that lets AI
assistants query observability data and manage dashboards. Exposed as a stateless
Streamable HTTP endpoint at `/api/mcp`, authenticated via Personal API Access
Key, rate-limited to 600 req/min.

- **Entry**: `app.ts` (Express middleware), `mcpServer.ts` (server factory)
- **Tools**: `tools/alerts/`, `tools/dashboards/`, `tools/query/`,
  `tools/savedSearches/` - each directory contains tool definitions and handlers
- **Prompts**: `prompts/dashboards/` - context prompts for AI assistants
- **Tests**: `src/mcp/__tests__/` (alerts, dashboards, query, savedSearches,
  tracing)
- **Dev/debug**: `yarn dev:mcp` launches the MCP Inspector for interactive
  testing

See `MCP.md` in the repo root for user-facing setup instructions.

### OpAMP Server (`src/opamp/`)

HTTP-based [OpAMP](https://github.com/open-telemetry/opamp-spec) server that
serves configurations to supervised OpenTelemetry Collectors. The supervisor
pings `/v1/opamp` with status, and the server returns updated config when needed.

- **Entry**: `app.ts` (Express sub-app)
- **Controller**: `controllers/opampController.ts` - config derivation logic
- **Service**: `services/agentService.ts` - agent management
- **Model**: `models/agent.ts` - agent state persistence
- **Proto**: `proto/` - Protocol Buffer definitions for OpAMP and anyvalue

Config is derived from the team document with the ingestion API key.

### Background Tasks (`src/tasks/`)

Cron-driven tasks that run outside the request/response cycle. In development,
tasks run via `yarn dev-task`; in production, they are triggered externally.

- `checkAlerts/` - Alert evaluation (runs every minute in dev)
- `provisionDashboards/` - Dashboard provisioning from config files
- `usageStats.ts` - Usage statistics collection
- `pingPongTask.ts` - Health check task
- `metrics.ts` - Task execution metrics (duration, success/failure counters)

Note: Background tasks do **not** run in Vercel preview deployments (see
`agent_docs/development.md` for details).

## Data & Query Patterns

### ClickHouse Integration
- **Query building**: Use `common-utils` for safe query construction
- **Schema flexibility**: Support for various telemetry schemas via `Source` configuration

### MongoDB Patterns
- **Multi-tenancy**: All queries filtered by team context
- **Relationships**: Use ObjectId references with proper population
- **Indexing**: Strategic indexes for query performance
- **Migrations**: Versioned migrations for schema changes (see `packages/api/migrations/`)

## Security Requirements

- **Server-side validation**: Always validate and sanitize on the backend
- **Team isolation**: All data access must filter by team context
- **API authentication**: Use authentication middleware on protected routes
- **Secrets**: Never commit secrets; use `.env` files

## Text search through passthrough views

Implicit Lucene token search can discover a shared lowercase text index through
an ordinary view with explicit, identical column projections over at most 16
static `UNION ALL` branches. Every branch must be a direct MergeTree-family
table with matching projected column types and a text index on `lower(column)`
using `splitByNonAlpha`, without preprocessor or postprocessor expressions.
Additional leaf columns are allowed. Auto mode then emits
`hasAllTokens(lower(column), lower(needle))`. Non-whitespace terms such as
`/snapshots` pass the original needle to ClickHouse without a residual `LIKE`
scan. Punctuation is tokenized: `/snapshots` also matches the token `snapshots`
without a slash; `foo/bar` matches both tokens regardless of their order. This
is deliberate token-search behavior for compatible views. Whitespace phrases,
wildcards and oversized token batches retain their existing verification.
Existing direct-index sources are unaffected.

This discovery is opt-in through
`getSkipIndices({ includeViewTextIndices: true })` for query generation. It does
not expose inherited index names to dictionary readers or other metadata
consumers. Results are cached per connection, database, table and discovery
mode. Nested views, joins, wildcard projections, aliases, transformed
projections, differing tokenizers and missing branch indexes use the existing
search path. Force enable still means the operator explicitly requests text
search when compatible metadata cannot be proven; it does not globally make
unknown indexes case-insensitive.

For release validation, compare generated SQL and result equality, then measure
read bytes and duration over identical fixed time windows for rare and common
tokens. Index eligibility alone does not establish a latency improvement.


### Dynamic field discovery budgets

Map field suggestions use request-scoped source query settings, including the
source memory limit. Discovery caps reader threads at two, blocks at 1024 rows,
execution at five seconds, and read bytes at 256 MiB; smaller configured budgets
are respected. Raw fallback samples at most 50,000 rows and scans map columns
sequentially per table. This is a suggestion sample, not an exhaustive field
inventory; rare keys can be absent while explicit queries remain valid.

The team metadata row preference controls the SQL sample. Unless the source
explicitly sets a hard `max_rows_to_read`, discovery keeps that setting at zero:
ClickHouse can reject an estimated candidate range before SQL LIMIT runs.
Physical rows read can exceed the sample due to block-level overread. Memory,
byte, thread and time guards still apply. Settings and sample budgets are part
of discovery cache keys and never mutate global metadata settings. Failed
index/MV/raw scans are not cached as empty results, and an empty MV can fall
back to the bounded sample. Total failures surface through the field UI;
refresh failures retain existing cached fields. Cache-owned scans are bounded
independently of observer cancellation so one editor cannot abort another.

### Search analytics capacity and cancellation

Filtered Lucene chart requests share two active slots per connection in each
browser through `utils/searchQueryScheduler.ts`. Log-result and metadata
requests remain outside this queue. Existing keyword windows also cover
trace/request substring filters and nested JSON fields, preserving full bucket
coverage; exact indexed identifier and deployment lookups retain their existing
windows. Queued requests are removed when their own observer signal aborts, and
active requests hold capacity until settlement. This is browser-local
scheduling, not a global database concurrency limit. Shared chart/count
observers keep TanStack ownership; cancellation must not use a broad
query-prefix kill. Both ClickHouse clients recheck cancellation after settings
discovery so abandoned work cannot dispatch late. Explicit quoted identifier
searches retain equality semantics; substring searches are never silently
narrowed.


### Historical search analytics readiness

The initial-results gate releases optional search analytics on the first real streamed log row, or after an empty result has exhausted all pages in the selected range. A completed empty intermediate time window is not an exhausted search. The row table forwards pagination state to the readiness hook; query predicates, ordering and page generation are unchanged.

## Query-result cache compatibility

The shared ClickHouse client disables result caching for requests that
explicitly allow partial results through overflow modes. It preserves those
modes and query budgets. If an inherited or SQL-level setting instead triggers
ClickHouse's `QUERY_CACHE_USED_WITH_NON_THROW_OVERFLOW_MODE` error, it retries
once without result caching. This error is rejected before query execution;
memory, timeout, permission and other failures are not retried by this recovery.

An inline cache setting takes precedence over request settings, so recovery
edits only supported `use_query_cache` assignments in SQL SETTINGS clauses.
Filters, quoted strings, comments, parameters used by predicates and limits
remain intact. Unsupported cache expressions or SQL over 128 KB retain the
original error. Cache disabling is per request, including settings-bootstrap
calls; no source, user profile or server setting is changed persistently.
Compatible requests retain their configured cache behaviour. This does not make
historical scans faster, guarantee cache residency, or resolve a readonly
profile that forbids cache changes.
