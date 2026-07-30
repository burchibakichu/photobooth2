/* ============================================================
   SnapTogether — Main Application Controller
   Ties together views, camera, connection, and photobooth.
   ============================================================ */

(function () {
  'use strict';

  /* ==========================================================
     DOM References
     ========================================================== */
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  // Views
  const views = {
    landing: $('#landing-view'),
    lobby:   $('#lobby-view'),
    booth:   $('#booth-view'),
    result:  $('#result-view'),
  };

  // Landing
  const btnCreate  = $('#btn-create');
  const btnJoin    = $('#btn-join');
  const inputCode  = $('#input-code');

  // Lobby
  const localPreview     = $('#local-preview');
  const roomCodeDisplay  = $('#room-code-display');
  const btnCopy          = $('#btn-copy');
  const statusDot        = $('#status-dot');
  const statusText       = $('#status-text');
  const btnBackLobby     = $('#btn-back-lobby');

  // Booth
  const videoLeft        = $('#video-left');
  const videoRight       = $('#video-right');
  const labelLeft        = $('#label-left');
  const labelRight       = $('#label-right');
  const btnCapture       = $('#btn-capture');
  const countdownOverlay = $('#countdown-overlay');
  const countdownNumber  = $('#countdown-number');
  const flashOverlay     = $('#flash-overlay');
  const frameProgress    = $('#frame-progress');

  // Result
  const stripCanvas = $('#strip-canvas');
  const stripWrapper = $('#strip-wrapper');
  const btnDownload = $('#btn-download');
  const btnRetake   = $('#btn-retake');
  const btnNewRoom  = $('#btn-new-room');

  /* ==========================================================
     State
     ========================================================== */
  let localStream = null;
  let connection  = null;
  let booth       = null;
  let currentView = 'landing';
  let capturing   = false;
  let generatedStrip = null;

  /* ==========================================================
     View Management
     ========================================================== */
  function showView(name) {
    Object.entries(views).forEach(([key, el]) => {
      if (key === name) {
        el.classList.add('active');
      } else {
        el.classList.remove('active');
      }
    });
    currentView = name;
  }

  /* ==========================================================
     Toast Notifications
     ========================================================== */
  function showToast(message, type = 'info') {
    const container = $('#toast-container');
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => toast.classList.add('show'));
    });

    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 350);
    }, 3000);
  }

  /* ==========================================================
     Room Code Display
     ========================================================== */
  function displayRoomCode(code) {
    roomCodeDisplay.innerHTML = '';
    for (const char of code) {
      const box = document.createElement('span');
      box.className = 'code-char';
      box.textContent = char;
      roomCodeDisplay.appendChild(box);
    }
  }

  /* ==========================================================
     Camera
     ========================================================== */
  async function initCamera() {
    if (localStream) return localStream;

    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width:  { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'user',
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      return localStream;
    } catch (err) {
      console.error('Camera error:', err);
      if (err.name === 'NotAllowedError') {
        showToast('Camera permission denied. Please allow access.', 'error');
      } else if (err.name === 'NotFoundError') {
        showToast('No camera found on this device.', 'error');
      } else {
        showToast('Could not access camera.', 'error');
      }
      throw err;
    }
  }

  function attachStream(videoEl, stream) {
    if (videoEl && stream) {
      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      }
      videoEl.onloadedmetadata = () => {
        videoEl.play().catch(err => console.warn('Video play blocked by browser:', err));
      };
      videoEl.play().catch(err => {
        console.warn('Video play blocked by browser:', err);
      });
    }
  }

  function stopCamera() {
    if (localStream) {
      localStream.getTracks().forEach(t => t.stop());
      localStream = null;
    }
  }

  function setupBoothStreams(remoteStream) {
    if (connection && connection.isHost) {
      // Host on Left, Guest on Right
      attachStream(videoLeft, localStream);
      attachStream(videoRight, remoteStream);
      videoLeft.muted = true;        // Keep local muted (avoid echo)
      videoRight.muted = false;      // Unmute partner's audio
      if (labelLeft) labelLeft.textContent = 'You (Host) ♥';
      if (labelRight) labelRight.textContent = 'Partner ♥';
    } else {
      // Guest: Host on Left (remoteStream), Guest on Right (localStream)
      attachStream(videoLeft, remoteStream);
      attachStream(videoRight, localStream);
      videoLeft.muted = false;       // Unmute partner's audio
      videoRight.muted = true;       // Keep local muted (avoid echo)
      if (labelLeft) labelLeft.textContent = 'Partner (Host) ♥';
      if (labelRight) labelRight.textContent = 'You ♥';
    }
  }

  /* ==========================================================
     Create Room
     ========================================================== */
  async function createRoom() {
    btnCreate.disabled = true;
    btnCreate.innerHTML = '<span class="spinner"></span> Creating...';

    try {
      await initCamera();
      attachStream(localPreview, localStream);

      connection = new RoomConnection();

      connection.on('connected', () => {
        console.log('Partner connected!');
        statusDot.classList.add('connected');
        statusText.textContent = 'Partner connected!';
        showToast('Partner joined! 💕', 'success');
      });

      connection.on('remoteStream', (stream) => {
        setupBoothStreams(stream);
        showView('booth');
      });

      connection.on('data', handlePeerData);

      connection.on('disconnected', () => {
        showToast('Partner disconnected', 'error');
        if (currentView === 'booth' && !capturing) {
          statusDot.classList.remove('connected');
          statusText.textContent = 'Partner disconnected. Waiting...';
          attachStream(localPreview, localStream);
          showView('lobby');
        }
      });

      connection.on('error', (err) => {
        console.error('Connection error:', err);
        showToast('Connection error: ' + (err.message || err.type || 'Unknown'), 'error');
      });

      const code = await connection.createRoom(localStream);
      displayRoomCode(code);
      statusDot.classList.remove('connected');
      statusText.textContent = 'Waiting for partner...';
      showView('lobby');

    } catch (err) {
      console.error('Create room failed:', err);
    } finally {
      btnCreate.disabled = false;
      btnCreate.innerHTML = 'Create Room';
    }
  }

  /* ==========================================================
     Join Room
     ========================================================== */
  async function joinRoom() {
    const code = inputCode.value.trim().toUpperCase();

    if (code.length !== 6) {
      inputCode.classList.add('error');
      showToast('Please enter a 6-character room code', 'error');
      setTimeout(() => inputCode.classList.remove('error'), 600);
      return;
    }

    btnJoin.disabled = true;
    btnJoin.innerHTML = '<span class="spinner"></span> Joining...';

    try {
      await initCamera();
      attachStream(localPreview, localStream);

      connection = new RoomConnection();

      connection.on('connected', () => {
        console.log('Connected to host!');
        statusDot.classList.add('connected');
        statusText.textContent = 'Connected!';
      });

      connection.on('remoteStream', (stream) => {
        setupBoothStreams(stream);
        showToast('Connected! 💕', 'success');
        showView('booth');
      });

      connection.on('data', handlePeerData);

      connection.on('disconnected', () => {
        showToast('Partner disconnected', 'error');
        if (currentView === 'booth' && !capturing) {
          statusDot.classList.remove('connected');
          statusText.textContent = 'Partner disconnected. Waiting...';
          attachStream(localPreview, localStream);
          showView('lobby');
        }
      });

      connection.on('error', (err) => {
        console.error('Connection error:', err);
        showToast('Connection error: ' + (err.message || err.type || 'Unknown'), 'error');
      });

      // Show lobby while connecting
      displayRoomCode(code);
      statusDot.classList.remove('connected');
      statusText.textContent = 'Connecting...';
      showView('lobby');

      await connection.joinRoom(code, localStream);

    } catch (err) {
      console.error('Join room failed:', err);
      showToast(err.message || 'Failed to join room', 'error');
      // Go back to landing if connection failed
      showView('landing');
    } finally {
      btnJoin.disabled = false;
      btnJoin.innerHTML = 'Join Room';
    }
  }

  /* ==========================================================
     Peer Data Handler
     ========================================================== */
  function handlePeerData(data) {
    if (!data || !data.type) return;

    switch (data.type) {
      case 'start-capture':
        // Partner initiated capture — start our own sequence
        startPhotoSequence(false);
        break;
      // Future: add more message types as needed
    }
  }

  /* ==========================================================
     Photo Capture
     ========================================================== */
  async function startPhotoSequence(isInitiator = true) {
    if (capturing) return;
    capturing = true;
    btnCapture.disabled = true;
    btnCapture.innerHTML = '<span class="capture-icon">⏳</span> Capturing...';
    frameProgress.classList.add('visible');

    // Tell partner to start their capture
    if (isInitiator && connection) {
      connection.send({ type: 'start-capture' });
    }

    booth = new PhotoBooth(videoLeft, videoRight);

    booth.onCountdown = (count) => {
      if (count > 0) {
        showCountdownUI(count);
      } else {
        // count === 0 means capture moment → flash
        hideCountdownUI();
        triggerFlash();
      }
    };

    booth.onFrameProgress = (current, total) => {
      frameProgress.textContent = `Shot ${current} of ${total}`;
    };

    booth.onCapture = (frameIndex) => {
      // Frame was captured — brief feedback
    };

    booth.onComplete = (strip) => {
      generatedStrip = strip;
      displayStrip(strip);
      capturing = false;
      btnCapture.disabled = false;
      btnCapture.innerHTML = '<span class="capture-icon">📸</span> Take Photos';
      frameProgress.classList.remove('visible');
      frameProgress.textContent = '';
      showView('result');
    };

    await booth.startCapture();
  }

  /* ==========================================================
     Countdown UI
     ========================================================== */
  function showCountdownUI(count) {
    countdownOverlay.classList.remove('hidden');
    countdownNumber.classList.remove('emoji');
    countdownNumber.textContent = count;
    // Re-trigger animation
    countdownNumber.style.animation = 'none';
    countdownNumber.offsetHeight; // force reflow
    countdownNumber.style.animation = '';
  }

  function hideCountdownUI() {
    countdownOverlay.classList.add('hidden');
  }

  /* ==========================================================
     Flash Effect
     ========================================================== */
  function triggerFlash() {
    flashOverlay.classList.remove('hidden');
    flashOverlay.classList.remove('flash');
    flashOverlay.offsetHeight; // force reflow
    flashOverlay.classList.add('flash');

    setTimeout(() => {
      flashOverlay.classList.add('hidden');
      flashOverlay.classList.remove('flash');
    }, 500);
  }

  /* ==========================================================
     Display Strip
     ========================================================== */
  function displayStrip(stripCanvasSource) {
    const target = $('#strip-canvas');
    const ctx = target.getContext('2d');
    target.width = stripCanvasSource.width;
    target.height = stripCanvasSource.height;
    ctx.drawImage(stripCanvasSource, 0, 0);
  }

  /* ==========================================================
     Copy Room Code
     ========================================================== */
  async function copyRoomCode() {
    // Extract code from the character boxes
    const chars = roomCodeDisplay.querySelectorAll('.code-char');
    let code = '';
    chars.forEach(c => code += c.textContent);

    if (!code || code === '------') return;

    try {
      await navigator.clipboard.writeText(code);
      btnCopy.textContent = '✅ Copied!';
      showToast('Room code copied!', 'success');
      setTimeout(() => {
        btnCopy.textContent = '📋 Copy Code';
      }, 2000);
    } catch {
      // Fallback
      const textarea = document.createElement('textarea');
      textarea.value = code;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      btnCopy.textContent = '✅ Copied!';
      showToast('Room code copied!', 'success');
      setTimeout(() => {
        btnCopy.textContent = '📋 Copy Code';
      }, 2000);
    }
  }

  /* ==========================================================
     Cleanup & Navigation
     ========================================================== */
  function goBackToLanding() {
    if (connection) {
      connection.destroy();
      connection = null;
    }
    stopCamera();
    capturing = false;
    generatedStrip = null;
    btnCapture.disabled = false;
    btnCapture.innerHTML = '<span class="capture-icon">📸</span> Take Photos';
    frameProgress.classList.remove('visible');
    hideCountdownUI();
    showView('landing');
  }

  function goBackToBooth() {
    if (generatedStrip) {
      generatedStrip = null;
    }
    showView('booth');
  }

  /* ==========================================================
     Event Listeners
     ========================================================== */
  function init() {
    // Landing
    btnCreate.addEventListener('click', createRoom);
    btnJoin.addEventListener('click', joinRoom);

    // Allow Enter key in code input
    inputCode.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        joinRoom();
      }
    });

    // Auto-uppercase the code input
    inputCode.addEventListener('input', () => {
      inputCode.value = inputCode.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      inputCode.classList.remove('error');
    });

    // Lobby
    btnCopy.addEventListener('click', copyRoomCode);
    btnBackLobby.addEventListener('click', goBackToLanding);

    // Booth
    btnCapture.addEventListener('click', () => startPhotoSequence(true));

    // Result
    btnDownload.addEventListener('click', () => {
      if (generatedStrip) {
        PhotoBooth.downloadStrip(generatedStrip);
        showToast('Photo strip saved! 💕', 'success');
      }
    });

    btnRetake.addEventListener('click', goBackToBooth);

    btnNewRoom.addEventListener('click', goBackToLanding);

    console.log('💕 SnapTogether loaded!');
  }

  // Boot up when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
