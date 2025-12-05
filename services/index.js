import Fastify from 'fastify';
import listenMock from '../mock-server/index.js';
import eventClient from './eventClient.js';

const fastify = Fastify({ logger: true });

fastify.get('/getUsers', async (request, reply) => {
  const resp = await fetch('http://event.com/getUsers');
  const data = await resp.json();
  reply.send(data);
});

fastify.post('/addEvent', async (request, reply) => {
  try {
    const data = await eventClient.addEvent(request.body);
    reply.send(data);
  } catch (err) {
    if (err && (err.type === 'circuit_open' || err.type === 'circuit_reopened')) {
      const retryAfter = err.retryAfter || 10;
      reply.header('Retry-After', String(retryAfter));
      reply.code(503).send({ error: 'external_service_unavailable', retryAfter });
      return;
    }

    if (err && err.type === 'upstream_error') {
      reply.code(502).send({ error: 'upstream_error', status: err.status, details: err.message });
      return;
    }

    reply.code(500).send({ error: String(err) });
  }
});

fastify.get('/getEvents', async (request, reply) => {
  const resp = await fetch('http://event.com/getEvents');
  const data = await resp.json();
  reply.send(data);
});

fastify.get('/getEventsByUserId/:id', async (request, reply) => {
    const { id } = request.params;
    const user = await fetch('http://event.com/getUserById/' + id);
    const userData = await user.json();
    const userEvents = userData.events;
  if (!Array.isArray(userEvents) || userEvents.length === 0) {
    return reply.send([]);
  }

  // fetch event details in parallel to avoid round trips.
  const fetches = userEvents.map((eventId) =>
    fetch('http://event.com/getEventById/' + eventId)
      .then((res) => res.json())
  );

  const settled = await Promise.allSettled(fetches);

  const eventArray = settled
    .filter((s) => s.status === 'fulfilled')
    .map((s) => s.value);

  reply.send(eventArray);
});

fastify.listen({ port: 3000 }, (err) => {
  listenMock();
  if (err) {
    fastify.log.error(err);
    process.exit(1);
  }
});
