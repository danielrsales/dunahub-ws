/**
 * DunaHub WebSocket Server
 * Manages multiple agents sharing one WhatsApp number per account.
 *
 * Rooms are scoped by accountId so data never leaks between tenants.
 *
 * Events (client → server):
 *   join_room      { accountId, agentId, agentName }
 *   message        { accountId, agentId, agentName, contactPhone, text, timestamp }
 *   typing         { accountId, agentId, agentName, contactPhone, isTyping }
 *   agent_status   { accountId, agentId, agentName, status }  — "online"|"away"|"offline"
 *
 * Events (server → client):
 *   room_joined    { accountId, agents: [...] }
 *   agent_joined   { agentId, agentName }
 *   agent_left     { agentId, agentName }
 *   message        { agentId, agentName, contactPhone, text, timestamp }
 *   typing         { agentId, agentName, contactPhone, isTyping }
 *   agent_status   { agentId, agentName, status }
 *   error          { message }
 */

'use strict';

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3001;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim());

// ─── State ────────────────────────────────────────────────────────────────────
// rooms: Map<accountId, Map<socketId, { agentId, agentName, status }>>
const rooms = new Map();

function getRoom(accountId) {
  if (!rooms.has(accountId)) rooms.set(accountId, new Map());
  return rooms.get(accountId);
}

function agentList(accountId) {
  return [...getRoom(accountId).values()];
}

// ─── Express + HTTP ───────────────────────────────────────────────────────────
const app = express();
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    rooms: rooms.size,
    agents: [...rooms.values()].reduce((sum, r) => sum + r.size, 0),
  });
});

const server = http.createServer(app);

// ─── Socket.io ────────────────────────────────────────────────────────────────
const io = new Server(server, {
  cors: {
    origin: ALLOWED_ORIGINS.includes('*') ? '*' : ALLOWED_ORIGINS,
    methods: ['GET', 'POST'],
  },
});

io.on('connection', (socket) => {
  let currentAccountId = null;
  let currentAgent = null;

  // ── join_room ──────────────────────────────────────────────────────────────
  socket.on('join_room', ({ accountId, agentId, agentName } = {}) => {
    if (!accountId || !agentId || !agentName) {
      socket.emit('error', { message: 'join_room requires accountId, agentId and agentName' });
      return;
    }

    // Leave previous room if re-joining
    if (currentAccountId) {
      leaveRoom(socket, currentAccountId, currentAgent);
    }

    currentAccountId = String(accountId);
    currentAgent = { agentId: String(agentId), agentName: String(agentName), status: 'online' };

    const room = getRoom(currentAccountId);
    room.set(socket.id, currentAgent);
    socket.join(currentAccountId);

    // Confirm to the joining agent
    socket.emit('room_joined', {
      accountId: currentAccountId,
      agents: agentList(currentAccountId),
    });

    // Notify everyone else in the room
    socket.to(currentAccountId).emit('agent_joined', {
      agentId: currentAgent.agentId,
      agentName: currentAgent.agentName,
    });

    console.log(`[join]  account=${currentAccountId} agent=${currentAgent.agentName} (${socket.id})`);
  });

  // ── message ───────────────────────────────────────────────────────────────
  socket.on('message', ({ accountId, agentId, agentName, contactPhone, text, timestamp } = {}) => {
    if (!assertInRoom(socket, accountId)) return;
    if (!contactPhone || !text) {
      socket.emit('error', { message: 'message requires contactPhone and text' });
      return;
    }

    const payload = {
      agentId: String(agentId),
      agentName: String(agentName),
      contactPhone: String(contactPhone),
      text: String(text),
      timestamp: timestamp || new Date().toISOString(),
    };

    // Broadcast to all agents in the room (including sender for ACK)
    io.to(String(accountId)).emit('message', payload);
    console.log(`[msg]   account=${accountId} agent=${agentName} → ${contactPhone}`);
  });

  // ── typing ────────────────────────────────────────────────────────────────
  socket.on('typing', ({ accountId, agentId, agentName, contactPhone, isTyping } = {}) => {
    if (!assertInRoom(socket, accountId)) return;

    socket.to(String(accountId)).emit('typing', {
      agentId: String(agentId),
      agentName: String(agentName),
      contactPhone: String(contactPhone),
      isTyping: Boolean(isTyping),
    });
  });

  // ── agent_status ──────────────────────────────────────────────────────────
  socket.on('agent_status', ({ accountId, agentId, agentName, status } = {}) => {
    if (!assertInRoom(socket, accountId)) return;

    const allowed = ['online', 'away', 'offline'];
    if (!allowed.includes(status)) {
      socket.emit('error', { message: `agent_status.status must be one of: ${allowed.join(', ')}` });
      return;
    }

    // Update stored status
    const room = getRoom(String(accountId));
    const agent = room.get(socket.id);
    if (agent) agent.status = status;

    io.to(String(accountId)).emit('agent_status', {
      agentId: String(agentId),
      agentName: String(agentName),
      status,
    });

    console.log(`[status] account=${accountId} agent=${agentName} → ${status}`);
  });

  // ── disconnect ────────────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    if (currentAccountId && currentAgent) {
      leaveRoom(socket, currentAccountId, currentAgent);
    }
  });
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

function leaveRoom(socket, accountId, agent) {
  const room = getRoom(accountId);
  room.delete(socket.id);
  if (room.size === 0) rooms.delete(accountId);

  socket.leave(accountId);
  socket.to(accountId).emit('agent_left', {
    agentId: agent.agentId,
    agentName: agent.agentName,
  });

  console.log(`[leave] account=${accountId} agent=${agent.agentName} (${socket.id})`);
}

function assertInRoom(socket, accountId) {
  if (!accountId || !rooms.get(String(accountId))?.has(socket.id)) {
    socket.emit('error', { message: 'Not in room. Call join_room first.' });
    return false;
  }
  return true;
}

// ─── Start ────────────────────────────────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`DunaHub WS server listening on port ${PORT}`);
});
