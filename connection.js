/* ============================================================
   SnapTogether — Room Connection (PeerJS WebRTC)
   Handles room creation, joining, and peer-to-peer communication.
   ============================================================ */

class RoomConnection {
  constructor() {
    this.peer = null;
    this.dataConn = null;
    this.mediaConn = null;
    this.localStream = null;
    this.remoteStream = null;
    this.roomCode = null;
    this.isHost = false;
    this._listeners = {};
    this._destroyed = false;
  }

  /* ---------- Event System ---------- */

  on(event, fn) {
    if (!this._listeners[event]) this._listeners[event] = [];
    this._listeners[event].push(fn);
    return this;
  }

  _emit(event, ...args) {
    (this._listeners[event] || []).forEach(fn => {
      try { fn(...args); } catch (e) { console.error(`Event handler error [${event}]:`, e); }
    });
  }

  /* ---------- Room Code Generation ---------- */

  _generateCode() {
    // Exclude confusing characters: 0/O, 1/I/L
    const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let code = '';
    const array = new Uint8Array(6);
    crypto.getRandomValues(array);
    for (let i = 0; i < 6; i++) {
      code += chars[array[i] % chars.length];
    }
    return code;
  }

  /* ---------- Create Room (Host) ---------- */

  async createRoom(localStream) {
    this.isHost = true;
    this.localStream = localStream;
    this.roomCode = this._generateCode();

    return new Promise((resolve, reject) => {
      const peerId = 'sb-' + this.roomCode;

      const peerConfig = {
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun2.l.google.com:19302' },
            { urls: 'stun:stun3.l.google.com:19302' },
            { urls: 'turn:openrelay.metered.ca:80', username: 'openrelay', credential: 'openrelay' },
            { urls: 'turn:openrelay.metered.ca:443', username: 'openrelay', credential: 'openrelay' },
            { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelay', credential: 'openrelay' }
          ]
        },
        debug: 0
      };

      this.peer = new Peer(peerId, peerConfig);

      this.peer.on('open', () => {
        console.log('[Host] Peer open, room code:', this.roomCode);

        // Listen for incoming data connections
        this.peer.on('connection', (conn) => {
          console.log('[Host] Data connection received');
          this.dataConn = conn;
          this._setupDataConn(conn);
        });

        // Listen for incoming media calls
        this.peer.on('call', (call) => {
          console.log('[Host] Media call received, answering...');
          this.mediaConn = call;
          call.answer(this.localStream);

          call.on('stream', (remoteStream) => {
            console.log('[Host] Got remote stream');
            this.remoteStream = remoteStream;
            this._emit('remoteStream', remoteStream);
          });

          call.on('close', () => {
            console.log('[Host] Media call closed');
          });

          call.on('error', (err) => {
            console.error('[Host] Media call error:', err);
            this._emit('error', err);
          });
        });

        resolve(this.roomCode);
      });

      this.peer.on('error', (err) => {
        console.error('[Host] Peer error:', err);
        if (err.type === 'unavailable-id') {
          // Room code collision — extremely rare, retry
          this.roomCode = this._generateCode();
          this.destroy();
          this.createRoom(localStream).then(resolve).catch(reject);
        } else {
          this._emit('error', err);
          reject(err);
        }
      });

      this.peer.on('disconnected', () => {
        console.warn('[Host] Disconnected from signaling server');
        if (!this._destroyed) {
          // Try to reconnect
          this.peer.reconnect();
        }
      });
    });
  }

  /* ---------- Join Room (Guest) ---------- */

  async joinRoom(roomCode, localStream) {
    this.isHost = false;
    this.localStream = localStream;
    this.roomCode = roomCode.toUpperCase();

    return new Promise((resolve, reject) => {
      const peerConfig = {
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun2.l.google.com:19302' },
            { urls: 'stun:stun3.l.google.com:19302' },
            { urls: 'turn:openrelay.metered.ca:80', username: 'openrelay', credential: 'openrelay' },
            { urls: 'turn:openrelay.metered.ca:443', username: 'openrelay', credential: 'openrelay' },
            { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelay', credential: 'openrelay' }
          ]
        },
        debug: 0
      };

      this.peer = new Peer(undefined, peerConfig);

      // Timeout if connection takes too long
      const timeout = setTimeout(() => {
        reject(new Error('Connection timed out. Check the room code and try again.'));
        this.destroy();
      }, 15000);

      this.peer.on('open', () => {
        console.log('[Guest] Peer open, connecting to room:', this.roomCode);
        const hostId = 'sb-' + this.roomCode;

        // Data connection
        const conn = this.peer.connect(hostId, { reliable: true });
        this.dataConn = conn;
        this._setupDataConn(conn);

        // Media call
        const call = this.peer.call(hostId, this.localStream);
        this.mediaConn = call;

        if (!call) {
          clearTimeout(timeout);
          reject(new Error('Failed to call host. Room may not exist.'));
          return;
        }

        call.on('stream', (remoteStream) => {
          console.log('[Guest] Got remote stream');
          clearTimeout(timeout);
          this.remoteStream = remoteStream;
          this._emit('remoteStream', remoteStream);
          resolve();
        });

        call.on('close', () => {
          console.log('[Guest] Media call closed');
        });

        call.on('error', (err) => {
          console.error('[Guest] Media call error:', err);
          clearTimeout(timeout);
          this._emit('error', err);
          reject(err);
        });
      });

      this.peer.on('error', (err) => {
        console.error('[Guest] Peer error:', err);
        clearTimeout(timeout);
        this._emit('error', err);
        reject(err);
      });

      this.peer.on('disconnected', () => {
        console.warn('[Guest] Disconnected from signaling server');
        if (!this._destroyed) {
          this.peer.reconnect();
        }
      });
    });
  }

  /* ---------- Data Connection Setup ---------- */

  _setupDataConn(conn) {
    conn.on('open', () => {
      console.log('[Connection] Data channel open');
      this._emit('connected');
    });

    conn.on('data', (data) => {
      this._emit('data', data);
    });

    conn.on('close', () => {
      console.log('[Connection] Data channel closed');
      this._emit('disconnected');
    });

    conn.on('error', (err) => {
      console.error('[Connection] Data channel error:', err);
      this._emit('error', err);
    });
  }

  /* ---------- Send Data ---------- */

  send(data) {
    if (this.dataConn && this.dataConn.open) {
      this.dataConn.send(data);
    }
  }

  /* ---------- Cleanup ---------- */

  destroy() {
    this._destroyed = true;
    if (this.mediaConn) {
      this.mediaConn.close();
      this.mediaConn = null;
    }
    if (this.dataConn) {
      this.dataConn.close();
      this.dataConn = null;
    }
    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }
    this.remoteStream = null;
    this._listeners = {};
  }
}
