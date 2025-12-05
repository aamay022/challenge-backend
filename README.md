
# Event Management Service 

This repository contains a small node.js + Fastify service that forwards requests to a mocked external events API. The service exposes a few simple endpoints for listing users and events and for creating new events. The current focus in this repository is improving performance and resilience when the external service is under load.

## Getting started

Install dependencies and start the server:

- npm install
- npm start

Server will run on `http://localhost:3000`. A mock external API is started automatically by the local mock server.

## Public API

- `GET /getUsers` — returns the list of users (proxied from the mock external service).
- `GET /getEvents` — returns all events (proxied from the mock external service).
- `GET /getEventsByUserId/:id` — returns events for a user (fetches event details in parallel).
- `POST /addEvent` — creates/schedules an event by forwarding to `http://event.com/addEvent`.

Example POST payload:

```json
{ "name": "Team sync", "userId": "3" }
```

## Implementation notes

getEventsByUserId
- The endpoint first fetches the user record from the external API, extracts the list of event IDs, and then fetches the details for each event in parallel.
- Parallelism is implemented with `Promise.allSettled` so that one failing event fetch doesn't cause the whole request to fail; only fulfilled responses are returned to the client.

eventClient (resilience for POST addEvent)
- A small, purpose-built client is implemented in `services/eventClient.js` and used only by the `POST /addEvent` route.
- It tracks recent failures in a 30-second sliding window. If there are 3 or more failures in that window, the client opens a circuit for the external service.
- While the circuit is open, requests fail fast with HTTP 503 and a `Retry-After` header. After an open period the client moves to a half-open state and allows a single probe request; if the probe succeeds the circuit closes and normal traffic resumes; if it fails the circuit re opens and the open window is increased (exponential backoff capped at a configured maximum).
- Individual call retries: on transient failures the client will retry up to a small number of times using exponential backoff with jitter (to avoid synchronized retries and reduce peak load).

Reason for implementation:
- Fast fail and backoff prevent the service from overwhelming the external API when it is under stress.
- Half open probing provides a controlled way to test recovery and resume traffic gradually.

## Alternatives & future work

- Queue (for async workflows): If the `addEvent` operation can be asynchronous, enqueue incoming requests when the external service is unavailable and process them from a worker. Use a persistent queue (Redis streams/Kafka) for durability in production.
- Centralized circuit state: In multi-instance deployments the in-process circuit state used here can cause inconsistent behavior across instances. Usa a shared store (Redis) for circuit state.
- Rate limiting : Add client-side rate limiting and isolate external calls so failures in one area don't affect others.
- Observability: Add metrics (failure count, circuit state, queue depth, retry counts)
- Improve logging

## How to test the resilience behavior

1. Start the server: `npm start`.
2. Rapidly POST `20` events to `/addEvent`; the mock may start failing after a threshold. After 3+ failures in a 30s window the endpoint should return HTTP `503` with `Retry-After`.
3. Wait for the `Retry-After` period and send a small number of trial POSTs — the client will allow a probe in half-open state and will resume normal operation on success.
