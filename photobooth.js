/* ============================================================
   SnapTogether — Photo Capture Engine
   Handles countdown, frame capture, strip generation, and download.
   ============================================================ */

class PhotoBooth {
  /**
   * @param {HTMLVideoElement} localVideo  — The local (mirrored) camera feed
   * @param {HTMLVideoElement} remoteVideo — The remote partner's camera feed
   * @param {Object} options
   * @param {number} options.totalFrames — Number of photos in the strip (default 4)
   * @param {number} options.countdownFrom — Countdown start number (default 3)
   * @param {number} options.delayBetween — Ms pause between shots (default 2000)
   */
  constructor(localVideo, remoteVideo, options = {}) {
    this.localVideo = localVideo;
    this.remoteVideo = remoteVideo;
    this.totalFrames = options.totalFrames || 4;
    this.countdownFrom = options.countdownFrom || 3;
    this.delayBetween = options.delayBetween || 2000;

    this.frames = [];
    this.isCapturing = false;
    this._cancelled = false;

    /* Callbacks — set these before calling startCapture() */
    this.onCountdown = null;     // (count: number) => void  — 3, 2, 1, 0 (0=capture moment)
    this.onCapture = null;       // (frameIndex: number) => void
    this.onFrameProgress = null; // (current: number, total: number) => void
    this.onComplete = null;      // (stripCanvas: HTMLCanvasElement) => void
  }

  /* ---------- Main Capture Sequence ---------- */

  async startCapture() {
    if (this.isCapturing) return null;
    this.isCapturing = true;
    this._cancelled = false;
    this.frames = [];

    for (let i = 0; i < this.totalFrames; i++) {
      if (this._cancelled) break;

      if (this.onFrameProgress) this.onFrameProgress(i + 1, this.totalFrames);

      // Countdown
      for (let c = this.countdownFrom; c > 0; c--) {
        if (this._cancelled) break;
        if (this.onCountdown) this.onCountdown(c);
        await this._wait(1000);
      }

      if (this._cancelled) break;

      // Capture moment
      if (this.onCountdown) this.onCountdown(0);
      const frame = this._captureFrame();
      this.frames.push(frame);
      if (this.onCapture) this.onCapture(i + 1);

      // Pause between shots (skip after the last one)
      if (i < this.totalFrames - 1) {
        await this._wait(this.delayBetween);
      }
    }

    this.isCapturing = false;

    if (!this._cancelled && this.frames.length === this.totalFrames) {
      const strip = this._generateStrip();
      if (this.onComplete) this.onComplete(strip);
      return strip;
    }

    return null;
  }

  /** Cancel an in-progress capture */
  cancel() {
    this._cancelled = true;
  }

  /* ---------- Single Frame Capture ---------- */

  _captureFrame() {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    // Each frame: two videos side-by-side
    const frameW = 640;
    const frameH = 240;
    canvas.width = frameW;
    canvas.height = frameH;

    const halfW = frameW / 2;

    // Fill black background (in case a video isn't rendering)
    ctx.fillStyle = '#1a0e14';
    ctx.fillRect(0, 0, frameW, frameH);

    // Draw LOCAL video on the LEFT side — mirrored (so user sees natural pose)
    if (this.localVideo && this.localVideo.readyState >= 2) {
      ctx.save();
      ctx.translate(halfW, 0);
      ctx.scale(-1, 1);
      this._drawVideoCover(ctx, this.localVideo, 0, 0, halfW, frameH);
      ctx.restore();
    }

    // Draw REMOTE video on the RIGHT side — normal
    if (this.remoteVideo && this.remoteVideo.readyState >= 2) {
      this._drawVideoCover(ctx, this.remoteVideo, halfW, 0, halfW, frameH);
    }

    // Subtle divider line between the two halves
    ctx.fillStyle = 'rgba(255, 200, 220, 0.15)';
    ctx.fillRect(halfW - 1, 0, 2, frameH);

    return canvas;
  }

  /* ---------- Draw Video with Cover Fit ---------- */

  _drawVideoCover(ctx, video, x, y, w, h) {
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    const videoRatio = vw / vh;
    const targetRatio = w / h;

    let sx, sy, sw, sh;
    if (videoRatio > targetRatio) {
      // Video is wider — crop sides
      sh = vh;
      sw = vh * targetRatio;
      sx = (vw - sw) / 2;
      sy = 0;
    } else {
      // Video is taller — crop top/bottom
      sw = vw;
      sh = vw / targetRatio;
      sx = 0;
      sy = (vh - sh) / 2;
    }

    ctx.drawImage(video, sx, sy, sw, sh, x, y, w, h);
  }

  /* ---------- Generate Photo Strip ---------- */

  _generateStrip() {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    // Layout constants
    const padding = 28;
    const photoW = 640;
    const photoH = 240;
    const photoGap = 16;
    const photoRadius = 10;
    const bottomArea = 90;

    const totalW = photoW + padding * 2;
    const totalH = padding + (photoH + photoGap) * this.totalFrames - photoGap + bottomArea + padding;

    canvas.width = totalW;
    canvas.height = totalH;

    // Background — soft pink gradient (like a real printed strip)
    const bgGrad = ctx.createLinearGradient(0, 0, 0, totalH);
    bgGrad.addColorStop(0, '#fff2f5');
    bgGrad.addColorStop(0.5, '#ffe8ee');
    bgGrad.addColorStop(1, '#fff0f4');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, totalW, totalH);

    // Subtle texture — dots pattern
    ctx.fillStyle = 'rgba(232, 114, 154, 0.03)';
    for (let dx = 0; dx < totalW; dx += 12) {
      for (let dy = 0; dy < totalH; dy += 12) {
        ctx.beginPath();
        ctx.arc(dx, dy, 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Draw each photo frame
    for (let i = 0; i < this.frames.length; i++) {
      const x = padding;
      const y = padding + i * (photoH + photoGap);

      // Shadow under photo
      ctx.shadowColor = 'rgba(180, 80, 120, 0.12)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;

      // Rounded clip for photo
      ctx.save();
      this._roundRect(ctx, x, y, photoW, photoH, photoRadius);
      ctx.clip();
      ctx.drawImage(this.frames[i], x, y, photoW, photoH);
      ctx.restore();

      // Reset shadow
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
    }

    // Decorative hearts between photos
    ctx.font = '14px serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(232, 114, 154, 0.25)';
    for (let i = 0; i < this.frames.length - 1; i++) {
      const y = padding + (i + 1) * (photoH + photoGap) - photoGap / 2;
      ctx.fillText('♥', totalW / 2, y + 5);
    }

    // Bottom branding area
    const brandY = totalH - bottomArea / 2 - padding / 2;

    // Brand text
    ctx.fillStyle = '#d4647a';
    ctx.font = '600 18px "Outfit", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('♥ SnapTogether', totalW / 2, brandY);

    // Date
    const today = new Date();
    const dateStr = today.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
    ctx.fillStyle = '#c4899e';
    ctx.font = '400 13px "Inter", sans-serif';
    ctx.fillText(dateStr, totalW / 2, brandY + 22);

    return canvas;
  }

  /* ---------- Rounded Rectangle Helper ---------- */

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  /* ---------- Download Strip ---------- */

  static downloadStrip(canvas, filename) {
    const link = document.createElement('a');
    link.download = filename || `snaptogether-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  /* ---------- Utility ---------- */

  _wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
