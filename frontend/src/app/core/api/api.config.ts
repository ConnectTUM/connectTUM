/**
 * Origin-relative prefix for versioned API requests. Development proxies
 * forward API traffic. A deployment serving the built frontend must route
 * this path on the frontend origin. Clients import the prefix directly as
 * a constant.
 *
 * API clients append endpoint paths, select their request authentication mode
 * through `AUTH_MODE` and configure a 15-second HttpClient timeout per request.
 * The deadline applies to the backend HTTP request. Time spent in the rest of
 * the pipeline or in a sequence of requests can extend the overall operation.
 *
 * Body types passed to HttpClient provide compile-time typing. Successful
 * payload validation belongs to the feature or session code that consumes the
 * body. Groups, matching and notifications validate unknown bodies in their
 * client pipelines. Profile response checks occur in ProfileService before it
 * publishes state. `api-error.ts` covers the shared structured error body.
 */
export const API_BASE_URL = '/api/v1';
