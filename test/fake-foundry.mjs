/**
 * A tiny fake Foundry server for tests: /api/status, /join and just enough of
 * socket.io over WebSocket to answer "getJoinData". Long-polling is rejected
 * like Foundry 14 does.
 *
 * sessionFrom: "query" behaves like Foundry v13 (reads ?session=),
 *              "cookie" like v14 (reads the Cookie header).
 */
import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** Encode an unmasked server-to-client frame (FIN set). */
function encodeFrame(opcode, payload = Buffer.alloc(0)) {
  const length = payload.length;
  let header;
  if ( length < 126 ) header = Buffer.from([0x80 | opcode, length]);
  else if ( length < 65536 ) {
    header = Buffer.alloc(4);
    header.writeUInt8(0x80 | opcode, 0);
    header.writeUInt8(126, 1);
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header.writeUInt8(0x80 | opcode, 0);
    header.writeUInt8(127, 1);
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}

/** Decode complete (masked) client frames from the buffer; returns [frames, rest]. */
function decodeFrames(buffer) {
  const frames = [];
  while ( buffer.length >= 2 ) {
    const opcode = buffer[0] & 0x0f;
    const masked = buffer[1] & 0x80;
    let length = buffer[1] & 0x7f;
    let offset = 2;
    if ( length === 126 ) {
      if ( buffer.length < 4 ) break;
      length = buffer.readUInt16BE(2);
      offset = 4;
    } else if ( length === 127 ) {
      if ( buffer.length < 10 ) break;
      length = Number(buffer.readBigUInt64BE(2));
      offset = 10;
    }
    const maskLength = masked ? 4 : 0;
    if ( buffer.length < offset + maskLength + length ) break;
    const mask = buffer.subarray(offset, offset + maskLength);
    const payload = Buffer.from(buffer.subarray(offset + maskLength, offset + maskLength + length));
    if ( masked ) for ( let i = 0; i < payload.length; i++ ) payload[i] ^= mask[i % 4];
    frames.push({ opcode, payload });
    buffer = buffer.subarray(offset + maskLength + length);
  }
  return [frames, buffer];
}

export async function startFakeFoundry({ status, joinData, sessionFrom = "cookie", sendPing = true } = {}) {
  const sessions = new Set();
  const stats = { joins: 0, getJoinData: 0, pongs: 0, closed: 0, polls: 0 };

  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");

    if ( url.pathname === "/api/status" ) {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify(fake.status));
    }

    if ( url.pathname === "/join" ) {
      const id = randomUUID();
      sessions.add(id);
      stats.joins++;
      res.setHeader("Set-Cookie", `session=${id}; Path=/; HttpOnly`);
      return res.end("<html>join</html>");
    }

    if ( url.pathname === "/socket.io/" ) { // long-polling, disabled in Foundry 14
      stats.polls++;
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ code: 0, message: "Transport unknown" }));
    }

    res.statusCode = 404;
    res.end();
  });

  server.on("upgrade", (req, socket) => {
    const url = new URL(req.url, "http://localhost");
    if ( url.pathname !== "/socket.io/" || url.searchParams.get("transport") !== "websocket" || fake.socketBroken ) {
      socket.end("HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\n");
      return;
    }
    const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + WS_GUID).digest("base64");
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);

    const cookie = req.headers.cookie?.match(/session=([^;]+)/)?.[1];
    const session = sessionFrom === "query" ? url.searchParams.get("session") : cookie;
    const send = text => socket.write(encodeFrame(0x1, Buffer.from(text)));
    let counted = false;
    const countClose = () => { if ( !counted ) { counted = true; stats.closed++; } };

    socket.on("close", countClose);
    socket.on("error", () => {});

    let pending = Buffer.alloc(0);
    socket.on("data", chunk => {
      let frames;
      [frames, pending] = decodeFrames(Buffer.concat([pending, chunk]));
      for ( const { opcode, payload } of frames ) {
        if ( opcode === 0x8 ) { // close
          socket.end(encodeFrame(0x8, payload.subarray(0, 2)));
          return;
        }
        if ( opcode !== 0x1 ) continue;
        const packet = payload.toString();
        if ( packet === "3" ) stats.pongs++;
        else if ( packet === "40" ) {
          send(`40${JSON.stringify({ sid: randomUUID() })}`);
          const known = sessions.has(session);
          send(`42${JSON.stringify(["session", known ? { sessionId: session, userId: null } : null])}`);
        } else {
          const match = packet.match(/^42(\d+)(.*)$/);
          if ( match && JSON.parse(match[2])[0] === "getJoinData" ) {
            stats.getJoinData++;
            send(`43${match[1]}${JSON.stringify([fake.joinData])}`);
          }
        }
      }
    });

    send(`0${JSON.stringify({ sid: randomUUID(), upgrades: [], pingInterval: 20000, pingTimeout: 600000 })}`);
    if ( sendPing ) send("2");
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const fake = {
    url: `http://127.0.0.1:${server.address().port}/`,
    status,
    joinData,
    stats,
    socketBroken: false,
    /** Simulates a Foundry restart: all sessions are forgotten. */
    forgetSessions: () => sessions.clear(),
    close: () => new Promise(resolve => {
      server.closeAllConnections?.();
      server.close(resolve);
    })
  };
  return fake;
}
